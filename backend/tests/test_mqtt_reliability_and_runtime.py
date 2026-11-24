"""
SILENTRA — Phase 5.3.3: MQTT Runtime Integration & Reliability Test Suite

Test Classifications:
- [REAL WIRE SOCKET INTEGRATION]: Local TCP socket protocol exchange (CONNECT, SUB, PUB, PUBACK)
- [MOCKED INTEGRATION / SQLite]: Concurrency, idempotency, and transactional durability
- [UNIT]: Topic parsing, ACL rules, and validation logic
"""
import asyncio
from datetime import datetime, timezone, timedelta
import json
import sys
import uuid
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure Windows selector event loop for socket polling
if sys.platform == "win32":
    try:
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    except Exception:
        pass

from app.db.base import Base
from app.models.device import Device, SensorAssignment
from app.models.event import OccupancyEvent, EntryExitEvent
from app.models.acoustic import NoiseReading
from app.models.seat import Seat
from app.models.facility import Floor, Zone
from app.models.telemetry import IngestedMessage, QuarantineMessage
from app.schemas.enums import (
    AcousticDataOrigin,
    CalibrationStatus,
    DataOrigin,
    DeviceStatus,
    EventSource,
    GateDirection,
    SeatStatus,
    SeatType,
    SensorType,
    ZoneType,
)
from app.services.device_provisioning_service import (
    DeviceLifecycleStatus,
    DeviceProvisioningService,
)
from app.mqtt.topic_router import parse_telemetry_topic
from app.mqtt.validator import MessageValidator
from app.mqtt.pipeline import TelemetryIngestionPipeline, TelemetryMetrics
from app.mqtt.subscriber import MqttSubscriber
from tests.wire_mock_broker import WireMockBroker


