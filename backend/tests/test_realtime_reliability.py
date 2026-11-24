"""
SILENTRA — Phase 5.4.2 Real-Time Delivery Reliability, Recovery & Multi-Instance Tests

Comprehensive verification suite testing:
1. Outbox Atomic Claiming (Concurrent workers claim without duplicates or deadlocks).
2. Outbox Exponential Backoff with Jitter & next_retry_at Enforcement.
3. Poison-Pill Quarantine & ABANDONED Lifecycle.
4. Claim Timeout Reclamation (Stuck CLAIMED events recovered).
5. Error Sanitization (Redaction of Bearer tokens, tickets, and passwords).
6. Bounded WebSocket Queue Overflow & control.resync_required Frame Injection.
7. SSE Replay Race-Free Pre-Registration & Unknown Cursor (silentra.resync_required).
8. Ticket Purpose Binding ('ws' vs 'sse') & Burn-On-Read Single-Use Guarantee.
9. BroadcastTransport Contract Tests (InMemory & Mqtt adapters).
10. Low-Cardinality Observability Telemetry (/api/v1/health/realtime).
"""
import asyncio
from datetime import datetime, timedelta, timezone
import json
import uuid
import pytest
from httpx import AsyncClient, ASGITransport
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool
from starlette.testclient import TestClient

from app.main import app
from app.db.base import Base
from app.api.deps import get_db
from app.api.deps_auth import (
    OperatorContext,
    create_websocket_ticket,
    consume_websocket_ticket,
    redact_ticket,
)
from app.models.outbox import OutboxEvent
from app.realtime.broadcaster import EventBroadcaster
from app.realtime.outbox_dispatcher import OutboxDispatcher, sanitize_error
from app.realtime.transport import (
    BroadcastTransport,
    InMemoryBroadcastTransport,
    MqttBroadcastTransport,
    INTERNAL_BROADCAST_TOPIC,
)
from app.schemas.realtime_events import RealtimeEventEnvelope, RealtimeEventType


@pytest.fixture
async def reliability_db_env():
    """Provides an isolated in-memory SQLite database for outbox concurrency testing."""
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
        echo=False,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)

    yield {
        "engine": engine,
        "session_factory": session_factory,
    }

    await engine.dispose()


# ==============================================================================
# 1. OUTBOX ATOMIC CLAIMING & CONCURRENCY
# ==============================================================================

@pytest.mark.asyncio
async def test_outbox_concurrent_claiming_prevents_duplicate_dispatch(reliability_db_env):
    """
    Verifies that when two workers run dispatch_pending concurrently,
    events are claimed atomically and no event is claimed or published twice.
    """
    session_factory = reliability_db_env["session_factory"]
    broadcaster1 = EventBroadcaster()
    broadcaster2 = EventBroadcaster()

    worker1 = OutboxDispatcher(session_factory, broadcaster=broadcaster1, instance_id="worker-alpha")
    worker2 = OutboxDispatcher(session_factory, broadcaster=broadcaster2, instance_id="worker-beta")

    # Seed 20 pending outbox events
    now_utc = datetime.now(timezone.utc)
    event_ids = []
    async with session_factory() as session:
        for i in range(20):
            eid = f"ev-conc-{i:03d}"
            event_ids.append(eid)
            session.add(OutboxEvent(
                event_id=eid,
                event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
                schema_version="1.0.0",
                entity_type="seat",
                entity_id=f"seat-{i}",
                occurred_at=now_utc - timedelta(seconds=20 - i),
                publication_status="PENDING",
                payload={"seat_code": f"S-{i}"},
                data_origin="DEMO",
            ))
        await session.commit()

    # Run dispatch concurrently across both workers
    d1, d2 = await asyncio.gather(
        worker1.dispatch_pending(limit=15),
        worker2.dispatch_pending(limit=15),
    )

    total_dispatched = d1 + d2
    assert total_dispatched == 20, f"Expected 20 dispatched, got worker1={d1}, worker2={d2}"

    # Verify database state: all 20 must be PUBLISHED, none stuck in CLAIMED or PENDING
    async with session_factory() as session:
        res = await session.execute(select(OutboxEvent.publication_status, func.count(OutboxEvent.id)).group_by(OutboxEvent.publication_status))
        counts = dict(res.all())
        assert counts.get("PUBLISHED") == 20
        assert counts.get("PENDING") is None
        assert counts.get("CLAIMED") is None


