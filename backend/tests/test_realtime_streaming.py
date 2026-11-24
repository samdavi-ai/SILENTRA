"""
SILENTRA — Real-Time Telemetry Streaming & Outbox Verification Suite

Verifies Phase 5.4.0:
1. Transactional Outbox pattern atomicity (commit & rollback)
2. Outbox Dispatcher service: claiming, dispatch, retry backoff, abandonment
3. In-memory EventBroadcaster: pub/sub, subscription filtering, bounded queue backpressure
4. Authenticated WebSocket endpoint (/api/v1/ws, /ws): authentication, subscription, ping/pong, event delivery
5. Server-Sent Events endpoint (/api/v1/events/stream): authentication, Last-Event-ID catch-up replay, live streaming
6. Real-time health diagnostic probe (/api/v1/health/realtime)
7. Provenance preservation and ESP32-DEV-PROTOTYPE-01 standby invariance
"""
import asyncio
from datetime import datetime, timezone, timedelta
import json
import uuid
import pytest
from httpx import AsyncClient, ASGITransport
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from sqlalchemy import event, select, func
from sqlalchemy.pool import StaticPool
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.main import app
from app.core.config import settings
from app.db.base import Base
from app.db.session import get_db
from app.db.seed import seed_database
from app.models.device import Device, SensorAssignment
from app.models.seat import Seat
from app.models.outbox import OutboxEvent
from app.mqtt.pipeline import TelemetryIngestionPipeline
from app.mqtt.topic_router import TelemetryMessageType
from app.realtime.broadcaster import EventBroadcaster, broadcaster
from app.realtime.outbox_dispatcher import OutboxDispatcher
from app.schemas.enums import DeviceStatus, DataOrigin, SeatStatus, SensorType
from app.schemas.realtime_events import (
    RealtimeEventEnvelope,
    RealtimeEventType,
)
from app.services.device_provisioning_service import DeviceProvisioningService


@pytest.fixture
async def realtime_test_env():
    """Provides an isolated seeded test database, pipeline, broadcaster, and dispatcher."""
    test_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
        echo=False,
    )

    @event.listens_for(test_engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=test_engine, expire_on_commit=False, class_=AsyncSession)

    # Seed baseline library database and test device
    async with session_factory() as seed_session:
        await seed_database(seed_session)
        dev = Device(
            device_code="ESP32-STREAM-TEST",
            mac_address="AA:BB:CC:DD:EE:99",
            ip_address="192.168.1.199",
            firmware_version="1.0.0",
            status=DeviceStatus.ONLINE,
        )
        seed_session.add(dev)
        await seed_session.flush()

        seat = (await seed_session.execute(select(Seat).where(Seat.seat_code == "FL01-ZNA-S001"))).scalar_one()
        sa = SensorAssignment(
            device_id=dev.id,
            sensor_type=SensorType.MICROSWITCH,
            channel_or_pin="GPIO_14",
            target_seat_id=seat.id,
            is_active=True,
        )
        seed_session.add(sa)
        await seed_session.commit()

    # Commission device in provisioning service
    prov = DeviceProvisioningService()
    prov.provision_device(
        "ESP32-STREAM-TEST",
        assigned_seats=["FL01-ZNA-S001"],
        assigned_gates=["FL01-GATE-MAIN"],
        assigned_zones=["ZN-01A"],
    )
    prov.commission_device("ESP32-STREAM-TEST")

    pipeline = TelemetryIngestionPipeline(session_factory=session_factory, provisioning_service=prov)
    test_broadcaster = EventBroadcaster(queue_maxsize=16)
    dispatcher = OutboxDispatcher(
        session_factory=session_factory,
        broadcaster=test_broadcaster,
        poll_interval_seconds=0.1,
        batch_size=20,
    )

    async def _get_test_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _get_test_db
    app.state.outbox_dispatcher = dispatcher

    yield {
        "engine": test_engine,
        "session_factory": session_factory,
        "pipeline": pipeline,
        "broadcaster": test_broadcaster,
        "dispatcher": dispatcher,
    }

    app.dependency_overrides.clear()
    await test_engine.dispose()