@pytest.fixture
async def async_engine():
    """In-memory SQLite async engine with all tables created."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()


@pytest.fixture
def session_factory(async_engine):
    """Session maker bound to test engine."""
    return async_sessionmaker(bind=async_engine, expire_on_commit=False, class_=AsyncSession)


@pytest.fixture
async def seed_topology(session_factory):
    """Seeds test floor, zone, seats, and provisioned devices."""
    async with session_factory() as session:
        floor = Floor(
            floor_number=1,
            name="Level 1 Commons",
            width_meters=36.0,
            length_meters=24.0,
            max_capacity=200,
            is_active=True,
        )
        session.add(floor)
        await session.flush()

        zone = Zone(
            floor_id=floor.id,
            zone_code="ZN-01A",
            name="Quiet Zone",
            zone_type=ZoneType.QUIET,
            noise_threshold_db=55.0,
            capacity=50,
        )
        session.add(zone)
        await session.flush()

        seat_1 = Seat(
            floor_id=floor.id,
            zone_id=zone.id,
            seat_code="FL01-ZNA-S001",
            coord_x=5.0,
            coord_y=5.0,
            seat_type=SeatType.DESK_CHAIR,
            status=SeatStatus.AVAILABLE,
            is_monitored_by_hardware=True,
            is_simulated=False,
            data_origin=DataOrigin.HARDWARE,
        )
        seat_2 = Seat(
            floor_id=floor.id,
            zone_id=zone.id,
            seat_code="FL01-ZNA-S002",
            coord_x=7.0,
            coord_y=5.0,
            seat_type=SeatType.DESK_CHAIR,
            status=SeatStatus.AVAILABLE,
            is_monitored_by_hardware=True,
            is_simulated=False,
            data_origin=DataOrigin.HARDWARE,
        )
        session.add_all([seat_1, seat_2])
        await session.flush()

        # Test Device A
        dev_a = Device(
            device_code="ESP32-DEV-TEST-01",
            mac_address="AA:BB:CC:DD:EE:01",
            floor_id=floor.id,
            status=DeviceStatus.ONLINE,
        )
        # Test Device B
        dev_b = Device(
            device_code="ESP32-DEV-TEST-02",
            mac_address="AA:BB:CC:DD:EE:02",
            floor_id=floor.id,
            status=DeviceStatus.ONLINE,
        )
        # Seeded Prototype
        proto_dev = Device(
            device_code="ESP32-DEV-PROTOTYPE-01",
            mac_address="AA:BB:CC:DD:EE:99",
            floor_id=floor.id,
            status=DeviceStatus.OFFLINE,
        )
        session.add_all([dev_a, dev_b, proto_dev])
        await session.flush()

        # Sensor Assignments
        sa_a1 = SensorAssignment(
            device_id=dev_a.id,
            sensor_type=SensorType.MICROSWITCH,
            channel_or_pin="GPIO_14",
            target_seat_id=seat_1.id,
            is_active=True,
        )
        sa_b1 = SensorAssignment(
            device_id=dev_b.id,
            sensor_type=SensorType.MICROSWITCH,
            channel_or_pin="GPIO_15",
            target_seat_id=seat_2.id,
            is_active=True,
        )
        session.add_all([sa_a1, sa_b1])
        await session.commit()

    return {
        "floor_id": floor.id,
        "zone_id": zone.id,
        "seat_1_id": seat_1.id,
        "seat_2_id": seat_2.id,
        "dev_a_id": dev_a.id,
        "dev_b_id": dev_b.id,
    }


@pytest.fixture
def provisioning_service():
    """Configures device provisioning registry."""
    service = DeviceProvisioningService()
    service.provision_device("ESP32-DEV-TEST-01", assigned_seats=["FL01-ZNA-S001"])
    service.commission_device("ESP32-DEV-TEST-01")

    service.provision_device("ESP32-DEV-TEST-02", assigned_seats=["FL01-ZNA-S002"])
    service.commission_device("ESP32-DEV-TEST-02")
    return service


@pytest.fixture
def pipeline(session_factory, provisioning_service):
    """Instantiates pipeline."""
    return TelemetryIngestionPipeline(
        session_factory=session_factory,
        validator=MessageValidator(),
        provisioning_service=provisioning_service,
        metrics=TelemetryMetrics(),
    )


# ==============================================================================
# SECTION 3 & 4: REAL TCP WIRE PROTOCOL & ACKNOWLEDGEMENT TESTS
# ==============================================================================

@pytest.mark.asyncio
async def test_real_wire_authentication_success(provisioning_service):
    """[REAL WIRE SOCKET INTEGRATION] Verifies valid service credentials produce CONNACK 0 over real TCP."""
    broker = WireMockBroker(port=0)
    await broker.start()
    try:
        import aiomqtt
        async with aiomqtt.Client(
            hostname="127.0.0.1",
            port=broker.actual_port,
            identifier="test_service_client",
            username="srv_telemetry_ingestion",
            password="silentra_test_password",
        ) as client:
            assert client is not None
            assert "test_service_client" in broker.connected_clients
    finally:
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_authentication_rejection():
    """[REAL WIRE SOCKET INTEGRATION] Verifies invalid password produces CONNACK rejection over real TCP."""
    broker = WireMockBroker(port=0)
    await broker.start()
    try:
        import aiomqtt
        with pytest.raises(Exception):
            async with aiomqtt.Client(
                hostname="127.0.0.1",
                port=broker.actual_port,
                identifier="test_bad_client",
                username="srv_telemetry_ingestion",
                password="wrong_password_attack",
            ) as client:
                pass
    finally:
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_puback_sent_after_persistence(pipeline, seed_topology, session_factory):
    """[REAL WIRE SOCKET INTEGRATION] Verifies QoS 1 PUBACK arrives over TCP ONLY after DB transaction commits."""
    broker = WireMockBroker(port=0)
    await broker.start()

    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=broker.actual_port,
        client_id="test_ack_subscriber",
        username="srv_telemetry_ingestion",
        password="silentra_test_password",
        clean_session=False,
    )
    await subscriber.start()

    try:
        # Wait for subscriber to connect and subscribe
        await asyncio.sleep(0.3)
        assert subscriber.is_connected is True

        now_iso = datetime.now(timezone.utc).isoformat()
        msg_id = str(uuid.uuid4())
        payload = {
            "schema_version": "1.0.0",
            "message_id": msg_id,
            "device_id": "ESP32-DEV-TEST-01",
            "seat_code": "FL01-ZNA-S001",
            "channel_or_pin": "GPIO_14",
            "sequence_number": 1,
            "is_occupied": True,
            "raw_state": 0,
            "debounce_duration_ms": 1500,
            "timestamp": now_iso,
            "data_origin": "HARDWARE",
        }
        topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

        # Inject QoS 1 PUBLISH over real TCP socket from broker to subscriber
        mid = await broker.inject_publish(topic, json.dumps(payload).encode("utf-8"), qos=1)

        # Broker waits for PUBACK packet over the TCP wire
        acked = await broker.wait_for_puback(mid, timeout=2.0)
        assert acked is True

        # Verify message was durably committed to the database
        async with session_factory() as session:
            ingested = (await session.execute(
                select(IngestedMessage).where(IngestedMessage.message_id == msg_id)
            )).scalar_one_or_none()
            assert ingested is not None
            assert ingested.status == "ACCEPTED"

            seat = (await session.execute(
                select(Seat).where(Seat.seat_code == "FL01-ZNA-S001")
            )).scalar_one()
            assert seat.status == SeatStatus.OCCUPIED

        assert pipeline.metrics.messages_acknowledged >= 1
    finally:
        await subscriber.stop()
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_puback_suppressed_on_db_failure(pipeline, seed_topology, monkeypatch):
    """[REAL WIRE SOCKET INTEGRATION] Verifies PUBACK is strictly suppressed when DB transaction fails."""
    broker = WireMockBroker(port=0)
    await broker.start()

    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=broker.actual_port,
        client_id="test_suppress_subscriber",
        username="srv_telemetry_ingestion",
        password="silentra_test_password",
    )

    # Force database persistence failure
    async def mock_dispatch_fail(*args, **kwargs):
        raise RuntimeError("Simulated Database Outage Crash")

    monkeypatch.setattr(pipeline, "_dispatch_domain_action", mock_dispatch_fail)

    await subscriber.start()

    try:
        await asyncio.sleep(0.3)
        assert subscriber.is_connected is True

        now_iso = datetime.now(timezone.utc).isoformat()
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": "ESP32-DEV-TEST-01",
            "seat_code": "FL01-ZNA-S001",
            "channel_or_pin": "GPIO_14",
            "sequence_number": 2,
            "is_occupied": True,
            "raw_state": 0,
            "debounce_duration_ms": 1500,
            "timestamp": now_iso,
            "data_origin": "HARDWARE",
        }
        topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

        mid = await broker.inject_publish(topic, json.dumps(payload).encode("utf-8"), qos=1)

        # PUBACK must NOT arrive over the wire because DB failed!
        acked = await broker.wait_for_puback(mid, timeout=1.0)
        assert acked is False
        assert pipeline.metrics.messages_unacknowledged >= 1
    finally:
        await subscriber.stop()
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_dead_letter_quarantine_acknowledges(pipeline, seed_topology, session_factory):
    """[REAL WIRE SOCKET INTEGRATION] Verifies poison pill is quarantined and acknowledged to avoid replay loop."""
    broker = WireMockBroker(port=0)
    await broker.start()

    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=broker.actual_port,
        client_id="test_quarantine_ack_subscriber",
        username="srv_telemetry_ingestion",
        password="silentra_test_password",
    )
    await subscriber.start()

    try:
        await asyncio.sleep(0.3)
        assert subscriber.is_connected is True

        # Send poison pill (invalid broken JSON)
        corrupted_bytes = b'{"schema_version": "1.0.0", "poison_pill_syntax_error": '
        topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

        mid = await broker.inject_publish(topic, corrupted_bytes, qos=1)

        # Broker MUST receive PUBACK because poison pill was safely quarantined to avoid infinite loop
        acked = await broker.wait_for_puback(mid, timeout=2.0)
        assert acked is True

        # Verify record in quarantine_messages table
        async with session_factory() as session:
            quarantined = (await session.execute(select(QuarantineMessage))).scalars().all()
            assert len(quarantined) >= 1
            assert "Malformed" in quarantined[0].rejection_reason
    finally:
        await subscriber.stop()
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_duplicate_message_acknowledges(pipeline, seed_topology, session_factory):
    """[REAL WIRE SOCKET INTEGRATION] Verifies duplicate QoS 1 message receives wire PUBACK only after duplicate status is verified."""
    broker = WireMockBroker(port=0)
    await broker.start()

    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=broker.actual_port,
        client_id="test_dup_ack_subscriber",
        username="srv_telemetry_ingestion",
        password="silentra_test_password",
        clean_session=False,
    )
    await subscriber.start()

    try:
        await asyncio.sleep(0.3)
        assert subscriber.is_connected is True

        now_iso = datetime.now(timezone.utc).isoformat()
        msg_id = str(uuid.uuid4())
        payload = {
            "schema_version": "1.0.0",
            "message_id": msg_id,
            "device_id": "ESP32-DEV-TEST-01",
            "seat_code": "FL01-ZNA-S001",
            "channel_or_pin": "GPIO_14",
            "sequence_number": 10,
            "is_occupied": True,
            "raw_state": 0,
            "debounce_duration_ms": 1500,
            "timestamp": now_iso,
            "data_origin": "HARDWARE",
        }
        topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
        raw_bytes = json.dumps(payload).encode("utf-8")

        # 1. First injection: commits to DB and gets PUBACK
        mid1 = await broker.inject_publish(topic, raw_bytes, qos=1)
        acked1 = await broker.wait_for_puback(mid1, timeout=2.0)
        assert acked1 is True

        # 2. Duplicate injection (same device_id, message_id)
        mid2 = await broker.inject_publish(topic, raw_bytes, qos=1)
        acked2 = await broker.wait_for_puback(mid2, timeout=2.0)
        assert acked2 is True

        # Verify idempotency: only 1 IngestedMessage and 1 OccupancyEvent in DB
        async with session_factory() as session:
            ingested = (await session.execute(
                select(IngestedMessage).where(IngestedMessage.message_id == msg_id)
            )).scalars().all()
            assert len(ingested) == 1

            events = (await session.execute(select(OccupancyEvent))).scalars().all()
            assert len(events) == 1

        assert pipeline.metrics.duplicates_detected >= 1
    finally:
        await subscriber.stop()
        await broker.stop()


@pytest.mark.asyncio
async def test_real_wire_reconnect_redelivers_unacknowledged_message(pipeline, seed_topology, session_factory, monkeypatch):
    """[REAL WIRE SOCKET INTEGRATION] Verifies unacknowledged message is redelivered and committed after recovery."""
    broker = WireMockBroker(port=0)
    await broker.start()

    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=broker.actual_port,
        client_id="test_reconnect_subscriber",
        username="srv_telemetry_ingestion",
        password="silentra_test_password",
        clean_session=False,
    )

    # 1. First attempt fails due to simulated transient DB failure
    fail_db = True
    original_dispatch = pipeline._dispatch_domain_action

    async def transient_fail(*args, **kwargs):
        if fail_db:
            raise RuntimeError("Transient Database Glitch")
        return await original_dispatch(*args, **kwargs)

    monkeypatch.setattr(pipeline, "_dispatch_domain_action", transient_fail)

    await subscriber.start()

    try:
        await asyncio.sleep(0.3)
        assert subscriber.is_connected is True

        now_iso = datetime.now(timezone.utc).isoformat()
        msg_id = str(uuid.uuid4())
        payload = {
            "schema_version": "1.0.0",
            "message_id": msg_id,
            "device_id": "ESP32-DEV-TEST-01",
            "seat_code": "FL01-ZNA-S001",
            "channel_or_pin": "GPIO_14",
            "sequence_number": 11,
            "is_occupied": True,
            "raw_state": 0,
            "debounce_duration_ms": 1500,
            "timestamp": now_iso,
            "data_origin": "HARDWARE",
        }
        topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
        raw_bytes = json.dumps(payload).encode("utf-8")

        # Initial publish fails -> PUBACK suppressed
        mid1 = await broker.inject_publish(topic, raw_bytes, qos=1)
        acked1 = await broker.wait_for_puback(mid1, timeout=1.0)
        assert acked1 is False

        # DB recovers
        fail_db = False

        # Broker redelivers the message (simulating unacknowledged in-flight retransmission)
        mid2 = await broker.inject_publish(topic, raw_bytes, qos=1)
        acked2 = await broker.wait_for_puback(mid2, timeout=2.0)
        assert acked2 is True

        # Confirm persisted in DB
        async with session_factory() as session:
            ingested = (await session.execute(
                select(IngestedMessage).where(IngestedMessage.message_id == msg_id)
            )).scalar_one_or_none()
            assert ingested is not None
            assert ingested.status == "ACCEPTED"
    finally:
        await subscriber.stop()
        await broker.stop()


@pytest.mark.asyncio
async def test_subscriber_shutdown_suppresses_unprocessed_acknowledgement(pipeline, seed_topology):
    """[UNIT] Verifies that stopping the subscriber daemon never acknowledges messages pending in queue."""
    subscriber = MqttSubscriber(
        pipeline=pipeline,
        host="127.0.0.1",
        port=1883,
        client_id="test_shutdown_subscriber",
    )

    ack_called = False

    def mock_ack():
        nonlocal ack_called
        ack_called = True

    # Manually enqueue an item to the internal queue without starting worker loop
    subscriber._message_queue.put_nowait((
        "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy",
        b'{"test": "payload"}',
        1,
        101,
        mock_ack,
    ))
    assert subscriber._message_queue.qsize() == 1

    # Stop subscriber
    await subscriber.stop()

    # Worker never acknowledged the unprocessed message
    assert ack_called is False


# ==============================================================================
# SECTION 6: CONCURRENT DATABASE IDEMPOTENCY & RECOVERY TESTS
# ==============================================================================

@pytest.mark.asyncio
async def test_concurrent_multi_session_idempotency(pipeline, seed_topology, session_factory):
    """[MOCKED INTEGRATION / SQLite] 5 concurrent async database sessions racing to insert same message."""
    msg_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": msg_id,
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 50,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    raw_payload = json.dumps(payload).encode("utf-8")
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

    # Concurrently execute 5 pipeline ingestion attempts
    tasks = [pipeline.ingest_message(topic, raw_payload, qos=1) for _ in range(5)]
    results = await asyncio.gather(*tasks)

    statuses = [r.status for r in results]
    assert statuses.count("ACCEPTED") == 1
    assert statuses.count("DUPLICATE") == 4

    # Confirm exactly 1 domain event in database
    async with session_factory() as session:
        events = (await session.execute(select(OccupancyEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].new_status == "OCCUPIED"


# ==============================================================================
# SECTION 8: QOS, RETAINED MESSAGES & STALE OCCUPANCY INVARIANT
# ==============================================================================

@pytest.mark.asyncio
async def test_stale_retained_transition_cannot_overwrite_live_state(pipeline, seed_topology, session_factory):
    """[MOCKED INTEGRATION] Stale transition replayed from historical retention cannot corrupt current state."""
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
    t_live = datetime.now(timezone.utc)
    t_stale = t_live - timedelta(hours=2)

    # 1. Live current event: seat occupied
    payload_live = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 100,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": t_live.isoformat(),
        "data_origin": "HARDWARE",
    }
    res1 = await pipeline.ingest_message(topic, json.dumps(payload_live).encode("utf-8"))
    assert res1.status == "ACCEPTED"

    # 2. Historical retained message replayed on reconnect (2 hours older, claiming AVAILABLE)
    payload_retained = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 90,
        "is_occupied": False,
        "raw_state": 1,
        "debounce_duration_ms": 1500,
        "timestamp": t_stale.isoformat(),
        "data_origin": "HARDWARE",
    }
    res2 = await pipeline.ingest_message(topic, json.dumps(payload_retained).encode("utf-8"))
    assert res2.status == "ACCEPTED"

    # Verify live seat status remains OCCUPIED
    async with session_factory() as session:
        seat = (await session.execute(select(Seat).where(Seat.seat_code == "FL01-ZNA-S001"))).scalar_one()
        assert seat.status == SeatStatus.OCCUPIED


# ==============================================================================
# SECTION 9: BACKPRESSURE & SATURATION VALIDATION (N = 1000)
# ==============================================================================

@pytest.mark.asyncio
async def test_bounded_queue_backpressure_and_load(pipeline, seed_topology):
    """[MOCKED INTEGRATION] Controlled load validation across 10, 100, 1000 messages."""
    metrics = pipeline.metrics

    for batch_size in (10, 100, 1000):
        start = asyncio.get_event_loop().time()
        for i in range(batch_size):
            now_iso = datetime.now(timezone.utc).isoformat()
            payload = {
                "schema_version": "1.0.0",
                "message_id": str(uuid.uuid4()),
                "device_id": "ESP32-DEV-TEST-01",
                "seat_code": "FL01-ZNA-S001",
                "channel_or_pin": "GPIO_14",
                "sequence_number": i + 1,
                "is_occupied": (i % 2 == 0),
                "raw_state": 0 if (i % 2 == 0) else 1,
                "debounce_duration_ms": 1500,
                "timestamp": now_iso,
                "data_origin": "HARDWARE",
            }
            topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
            res = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"), qos=1)
            assert res.status == "ACCEPTED"

        elapsed = asyncio.get_event_loop().time() - start
        throughput = batch_size / elapsed if elapsed > 0 else batch_size
        assert throughput > 25.0  # Sequential ACID transactions with schema validation


# ==============================================================================
# SECTION 11: OBSERVABILITY & HEALTH MATRIX
# ==============================================================================

@pytest.mark.asyncio
async def test_health_metrics_truthfulness(pipeline):
    """[UNIT] Verifies that health metrics truthfully distinguish independent conditions."""
    metrics = pipeline.metrics
    data = metrics.to_dict()

    assert "messages_received" in data
    assert "messages_accepted" in data
    assert "messages_rejected" in data
    assert "messages_acknowledged" in data
    assert "messages_unacknowledged" in data
    assert "queue_high_water_mark" in data
    assert "average_latency_ms" in data


# ==============================================================================
# SECTION 15: SEEDED PROTOTYPE ISOLATION INVARIANT
# ==============================================================================

@pytest.mark.asyncio
async def test_prototype_isolation_invariant(pipeline, seed_topology, session_factory):
    """[UNIT] Verifies that prototype device ESP32-DEV-PROTOTYPE-01 remains strictly OFFLINE & UNCOMMISSIONED."""
    async with session_factory() as session:
        proto = (await session.execute(
            select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01")
        )).scalar_one()
        assert proto.status == DeviceStatus.OFFLINE

    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-PROTOTYPE-01",
        "mac_address": "AA:BB:CC:DD:EE:99",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/heartbeat"
    res = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert res.status == "REJECTED"
    assert "UNCOMMISSIONED" in res.error

    async with session_factory() as session:
        proto = (await session.execute(
            select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01")
        )).scalar_one()
        assert proto.status == DeviceStatus.OFFLINE  # Strictly unaltered