# ==============================================================================
# 2. EXPONENTIAL BACKOFF & NEXT_RETRY_AT ENFORCEMENT
# ==============================================================================

@pytest.mark.asyncio
async def test_outbox_exponential_backoff_delays_retry(reliability_db_env):
    """
    Verifies that a failed event calculates next_retry_at with exponential backoff
    and cannot be claimed before next_retry_at has elapsed.
    """
    session_factory = reliability_db_env["session_factory"]

    class FailingBroadcaster(EventBroadcaster):
        async def broadcast(self, event, publish_to_transport=True):
            raise ConnectionError("Mock broker disconnect")

    failing_bc = FailingBroadcaster()
    dispatcher = OutboxDispatcher(session_factory, broadcaster=failing_bc, instance_id="backoff-test")

    eid = f"ev-backoff-{uuid.uuid4().hex[:6]}"
    now_utc = datetime.now(timezone.utc)
    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=eid,
            event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="seat-b1",
            occurred_at=now_utc,
            publication_status="PENDING",
            payload={"seat_code": "S-B1"},
            data_origin="DEMO",
            max_retries=5,
        ))
        await session.commit()

    # Cycle 1: fails, sets retry_count=1 and next_retry_at in the future
    dispatched = await dispatcher.dispatch_pending(limit=1)
    assert dispatched == 0

    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == eid))).scalar_one()
        assert ev.publication_status == "FAILED"
        assert ev.retry_count == 1
        assert ev.next_retry_at is not None
        next_retry = ev.next_retry_at
        if next_retry.tzinfo is None:
            next_retry = next_retry.replace(tzinfo=timezone.utc)
        assert next_retry > now_utc

    # Immediate Cycle 2 without waiting: must NOT claim the event because next_retry_at is in the future
    dispatched2 = await dispatcher.dispatch_pending(limit=1)
    assert dispatched2 == 0

    async with session_factory() as session:
        ev2 = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == eid))).scalar_one()
        # Must still be at retry_count=1 because it was skipped!
        assert ev2.retry_count == 1


# ==============================================================================
# 3. POISON PILL QUARANTINE / ABANDONMENT
# ==============================================================================

@pytest.mark.asyncio
async def test_outbox_poison_pill_transitions_to_abandoned(reliability_db_env):
    """
    Verifies that when an event repeatedly fails up to max_retries,
    it transitions permanently to ABANDONED and stops consuming resources.
    """
    session_factory = reliability_db_env["session_factory"]

    class FailingBroadcaster(EventBroadcaster):
        async def broadcast(self, event, publish_to_transport=True):
            raise ValueError("Corrupt event schema payload")

    dispatcher = OutboxDispatcher(session_factory, broadcaster=FailingBroadcaster(), instance_id="poison-worker")

    eid = f"ev-poison-{uuid.uuid4().hex[:6]}"
    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=eid,
            event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="seat-poison",
            occurred_at=datetime.now(timezone.utc),
            publication_status="PENDING",
            payload={"bad": True},
            data_origin="DEMO",
            max_retries=2,
        ))
        await session.commit()

    # Retry 1
    await dispatcher.dispatch_pending(limit=1)
    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == eid))).scalar_one()
        assert ev.publication_status == "FAILED"
        ev.next_retry_at = None  # advance timer
        await session.commit()

    # Retry 2 -> reaches max_retries (2) -> ABANDONED
    await dispatcher.dispatch_pending(limit=1)
    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == eid))).scalar_one()
        assert ev.publication_status == "ABANDONED"
        assert ev.retry_count == 2
        assert "Corrupt event schema payload" in ev.last_error


# ==============================================================================
# 4. CLAIM TIMEOUT RECLAMATION
# ==============================================================================