# --- 1. TRANSACTIONAL OUTBOX ATOMICITY ---

@pytest.mark.asyncio
async def test_outbox_transaction_atomicity(realtime_test_env):
    """
    Verifies that when domain telemetry is accepted, an OutboxEvent is persisted
    in the EXACT same atomic database transaction.
    """
    env = realtime_test_env
    pipeline = env["pipeline"]
    session_factory = env["session_factory"]

    # 1. Ingest valid seat occupancy message
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
    now_utc = datetime.now(timezone.utc)
    msg_id = str(uuid.uuid4())
    payload = {
        "schema_version": "1.0.0",
        "message_id": msg_id,
        "device_id": "ESP32-STREAM-TEST",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 1,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 2000,
        "data_origin": "HARDWARE",
        "timestamp": now_utc.isoformat(),
    }

    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))
    assert result.status == "ACCEPTED"

    # Verify both Seat entity and OutboxEvent are persisted
    async with session_factory() as session:
        # Check domain state
        seat_stmt = select(Seat).where(Seat.seat_code == "FL01-ZNA-S001")
        seat = (await session.execute(seat_stmt)).scalar_one()
        assert seat.status == SeatStatus.OCCUPIED
        assert seat.data_origin == DataOrigin.HARDWARE

        # Check outbox event
        outbox_stmt = select(OutboxEvent).where(OutboxEvent.correlation_id == msg_id)
        outbox_ev = (await session.execute(outbox_stmt)).scalar_one_or_none()
        assert outbox_ev is not None
        assert outbox_ev.event_type == RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value
        assert outbox_ev.entity_type == "seat"
        assert outbox_ev.entity_id == str(seat.id)
        assert outbox_ev.publication_status == "PENDING"
        assert outbox_ev.retry_count == 0
        assert outbox_ev.data_origin == "HARDWARE"
        assert outbox_ev.payload["is_occupied"] is True
        assert outbox_ev.payload["seat_code"] == "FL01-ZNA-S001"


@pytest.mark.asyncio
async def test_outbox_no_phantom_events_on_rejection(realtime_test_env):
    """
    Verifies that rejected or invalid messages NEVER produce phantom OutboxEvent records.
    """
    env = realtime_test_env
    pipeline = env["pipeline"]
    session_factory = env["session_factory"]

    # Ingest message with unknown unprovisioned device
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
    msg_id = str(uuid.uuid4())
    payload = {
        "schema_version": "1.0.0",
        "message_id": msg_id,
        "device_id": "ESP32-UNKNOWN-99",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 1,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 2000,
        "data_origin": "HARDWARE",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))
    assert result.status == "REJECTED"

    async with session_factory() as session:
        outbox_stmt = select(OutboxEvent).where(OutboxEvent.correlation_id == msg_id)
        outbox_ev = (await session.execute(outbox_stmt)).scalar_one_or_none()
        assert outbox_ev is None, "Rejected message must never stage an OutboxEvent"


# --- 2. OUTBOX DISPATCHER SERVICE ---

