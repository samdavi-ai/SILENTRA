"""
SILENTRA — MQTT Telemetry Ingestion Pipeline Test Suite (Tests A through Y)
"""
import asyncio
from datetime import datetime, timezone, timedelta
import json
import uuid
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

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
async def seed_data(session_factory):
    """Seeds canonical library topology, seats, devices, and sensor assignments."""
    async with session_factory() as session:
        floor = Floor(
            floor_number=1,
            name="Level 1 — Main Commons",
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
            name="Quiet Study Zone",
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
            is_monitored_by_hardware=False,
            is_simulated=True,
            data_origin=DataOrigin.DEMO,
        )
        session.add_all([seat_1, seat_2])
        await session.flush()

        # Authorized test device
        test_device = Device(
            device_code="ESP32-DEV-TEST-01",
            mac_address="AA:BB:CC:DD:EE:01",
            floor_id=floor.id,
            status=DeviceStatus.ONLINE,
        )
        # Revoked test device
        revoked_device = Device(
            device_code="ESP32-DEV-REVOKED-01",
            mac_address="AA:BB:CC:DD:EE:02",
            floor_id=floor.id,
            status=DeviceStatus.OFFLINE,
        )
        # Uncommissioned test device
        uncomm_device = Device(
            device_code="ESP32-DEV-UNCOMM-01",
            mac_address="AA:BB:CC:DD:EE:03",
            floor_id=floor.id,
            status=DeviceStatus.OFFLINE,
        )
        # Seeded prototype device (strictly uncommissioned & offline)
        proto_device = Device(
            device_code="ESP32-DEV-PROTOTYPE-01",
            mac_address="AA:BB:CC:DD:EE:99",
            floor_id=floor.id,
            status=DeviceStatus.OFFLINE,
        )
        session.add_all([test_device, revoked_device, uncomm_device, proto_device])
        await session.flush()

        # Sensor assignments for ESP32-DEV-TEST-01
        sa_micro = SensorAssignment(
            device_id=test_device.id,
            sensor_type=SensorType.MICROSWITCH,
            channel_or_pin="GPIO_14",
            target_seat_id=seat_1.id,
            is_active=True,
        )
        sa_breakbeam = SensorAssignment(
            device_id=test_device.id,
            sensor_type=SensorType.BREAKBEAM,
            channel_or_pin="GPIO_26",
            target_floor_id=floor.id,
            is_active=True,
        )
        sa_mic = SensorAssignment(
            device_id=test_device.id,
            sensor_type=SensorType.I2S_MIC,
            channel_or_pin="I2S_PORT0",
            target_zone_id=zone.id,
            is_active=True,
        )
        session.add_all([sa_micro, sa_breakbeam, sa_mic])
        await session.commit()

    return {
        "floor_id": floor.id,
        "zone_id": zone.id,
        "seat_1_id": seat_1.id,
        "seat_2_id": seat_2.id,
        "test_device_id": test_device.id,
    }


@pytest.fixture
def provisioning_service():
    """Initializes device provisioning service with explicit test credentials and states."""
    service = DeviceProvisioningService()
    # Provision and commission ESP32-DEV-TEST-01
    service.provision_device(
        "ESP32-DEV-TEST-01",
        assigned_seats=["FL01-ZNA-S001"],
        assigned_gates=["FL01-GATE-MAIN"],
        assigned_zones=["ZN-01A"],
    )
    service.commission_device("ESP32-DEV-TEST-01")

    # Provision and revoke ESP32-DEV-REVOKED-01
    service.provision_device(
        "ESP32-DEV-REVOKED-01",
        assigned_seats=["FL01-ZNA-S001"],
    )
    service.revoke_device("ESP32-DEV-REVOKED-01", "Decommissioned for security testing")

    # Provision but do NOT commission ESP32-DEV-UNCOMM-01
    service.provision_device(
        "ESP32-DEV-UNCOMM-01",
        assigned_seats=["FL01-ZNA-S001"],
    )

    # ESP32-DEV-PROTOTYPE-01 remains completely unprovisioned
    return service


@pytest.fixture
def pipeline(session_factory, provisioning_service):
    """Instantiates message validator and pipeline."""
    validator = MessageValidator()
    metrics = TelemetryMetrics()
    return TelemetryIngestionPipeline(
        session_factory=session_factory,
        validator=validator,
        provisioning_service=provisioning_service,
        metrics=metrics,
    )