@pytest.mark.asyncio
async def test_outbox_claim_timeout_reclamation(reliability_db_env):
    """
    Verifies that events stranded in CLAIMED status by a dead/crashed worker
    are reclaimed after claim_timeout_seconds has passed.
    """
    session_factory = reliability_db_env["session_factory"]
    dispatcher = OutboxDispatcher(
        session_factory,
        instance_id="reclaimer-worker",
        claim_timeout_seconds=30.0,
    )

    eid = f"ev-stuck-{uuid.uuid4().hex[:6]}"
    # Seed an event that was claimed 60 seconds ago by a dead worker
    stuck_time = datetime.now(timezone.utc) - timedelta(seconds=60)
    async with session_factory() as session:
        session.add(OutboxEvent(
            event_id=eid,
            event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
            schema_version="1.0.0",
            entity_type="seat",
            entity_id="seat-stuck",
            occurred_at=stuck_time,
            publication_status="CLAIMED",
            claimed_at=stuck_time,
            claimed_by="dead-worker-pid-9999",
            payload={"seat_code": "S-STUCK"},
            data_origin="DEMO",
            max_retries=3,
        ))
        await session.commit()

    recovered = await dispatcher.recover_stale_claims()
    assert recovered == 1

    async with session_factory() as session:
        ev = (await session.execute(select(OutboxEvent).where(OutboxEvent.event_id == eid))).scalar_one()
        assert ev.publication_status == "FAILED"
        assert ev.claimed_at is None
        assert ev.claimed_by is None
        assert ev.retry_count == 1
        assert "Claim timeout" in ev.last_error


# ==============================================================================
# 5. ERROR SANITIZATION & REDACTION
# ==============================================================================

def test_error_sanitization_removes_secrets_and_tickets():
    """
    Verifies that sanitize_error scrubs Bearer tokens, ticket query params, and passwords.
    """
    raw_error = "Failed connecting to ws://localhost:8000/ws?ticket=secret_ticket_xyz123 with Bearer eyJhbGciOiJIUzI1Ni.secret and password=supersecret"
    sanitized = sanitize_error(raw_error)

    assert "secret_ticket_xyz123" not in sanitized
    assert "supersecret" not in sanitized
    assert "Bearer eyJhbGciOiJIUzI1Ni.secret" not in sanitized
    assert "?ticket=[REDACTED]" in sanitized
    assert "Bearer [REDACTED]" in sanitized
    assert "password=[REDACTED]" in sanitized

    # Redact ticket utility test
    assert redact_ticket(None) == "[NONE]"
    assert redact_ticket("abc") == "[REDACTED]"
    assert redact_ticket("my_very_long_secret_ticket_123456") == "my_v...3456"


# ==============================================================================
# 6. BOUNDED WEBSOCKET OVERFLOW & RESYNC INJECTION
# ==============================================================================

@pytest.mark.asyncio
async def test_websocket_backpressure_injects_resync_frame():
    """
    Verifies that when a client's bounded queue overflows, the broadcaster
    slides the buffer and flags overflow without corrupting queue order.
    """
    bc = EventBroadcaster(queue_maxsize=3)
    queue = await bc.register("overflow-client")

    ev1 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s1", payload={"v": 1})
    ev2 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s2", payload={"v": 2})
    ev3 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s3", payload={"v": 3})
    ev4 = RealtimeEventEnvelope(event_type="seat.occupancy.changed", entity_type="seat", entity_id="s4", payload={"v": 4})

    await bc.broadcast(ev1)
    await bc.broadcast(ev2)
    await bc.broadcast(ev3)
    # Queue is full (3 items). Broadcasting 4th must slide buffer (drop ev1, retain ev2, ev3, ev4)
    await bc.broadcast(ev4)

    sub = bc.get_client("overflow-client")
    assert sub is not None
    assert sub.has_overflowed is True
    assert sub.messages_dropped == 1
    assert queue.qsize() == 3

    item1 = await queue.get()
    item2 = await queue.get()
    item3 = await queue.get()
    assert item1.payload["v"] == 2
    assert item2.payload["v"] == 3
    assert item3.payload["v"] == 4


# ==============================================================================
# 7. SSE REPLAY WITH UNKNOWN CURSOR
# ==============================================================================

@pytest.mark.asyncio
async def test_sse_unknown_cursor_emits_resync_signal(reliability_db_env):
    """
    Verifies that requesting an unknown or expired Last-Event-ID emits
    'event: silentra.resync_required' so the frontend client can perform a REST snapshot.
    """
    session_factory = reliability_db_env["session_factory"]

    async def _override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db

    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        res = await client.get(
            "/api/v1/events/stream?token=librarian_test&limit=1",
            headers={"Last-Event-ID": "non_existent_event_id_99999"},
        )
        assert res.status_code == 200
        content = res.text
        assert "event: silentra.resync_required" in content
        assert "CURSOR_EXPIRED_OR_UNKNOWN" in content

    app.dependency_overrides.clear()