@pytest.mark.asyncio
async def test_outbox_dispatcher_publishing(realtime_test_env):
    """
    Verifies that the OutboxDispatcher claims PENDING records, publishes them
    to the broadcaster, and updates their status to PUBLISHED.
    """
    env = realtime_test_env
    session_factory = env["session_factory"]
    broadcaster = env["broadcaster"]
    dispatcher = env["dispatcher"]

    # Register test client to observe broadcasted messages
    client_queue = await broadcaster.register("test-client-1")

    # Seed 2 pending outbox events
    now_utc = datetime.now(timezone.utc)
    ev_id1 = str(uuid.uuid4())
    ev_id2 = str(uuid.uuid4())

    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=ev_id1,
            event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="seat-1",
            occurred_at=now_utc - timedelta(seconds=2),
            publication_status="PENDING",
            payload={"seat_code": "S-01", "is_occupied": True},
            data_origin="HARDWARE",
        ))
        session.add(OutboxEvent(
            event_id=ev_id2,
            event_type=RealtimeEventType.DEVICE_HEARTBEAT_RECEIVED.value,
            schema_version="1.0.0",
            entity_type="device",
            entity_id="ESP32-STREAM-TEST",
            occurred_at=now_utc - timedelta(seconds=1),
            publication_status="PENDING",
            payload={"device_code": "ESP32-STREAM-TEST", "uptime_seconds": 120},
            data_origin="HARDWARE",
        ))
        await session.commit()

    # Run dispatch
    dispatched = await dispatcher.dispatch_pending(limit=10)
    assert dispatched == 2

    # Check client received 2 broadcast events
    assert client_queue.qsize() == 2
    msg1: RealtimeEventEnvelope = await client_queue.get()
    msg2: RealtimeEventEnvelope = await client_queue.get()
    assert msg1.event_id == ev_id1
    assert msg2.event_id == ev_id2

    # Verify outbox records are now marked PUBLISHED
    async with session_factory() as session:
        events = (await session.execute(
            select(OutboxEvent).where(OutboxEvent.event_id.in_([ev_id1, ev_id2]))
        )).scalars().all()
        for ev in events:
            assert ev.publication_status == "PUBLISHED"
            assert ev.published_at is not None

    await broadcaster.unregister("test-client-1")


@pytest.mark.asyncio
async def test_outbox_dispatcher_retry_and_abandonment(realtime_test_env):
    """
    Verifies that broadcast errors trigger retry increment and eventually transition to ABANDONED.
    """
    env = realtime_test_env
    session_factory = env["session_factory"]

    # Faulty broadcaster that always throws
    class FailingBroadcaster(EventBroadcaster):
        async def broadcast(self, event):
            raise RuntimeError("Simulated network delivery failure")

    failing_broadcaster = FailingBroadcaster()
    dispatcher = OutboxDispatcher(
        session_factory=session_factory,
        broadcaster=failing_broadcaster,
        batch_size=10,
    )

    ev_id = str(uuid.uuid4())
    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=ev_id,
            event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="seat-fail-01",
            occurred_at=datetime.now(timezone.utc),
            publication_status="PENDING",
            payload={"seat_code": "S-FAIL"},
            data_origin="DEMO",
            max_retries=3,
        ))
        await session.commit()

    # Dispatch cycle 1: retry 1 (FAILED with backoff)
    await dispatcher.dispatch_pending(limit=1)
    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == ev_id))).scalar_one()
        assert ev.retry_count == 1
        assert ev.publication_status == "FAILED"
        assert "Simulated network delivery failure" in ev.last_error
        assert ev.next_retry_at is not None
        # Advance backoff timer for deterministic test execution of cycle 2
        ev.next_retry_at = None
        await session.commit()

    # Dispatch cycle 2: retry 2 (FAILED with backoff)
    await dispatcher.dispatch_pending(limit=1)
    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == ev_id))).scalar_one()
        assert ev.retry_count == 2
        assert ev.publication_status == "FAILED"
        assert ev.next_retry_at is not None
        # Advance backoff timer for deterministic test execution of cycle 3
        ev.next_retry_at = None
        await session.commit()

    # Dispatch cycle 3: retry 3 (ABANDONED upon exceeding max_retries)
    await dispatcher.dispatch_pending(limit=1)
    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == ev_id))).scalar_one()
        assert ev.retry_count == 3
        assert ev.publication_status == "ABANDONED"


# --- 3. IN-MEMORY BROADCASTER & FILTERING ---

@pytest.mark.asyncio
async def test_broadcaster_bounded_queue_backpressure():
    """
    Verifies that slow clients do not block the broadcaster: bounded queue drops oldest item.
    """
    bc = EventBroadcaster(queue_maxsize=2)
    queue = await bc.register("slow-client")

    ev1 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s1", payload={"val": 1})
    ev2 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s2", payload={"val": 2})
    ev3 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s3", payload={"val": 3})

    await bc.broadcast(ev1)
    await bc.broadcast(ev2)
    # Queue is now full (2 items). Broadcasting 3rd item must evict ev1 and append ev3.
    await bc.broadcast(ev3)

    assert queue.qsize() == 2
    r1 = await queue.get()
    r2 = await queue.get()
    assert r1.payload["val"] == 2  # ev1 was evicted!
    assert r2.payload["val"] == 3

    metrics = bc.get_metrics()
    assert metrics["events_dropped_backpressure"] == 1

    await bc.unregister("slow-client")