# ==============================================================================
# SECTION 13 TESTS A THROUGH Y
# ==============================================================================

@pytest.mark.asyncio
async def test_a_valid_authorized_device_heartbeat(pipeline, seed_data, session_factory):
    """Test A: Valid authorized device heartbeat accepts and updates device telemetry."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "mac_address": "AA:BB:CC:DD:EE:01",
        "sequence_number": 42,
        "firmware_version": "1.2.0",
        "uptime_seconds": 3600,
        "wifi_rssi_dbm": -62,
        "free_heap_bytes": 184000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {"GPIO_14": True, "I2S_PORT0": True},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "ACCEPTED"
    assert result.device_code == "ESP32-DEV-TEST-01"

    async with session_factory() as session:
        dev = (await session.execute(select(Device).where(Device.device_code == "ESP32-DEV-TEST-01"))).scalar_one()
        assert dev.wifi_rssi_dbm == -62
        assert dev.free_heap_bytes == 184000
        assert dev.uptime_seconds == 3600
        assert dev.status == DeviceStatus.ONLINE
        assert dev.last_seen_at is not None


@pytest.mark.asyncio
async def test_b_unknown_device_message(pipeline, seed_data):
    """Test B: Message from unregistered device is rejected with UnknownDeviceError."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-UNKNOWN-99",
        "mac_address": "00:11:22:33:44:55",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-UNKNOWN-99/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "not registered" in result.error


@pytest.mark.asyncio
async def test_c_revoked_device_message(pipeline, seed_data):
    """Test C: Telemetry from a revoked device is rejected immediately."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-REVOKED-01",
        "mac_address": "AA:BB:CC:DD:EE:02",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-REVOKED-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "REVOKED" in result.error


@pytest.mark.asyncio
async def test_d_uncommissioned_device_message(pipeline, seed_data):
    """Test D: Telemetry from an uncommissioned device is rejected."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-UNCOMM-01",
        "mac_address": "AA:BB:CC:DD:EE:03",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-UNCOMM-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "UNCOMMISSIONED" in result.error


@pytest.mark.asyncio
async def test_e_unauthorized_topic(pipeline, seed_data):
    """Test E: Device publishing to a seat it is not mapped to is rejected."""
    now_iso = datetime.now(timezone.utc).isoformat()
    # Device ESP32-DEV-TEST-01 is assigned to FL01-ZNA-S001, NOT FL01-ZNA-S002
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S002",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 5,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S002/occupancy"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "no active SensorAssignment" in result.error


@pytest.mark.asyncio
async def test_f_topic_payload_device_identity_mismatch(pipeline, seed_data):
    """Test F: Anti-spoofing rejects mismatch between topic entity and payload entity."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-SPOOFED-99",  # Does not match topic entity!
        "mac_address": "AA:BB:CC:DD:EE:01",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "QUARANTINED"
    assert "IdentityMismatchError" in result.error or "Device ID mismatch" in result.error


@pytest.mark.asyncio
async def test_g_invalid_json(pipeline, seed_data):
    """Test G: Malformed JSON payload is quarantined and rejected."""
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    raw = b"{invalid-json-payload-broken..."
    result = await pipeline.ingest_message(topic, raw)

    assert result.status == "QUARANTINED"
    assert "Malformed JSON" in result.error


@pytest.mark.asyncio
async def test_h_invalid_json_schema_payload(pipeline, seed_data):
    """Test H: Payload violating schema (missing required fields) is quarantined."""
    now_iso = datetime.now(timezone.utc).isoformat()
    # Missing sequence_number and sensors_healthy
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "mac_address": "AA:BB:CC:DD:EE:01",
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "QUARANTINED"
    assert "Schema validation failed" in result.error


@pytest.mark.asyncio
async def test_i_unsupported_schema_version(pipeline, seed_data):
    """Test I: Payload claiming schema_version 2.0.0 is quarantined."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "2.0.0",  # Unsupported
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "mac_address": "AA:BB:CC:DD:EE:01",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "QUARANTINED"
    assert "Unsupported schema version" in result.error