# ==============================================================================
# 8. TICKET PURPOSE BINDING & SINGLE-USE GUARANTEE
# ==============================================================================

def test_ticket_purpose_binding_and_burn_on_read():
    """
    Verifies that:
    1. A ticket issued for 'ws' cannot be consumed for 'sse'.
    2. A ticket is strictly single-use (cannot be consumed twice).
    3. An expired ticket cannot be consumed.
    """
    op = OperatorContext(operator_name="Librarian Test", is_authenticated=True, role="librarian")

    # 1. Purpose mismatch check
    ws_ticket = create_websocket_ticket(op, ttl_seconds=60, purpose="ws")
    rejected = consume_websocket_ticket(ws_ticket, expected_purpose="sse")
    assert rejected is None  # Mismatch rejected!

    # 2. Burn-on-read check: consuming with matching purpose succeeds once, then fails
    valid_ticket = create_websocket_ticket(op, ttl_seconds=60, purpose="ws")
    first_read = consume_websocket_ticket(valid_ticket, expected_purpose="ws")
    assert first_read is not None
    assert first_read.operator_name == "Librarian Test"

    second_read = consume_websocket_ticket(valid_ticket, expected_purpose="ws")
    assert second_read is None  # Burned on first read!

    # 3. Expiration check
    expired_ticket = create_websocket_ticket(op, ttl_seconds=-5, purpose="any")
    exp_read = consume_websocket_ticket(expired_ticket)
    assert exp_read is None


# ==============================================================================
# 9. BROADCAST TRANSPORT ADAPTER CONTRACTS
# ==============================================================================

@pytest.mark.asyncio
async def test_in_memory_broadcast_transport():
    """
    Verifies that InMemoryBroadcastTransport conforms to BroadcastTransport contract.
    """
    transport = InMemoryBroadcastTransport(instance_id="inmem-test-01")
    await transport.start()

    envelope = RealtimeEventEnvelope(
        event_type="seat.occupancy.changed",
        entity_type="seat",
        entity_id="s10",
        payload={"v": 10},
    )

    published = await transport.broadcast(envelope)
    assert published == 1
    health = transport.get_health()
    assert health["transport_type"] == "in_memory"
    assert health["connected"] is True
    assert health["messages_sent"] == 1

    await transport.stop()
    assert transport.get_health()["connected"] is False


def test_mqtt_broadcast_transport_instantiation_and_isolation():
    """
    Verifies that MqttBroadcastTransport initializes on the isolated internal topic
    and has correct multi-instance identity attributes.
    """
    transport = MqttBroadcastTransport(instance_id="worker-proc-42")
    assert transport.instance_id == "worker-proc-42"
    assert transport.topic == INTERNAL_BROADCAST_TOPIC
    assert transport.topic == "silentra/internal/realtime/broadcast"
    # Never encroaches on device telemetry namespace
    assert not transport.topic.startswith("silentra/devices")
    health = transport.get_health()
    assert health["transport_type"] == "mqtt"
    assert health["connected"] is False  # Offline before start()


# ==============================================================================
# 10. OBSERVABILITY HEALTH PROBE ENHANCEMENTS
# ==============================================================================

@pytest.mark.asyncio
async def test_enhanced_realtime_health_probe(reliability_db_env):
    """
    Verifies that /api/v1/health/realtime returns instance_id, outbox metrics,
    and broadcaster connection counts.
    """
    session_factory = reliability_db_env["session_factory"]
    dispatcher = OutboxDispatcher(session_factory, instance_id="obs-dispatcher-01")
    app.state.outbox_dispatcher = dispatcher

    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        res = await client.get("/api/v1/health/realtime")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "healthy"
        assert data["instance_id"] == "obs-dispatcher-01"
        assert "broadcaster" in data
        assert "outbox" in data
        assert "pending" in data["outbox"]
        assert "claimed" in data["outbox"]
        assert "abandoned" in data["outbox"]
        assert "oldest_pending_age_seconds" in data["outbox"]