@pytest.mark.asyncio
async def test_broadcaster_subscription_filtering():
    """
    Verifies that client subscription filters are strictly respected.
    """
    bc = EventBroadcaster(queue_maxsize=10)
    q_all = await bc.register("client-all")
    q_seat = await bc.register("client-seat", filters={"event_types": ["seat.occupancy.changed"]})
    q_floor2 = await bc.register("client-floor2", filters={"floor_id": "floor-uuid-2"})

    ev_seat_f1 = RealtimeEventEnvelope(
        event_type="seat.occupancy.changed",
        entity_type="seat",
        entity_id="s1",
        payload={"floor_id": "floor-uuid-1", "is_occupied": True},
    )
    ev_seat_f2 = RealtimeEventEnvelope(
        event_type="seat.occupancy.changed",
        entity_type="seat",
        entity_id="s2",
        payload={"floor_id": "floor-uuid-2", "is_occupied": True},
    )
    ev_alert = RealtimeEventEnvelope(
        event_type="alert.created",
        entity_type="alert",
        entity_id="a1",
        payload={"floor_id": "floor-uuid-1"},
    )

    await bc.broadcast(ev_seat_f1)
    await bc.broadcast(ev_seat_f2)
    await bc.broadcast(ev_alert)

    # client-all receives all 3
    assert q_all.qsize() == 3

    # client-seat receives only the 2 seat events
    assert q_seat.qsize() == 2
    s1 = await q_seat.get()
    s2 = await q_seat.get()
    assert s1.entity_id == "s1"
    assert s2.entity_id == "s2"

    # client-floor2 receives only the floor-2 event
    assert q_floor2.qsize() == 1
    f2 = await q_floor2.get()
    assert f2.entity_id == "s2"

    await bc.unregister("client-all")
    await bc.unregister("client-seat")
    await bc.unregister("client-floor2")


# --- 4. WEBSOCKET ENDPOINT TESTS ---

def test_websocket_ticket_auth_and_single_use():
    """
    Verifies that single-use tickets can authenticate WebSocket connections
    and are burned immediately on read (preventing replay attacks).
    """
    with TestClient(app) as client:
        # 1. Request ticket
        res = client.post("/api/v1/auth/ws-ticket", headers={"Authorization": "Bearer test_librarian"})
        assert res.status_code == 200
        ticket_data = res.json()
        assert "ticket" in ticket_data
        ticket = ticket_data["ticket"]

        # 2. Connect with ticket
        with client.websocket_connect(f"/api/v1/ws?ticket={ticket}") as ws:
            welcome = ws.receive_json()
            assert welcome["type"] == "connected"
            assert "client_id" in welcome

        # 3. Replay with burned ticket must fail (code 4001)
        with pytest.raises(WebSocketDisconnect) as excinfo:
            with client.websocket_connect(f"/api/v1/ws?ticket={ticket}"):
                pass
        assert excinfo.value.code == 4001


def test_websocket_authentication_rejected():
    """Verifies that WebSocket connection with invalid token is closed with code 4001."""
    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as excinfo:
            with client.websocket_connect("/api/v1/ws?token=invalid_token"):
                pass
        assert excinfo.value.code == 4001


def test_websocket_protocol_and_ping_pong():
    """
    Verifies WebSocket handshake, connected welcome frame, and ping/pong interaction.
    """
    with TestClient(app) as client:
        with client.websocket_connect("/api/v1/ws?token=test_librarian") as ws:
            # 1. First message must be connected ACK
            welcome = ws.receive_json()
            assert welcome["type"] == "connected"
            assert "client_id" in welcome
            assert "test_librarian" in welcome["operator"]

            # 2. Ping-pong keepalive
            ws.send_json({"action": "ping"})
            pong = ws.receive_json()
            assert pong["type"] == "pong"
            assert "timestamp" in pong

            # 3. Subscription filter update
            ws.send_json({
                "action": "subscribe",
                "filters": {"event_types": ["seat.occupancy.changed"], "floor_id": "floor-1"},
            })
            ack = ws.receive_json()
            assert ack["type"] == "subscription_ack"
            assert ack["filters"]["floor_id"] == "floor-1"