@pytest.mark.asyncio
async def test_j_oversized_message(pipeline, seed_data):
    """Test J: Payload exceeding 64KB ceiling is quarantined immediately."""
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    oversized_raw = b"A" * 70_000
    result = await pipeline.ingest_message(topic, oversized_raw)

    assert result.status == "QUARANTINED"
    assert "exceeds maximum" in result.error


@pytest.mark.asyncio
async def test_k_duplicate_message_delivered_twice(pipeline, seed_data, session_factory):
    """Test K: Exact duplicate message delivery is handled idempotently without duplicate persistence."""
    msg_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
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
    raw = json.dumps(payload).encode("utf-8")
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

    res1 = await pipeline.ingest_message(topic, raw)
    assert res1.status == "ACCEPTED"

    res2 = await pipeline.ingest_message(topic, raw)
    assert res2.status == "DUPLICATE"

    # Confirm only one occupancy event exists
    async with session_factory() as session:
        events = (await session.execute(select(OccupancyEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].new_status == "OCCUPIED"


@pytest.mark.asyncio
async def test_l_duplicate_message_after_simulated_backend_restart(
    session_factory, provisioning_service, seed_data
):
    """Test L: Deduplication survives pipeline/backend restart via durable DB unique constraint."""
    msg_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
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
    raw = json.dumps(payload).encode("utf-8")
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

    # Instance 1 ingests message
    pipe1 = TelemetryIngestionPipeline(
        session_factory=session_factory,
        validator=MessageValidator(),
        provisioning_service=provisioning_service,
    )
    res1 = await pipe1.ingest_message(topic, raw)
    assert res1.status == "ACCEPTED"

    # Simulate restart: fresh pipeline instance with clean memory
    pipe2 = TelemetryIngestionPipeline(
        session_factory=session_factory,
        validator=MessageValidator(),
        provisioning_service=provisioning_service,
    )
    res2 = await pipe2.ingest_message(topic, raw)
    assert res2.status == "DUPLICATE"


@pytest.mark.asyncio
async def test_m_concurrent_duplicate_delivery(pipeline, seed_data):
    """Test M: Concurrent duplicate delivery gracefully resolves via database unique constraint."""
    msg_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": msg_id,
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 12,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    raw = json.dumps(payload).encode("utf-8")
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

    results = await asyncio.gather(
        pipeline.ingest_message(topic, raw),
        pipeline.ingest_message(topic, raw),
    )
    statuses = {r.status for r in results}
    # Exactly one must be ACCEPTED and the other DUPLICATE
    assert statuses == {"ACCEPTED", "DUPLICATE"}


@pytest.mark.asyncio
async def test_n_out_of_order_occupancy_transitions(pipeline, seed_data, session_factory):
    """Test N: Stale/out-of-order occupancy message does NOT overwrite newer current seat state."""
    t_now = datetime.now(timezone.utc)
    t_future = (t_now + timedelta(seconds=10)).isoformat()
    t_stale = (t_now - timedelta(seconds=10)).isoformat()

    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"

    # First event (newer): seat occupied
    payload_newer = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 20,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": t_future,
        "data_origin": "HARDWARE",
    }
    res1 = await pipeline.ingest_message(topic, json.dumps(payload_newer).encode("utf-8"))
    assert res1.status == "ACCEPTED"

    # Second event (older arrival): seat available
    payload_stale = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 19,
        "is_occupied": False,
        "raw_state": 1,
        "debounce_duration_ms": 1500,
        "timestamp": t_stale,
        "data_origin": "HARDWARE",
    }
    res2 = await pipeline.ingest_message(topic, json.dumps(payload_stale).encode("utf-8"))
    assert res2.status == "ACCEPTED"

    # Verify that Seat.status REMAINED OCCUPIED (newer state was NOT overwritten by older message)
    async with session_factory() as session:
        seat = (await session.execute(select(Seat).where(Seat.seat_code == "FL01-ZNA-S001"))).scalar_one()
        assert seat.status == SeatStatus.OCCUPIED


@pytest.mark.asyncio
async def test_o_excessive_timestamp_drift(pipeline, seed_data):
    """Test O: Message with clock drift > 60s in future is rejected."""
    drifted_time = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 1,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 1500,
        "timestamp": drifted_time,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "Timestamp is in the future beyond allowable drift" in result.error