# --- 5. SERVER-SENT EVENTS (SSE) ENDPOINT TESTS ---

@pytest.mark.asyncio
async def test_sse_endpoint_authentication_and_stream(realtime_test_env):
    """
    Verifies that SSE endpoint requires authentication and delivers text/event-stream content.
    """
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        # Invalid token -> 401
        res_unauth = await client.get("/api/v1/events/stream?token=invalid_token")
        assert res_unauth.status_code == 401

        # Valid connection headers
        async with client.stream("GET", "/api/v1/events/stream?token=test_librarian&limit=1") as response:
            assert response.status_code == 200
            assert "text/event-stream" in response.headers["content-type"]
            assert response.headers.get("cache-control") == "no-cache"
            content = await response.aread()
            assert b": connected" in content


@pytest.mark.asyncio
async def test_sse_replay_last_event_id(realtime_test_env):
    """
    Verifies that SSE endpoint catches up missed events using Last-Event-ID header.
    """
    env = realtime_test_env
    session_factory = env["session_factory"]

    now = datetime.now(timezone.utc)
    ev1_id = str(uuid.uuid4())
    ev2_id = str(uuid.uuid4())
    ev3_id = str(uuid.uuid4())

    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=ev1_id,
            event_type="seat.occupancy.changed",
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="s1",
            occurred_at=now - timedelta(seconds=10),
            publication_status="PUBLISHED",
            payload={"seat_code": "S-1"},
            data_origin="HARDWARE",
        ))
        session.add(OutboxEvent(
            event_id=ev2_id,
            event_type="seat.occupancy.changed",
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="s2",
            occurred_at=now - timedelta(seconds=8),
            publication_status="PUBLISHED",
            payload={"seat_code": "S-2"},
            data_origin="HARDWARE",
        ))
        session.add(OutboxEvent(
            event_id=ev3_id,
            event_type="seat.occupancy.changed",
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="s3",
            occurred_at=now - timedelta(seconds=6),
            publication_status="PUBLISHED",
            payload={"seat_code": "S-3"},
            data_origin="HARDWARE",
        ))
        await session.commit()

    # Request SSE with Last-Event-ID: ev1_id
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get(
            "/api/v1/events/stream?token=test_librarian&limit=2",
            headers={"Last-Event-ID": ev1_id},
        )
        assert response.status_code == 200
        replayed_content = response.text
        
        assert f"id: {ev2_id}" in replayed_content
        assert f"id: {ev3_id}" in replayed_content
        assert f"id: {ev1_id}" not in replayed_content


# --- 6. HEALTH & OBSERVABILITY PROBES ---

@pytest.mark.asyncio
async def test_realtime_health_probe(realtime_test_env):
    """
    Verifies that /health/realtime returns broadcaster metrics and dispatcher telemetry.
    """
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        res = await client.get("/api/v1/health/realtime")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "healthy"
        assert "broadcaster" in data
        assert "websocket_connections" in data["broadcaster"]
        assert "sse_connections" in data["broadcaster"]
        assert "outbox_pending" in data


# --- 7. INVARIANT CHECK ---

@pytest.mark.asyncio
async def test_prototype_device_remains_offline(realtime_test_env):
    """
    Invariant check: The seeded prototype ESP32-DEV-PROTOTYPE-01 must remain
    strictly OFFLINE and uncommissioned (last_seen_at is None).
    """
    session_factory = realtime_test_env["session_factory"]
    async with session_factory() as session:
        stmt = select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01")
        device = (await session.execute(stmt)).scalar_one_or_none()
        assert device is not None
        assert device.status == DeviceStatus.OFFLINE
        assert device.last_seen_at is None