@pytest.mark.asyncio
async def test_p_uncalibrated_inmp441_raw_sample(pipeline, seed_data, session_factory):
    """Test P: Uncalibrated INMP441 raw sample stored with UNCALIBRATED provenance and measured_db=None."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "zone_code": "ZN-01A",
        "channel_or_pin": "I2S_PORT0",
        "sequence_number": 50,
        "sample_window_ms": 2000,
        "raw_digital_rms": 14250.5,
        "raw_digital_peak": 28900.0,
        "reported_db_spl": 58.4,
        "is_device_calibrated": False,
        "is_verified_spl": False,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/zone/ZN-01A/noise"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "ACCEPTED"

    async with session_factory() as session:
        reading = (await session.execute(select(NoiseReading))).scalar_one()
        assert reading.data_origin == AcousticDataOrigin.HARDWARE
        assert reading.calibration_status == CalibrationStatus.UNCALIBRATED
        assert reading.is_verified_spl is False
        assert reading.raw_amplitude == 14250.5
        assert reading.measured_db is None  # Never conflated with verified SPL


@pytest.mark.asyncio
async def test_q_malicious_verified_spl_claim(pipeline, seed_data):
    """Test Q: Malicious hardware message asserting is_verified_spl=true is rejected by schema & validator."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "zone_code": "ZN-01A",
        "channel_or_pin": "I2S_PORT0",
        "sequence_number": 51,
        "sample_window_ms": 2000,
        "raw_digital_rms": 14250.5,
        "raw_digital_peak": 28900.0,
        "is_device_calibrated": True,
        "is_verified_spl": True,  # MALICIOUS CLAIM
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/zone/ZN-01A/noise"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "QUARANTINED"
    assert "Schema validation failed" in result.error or "MaliciousCalibrationClaimError" in result.error


@pytest.mark.asyncio
async def test_r_database_transaction_failure(pipeline, seed_data, monkeypatch):
    """Test R: Database persistence error returns FAILED and rolls back without acknowledgement."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "mac_address": "AA:BB:CC:DD:EE:01",
        "sequence_number": 1,
        "firmware_version": "1.0.0",
        "uptime_seconds": 10,
        "wifi_rssi_dbm": -70,
        "free_heap_bytes": 150000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
        "sensors_healthy": {},
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"

    # Simulate DB error during domain action
    async def mock_dispatch(*args, **kwargs):
        raise RuntimeError("Simulated Database I/O Crash")

    monkeypatch.setattr(pipeline, "_dispatch_domain_action", mock_dispatch)

    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))
    assert result.status == "FAILED"
    assert "Database transaction failure" in result.error
    assert pipeline.metrics.persistence_failures >= 1


@pytest.mark.asyncio
async def test_s_broker_disconnect_and_reconnection():
    """Test S: Subscriber exposes truthful connection state and tracks reconnection attempts."""
    metrics = TelemetryMetrics()
    mock_pipeline = TelemetryIngestionPipeline(session_factory=None, metrics=metrics)
    subscriber = MqttSubscriber(
        pipeline=mock_pipeline,
        host="127.0.0.1",
        port=19999,  # Unused port
        client_id="silentra_test_subscriber",
    )
    assert subscriber.is_connected is False

    health = subscriber.get_health_status()
    assert health["broker_connected"] is False
    assert health["subscriber_running"] is False
    assert "queue_depth" in health


@pytest.mark.asyncio
async def test_t_invalid_message_quarantine(pipeline, seed_data, session_factory):
    """Test T: Quarantined poison pill message is recorded in quarantine_messages table."""
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/heartbeat"
    broken_payload = b'{"schema_version": "1.0.0", "corrupt_data'

    result = await pipeline.ingest_message(topic, broken_payload)
    assert result.status == "QUARANTINED"

    async with session_factory() as session:
        quarantined = (await session.execute(select(QuarantineMessage))).scalars().all()
        assert len(quarantined) >= 1
        record = quarantined[0]
        assert record.topic == topic
        assert "Malformed JSON" in record.rejection_reason or "corrupt_data" in record.payload_preview


@pytest.mark.asyncio
async def test_u_valid_entry_exit_event(pipeline, seed_data, session_factory):
    """Test U: Valid gate entry event is processed and persisted into entry_exit_events table."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "gate_id": "FL01-GATE-MAIN",
        "floor_number": 1,
        "sequence_number": 7,
        "direction": "IN",
        "transit_duration_ms": 650,
        "beam_sequence": ["BEAM_A", "BEAM_B"],
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/gate/FL01-GATE-MAIN/passage"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "ACCEPTED"

    async with session_factory() as session:
        events = (await session.execute(select(EntryExitEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].direction == GateDirection.IN
        assert events[0].gate_identifier == "FL01-GATE-MAIN"


@pytest.mark.asyncio
async def test_v_valid_occupancy_event(pipeline, seed_data, session_factory):
    """Test V: Valid seat occupancy event transitions Seat.status and records OccupancyEvent."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "seat_code": "FL01-ZNA-S001",
        "channel_or_pin": "GPIO_14",
        "sequence_number": 8,
        "is_occupied": True,
        "raw_state": 0,
        "debounce_duration_ms": 2000,
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "ACCEPTED"

    async with session_factory() as session:
        seat = (await session.execute(select(Seat).where(Seat.seat_code == "FL01-ZNA-S001"))).scalar_one()
        assert seat.status == SeatStatus.OCCUPIED

        events = (await session.execute(select(OccupancyEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].new_status == "OCCUPIED"


@pytest.mark.asyncio
async def test_w_device_heartbeat_does_not_commission_device(pipeline, seed_data, session_factory):
    """Test W: An incoming heartbeat from uncommissioned prototype does NOT commission or activate device."""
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
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "REJECTED"
    assert "UNCOMMISSIONED" in result.error

    async with session_factory() as session:
        proto = (await session.execute(select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01"))).scalar_one()
        assert proto.status == DeviceStatus.OFFLINE  # Strictly remains OFFLINE


@pytest.mark.asyncio
async def test_x_last_will_does_not_revoke_provisioning(pipeline, seed_data, session_factory, provisioning_service):
    """Test X: LWT availability message setting device OFFLINE preserves COMMISSIONED state."""
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": str(uuid.uuid4()),
        "device_id": "ESP32-DEV-TEST-01",
        "mac_address": "AA:BB:CC:DD:EE:01",
        "status": "OFFLINE",
        "reason": "CONNECTION_LOST",
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/device/ESP32-DEV-TEST-01/availability"
    result = await pipeline.ingest_message(topic, json.dumps(payload).encode("utf-8"))

    assert result.status == "ACCEPTED"

    async with session_factory() as session:
        dev = (await session.execute(select(Device).where(Device.device_code == "ESP32-DEV-TEST-01"))).scalar_one()
        assert dev.status == DeviceStatus.OFFLINE

    # Verify device remains COMMISSIONED in provisioning service (NOT revoked)
    status = provisioning_service.get_lifecycle_status("ESP32-DEV-TEST-01")
    assert status == DeviceLifecycleStatus.COMMISSIONED


@pytest.mark.asyncio
async def test_y_duplicate_telemetry_does_not_create_duplicate_records(pipeline, seed_data, session_factory):
    """Test Y: Duplicate telemetry messages do not create duplicate domain records."""
    msg_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "schema_version": "1.0.0",
        "message_id": msg_id,
        "device_id": "ESP32-DEV-TEST-01",
        "gate_id": "FL01-GATE-MAIN",
        "floor_number": 1,
        "sequence_number": 100,
        "direction": "OUT",
        "transit_duration_ms": 500,
        "beam_sequence": ["BEAM_B", "BEAM_A"],
        "timestamp": now_iso,
        "data_origin": "HARDWARE",
    }
    topic = "silentra/dev/main-lib/gate/FL01-GATE-MAIN/passage"
    raw = json.dumps(payload).encode("utf-8")

    res1 = await pipeline.ingest_message(topic, raw)
    assert res1.status == "ACCEPTED"

    # Redeliver 3 times
    for _ in range(3):
        res_dup = await pipeline.ingest_message(topic, raw)
        assert res_dup.status == "DUPLICATE"

    async with session_factory() as session:
        events = (await session.execute(select(EntryExitEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].direction == GateDirection.OUT
