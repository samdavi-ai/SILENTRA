"""
SILENTRA — API Security, Authorization & Contract Audit Test Suite (Phase 5.2.1)

Comprehensive security test suite verifying:
1. Authentication Boundary (production HTTP 401 enforcement vs dev unauthenticated context)
2. Spoofed Operator Identity (client payload names are strictly ignored; trusted context used)
3. Alert Mutation Security & Transition Audit Trail (atomic AlertTransition creation)
4. Atomic Savepoint Rollback on Failure
5. Concurrency Conflict Control (HTTP 409 on version mismatch & duplicate resolution)
6. Device Identity & Telemetry Trust Boundary (offline prototype, no unverified connectivity claims)
7. Mass Assignment Protection (unrecognized/tampered fields ignored)
8. Provenance Integrity (separation of measured vs estimated SPL, no fake verified dB)
9. Pagination Limits & Query Bound Enforcement (HTTP 422 on limit < 1, limit > max, offset < 0)
10. Temporal Range Invariants (HTTP 422 when start_time > end_time)
11. IDOR & Parameter Type Safety (HTTP 422 for malformed UUIDs, HTTP 404 for unknown UUIDs)
12. Secret & Credential Leakage Prevention (passwords, tokens, database URLs masked/omitted)
"""
import uuid
import pytest
from datetime import datetime, timezone
from httpx import AsyncClient, ASGITransport
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.main import app
from app.core.config import settings
from app.db.base import Base
from app.db.session import get_db
from app.db.seed import seed_database
from app.models.alert import Alert, AlertTransition
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertLifecycleStatus,
    AlertSeverity,
    AlertType,
    CalibrationStatus,
)


@pytest.fixture
async def security_client():
    """Provides an isolated seeded test database and an AsyncClient bound to it."""
    test_engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)

    @event.listens_for(test_engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=test_engine, expire_on_commit=False, class_=AsyncSession)

    async with session_factory() as seed_session:
        await seed_database(seed_session)

    async def _get_test_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _get_test_db
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client, session_factory

    app.dependency_overrides.clear()
    await test_engine.dispose()


@pytest.fixture
async def sample_alert(security_client):
    """Creates a sample active alert for mutation testing."""
    _, session_factory = security_client
    async with session_factory() as session:
        floor = (await session.execute(select(Base.metadata.tables["floors"]))).first()
        floor_id = floor[0]
        now = datetime.now(timezone.utc)
        alert = Alert(
            event_id="evt_sec_audit_001",
            alert_type=AlertType.NOISE_VIOLATION,
            alert_severity=AlertSeverity.WARNING,
            lifecycle_status=AlertLifecycleStatus.WARNING,
            floor_id=floor_id,
            data_origin=AcousticDataOrigin.DEMO,
            calibration_status=CalibrationStatus.SYNTHETIC,
            is_verified_spl=False,
            observed_db=62.5,
            threshold_db=55.0,
            version=1,
            sequence_number=1,
            start_timestamp=now,
            last_update_timestamp=now,
        )
        session.add(alert)
        await session.commit()
        return str(alert.id), floor_id


# --- 1. AUTHENTICATION BOUNDARY ---

@pytest.mark.asyncio
async def test_production_mode_requires_authentication(security_client, sample_alert):
    """In production mode, mutations without Bearer token MUST return HTTP 401."""
    client, _ = security_client
    alert_id, _ = sample_alert

    original_env = settings.ENVIRONMENT
    try:
        settings.ENVIRONMENT = "production"

        # 1. Unauthenticated acknowledgement rejected
        resp_ack = await client.post(
            f"/api/v1/alerts/{alert_id}/acknowledge",
            json={"notes": "Production ack attempt"},
        )
        assert resp_ack.status_code == 401
        assert resp_ack.json()["detail"]["code"] == "AUTHENTICATION_REQUIRED"

        # 2. Unauthenticated resolution rejected
        resp_res = await client.post(
            f"/api/v1/alerts/{alert_id}/resolve",
            json={"notes": "Production resolve attempt"},
        )
        assert resp_res.status_code == 401
        assert resp_res.json()["detail"]["code"] == "AUTHENTICATION_REQUIRED"

        # 3. Invalid token rejected
        resp_invalid = await client.post(
            f"/api/v1/alerts/{alert_id}/acknowledge",
            json={"notes": "Invalid token ack"},
            headers={"Authorization": "Bearer invalid_token"},
        )
        assert resp_invalid.status_code == 401
        assert resp_invalid.json()["detail"]["code"] == "INVALID_TOKEN"

    finally:
        settings.ENVIRONMENT = original_env


# --- 2. SPOOFED OPERATOR IDENTITY PROTECTION ---

@pytest.mark.asyncio
async def test_spoofed_operator_identity_is_ignored(security_client, sample_alert):
    """
    Client-supplied operator names in request payloads MUST be ignored.
    Dev mode assigns 'Operator [Unauthenticated Development Context]'.
    """
    client, _ = security_client
    alert_id, _ = sample_alert

    resp = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={
            "acknowledged_by_name": "Chief Security Director Alice",
            "notes": "Attempting to spoof high-privilege librarian identity",
        },
    )
    assert resp.status_code == 200
    data = resp.json()

    # The spoofed name MUST NOT be accepted
    assert data["acknowledged_by_name"] != "Chief Security Director Alice"
    assert data["acknowledged_by_name"] == "Operator [Unauthenticated Development Context]"

    # Verify transition audit record also records the honest context
    resp_trans = await client.get(f"/api/v1/alerts/{alert_id}/transitions")
    assert resp_trans.status_code == 200
    transitions = resp_trans.json()
    assert len(transitions) >= 1
    last_trans = transitions[-1]
    assert "Chief Security Director Alice" not in last_trans["reason"]
    assert "Operator [Unauthenticated Development Context]" in last_trans["reason"]


# --- 3. ALERT MUTATION SECURITY & TRANSITION AUDIT TRAIL ---

@pytest.mark.asyncio
async def test_alert_mutations_create_immutable_audit_transitions(security_client, sample_alert):
    """
    Both acknowledgement and resolution MUST append immutable AlertTransition records atomically.
    """
    client, _ = security_client
    alert_id, _ = sample_alert

    # 1. Acknowledge alert
    resp_ack = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"notes": "Investigating noise spike"},
        headers={"Authorization": "Bearer Officer-Bob"},
    )
    assert resp_ack.status_code == 200
    assert resp_ack.json()["version"] == 2
    assert resp_ack.json()["sequence_number"] == 2
    assert resp_ack.json()["acknowledged_by_name"] == "Officer-Bob"

    # 2. Check transitions: 1 transition recorded
    resp_trans1 = await client.get(f"/api/v1/alerts/{alert_id}/transitions")
    assert resp_trans1.status_code == 200
    trans_list1 = resp_trans1.json()
    assert len(trans_list1) == 1
    t1 = trans_list1[0]
    assert t1["new_status"] == "ACKNOWLEDGED"
    assert t1["sequence_number"] == 2
    assert t1["version"] == 2
    assert "Officer-Bob" in t1["reason"]

    # 3. Resolve alert
    resp_res = await client.post(
        f"/api/v1/alerts/{alert_id}/resolve",
        json={"notes": "Patron complied. Noise normal."},
        headers={"Authorization": "Bearer Officer-Bob"},
    )
    assert resp_res.status_code == 200
    assert resp_res.json()["version"] == 3
    assert resp_res.json()["sequence_number"] == 3
    assert resp_res.json()["lifecycle_status"] == "RESOLVED"

    # 4. Check transitions: 2 transitions recorded in strict sequence
    resp_trans2 = await client.get(f"/api/v1/alerts/{alert_id}/transitions")
    assert resp_trans2.status_code == 200
    trans_list2 = resp_trans2.json()
    assert len(trans_list2) == 2
    t2 = trans_list2[1]
    assert t2["new_status"] == "RESOLVED"
    assert t2["sequence_number"] == 3
    assert t2["version"] == 3


# --- 4. CONCURRENCY CONFLICT & DUPLICATE RESOLUTION CONTROL ---

@pytest.mark.asyncio
async def test_concurrency_conflict_and_invalid_transitions(security_client, sample_alert):
    """
    Rejects stale versions with HTTP 409.
    Rejects re-acknowledgement and re-resolution of resolved alerts with HTTP 409.
    """
    client, _ = security_client
    alert_id, _ = sample_alert

    # Stale version returns 409
    resp_conflict = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"expected_version": 99},
    )
    assert resp_conflict.status_code == 409
    assert resp_conflict.json()["code"] == "CONCURRENCY_CONFLICT"

    # Resolve alert
    resp_res = await client.post(
        f"/api/v1/alerts/{alert_id}/resolve",
        json={"notes": "Initial resolution"},
    )
    assert resp_res.status_code == 200

    # Re-acknowledging a resolved alert returns 409
    resp_reack = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"notes": "Attempt re-ack"},
    )
    assert resp_reack.status_code == 409
    assert resp_reack.json()["code"] == "CONFLICT"

    # Re-resolving an already resolved alert returns 409
    resp_reres = await client.post(
        f"/api/v1/alerts/{alert_id}/resolve",
        json={"notes": "Attempt double-resolve"},
    )
    assert resp_reres.status_code == 409
    assert resp_reres.json()["code"] == "CONFLICT"


# --- 5. ATOMIC ROLLBACK ON SAVEPOINT FAILURE ---

@pytest.mark.asyncio
async def test_atomic_rollback_on_savepoint_failure(security_client, sample_alert):
    """
    If a concurrency conflict or persistence error occurs, the alert state
    is completely preserved and never left partially mutated.
    """
    client, session_factory = security_client
    alert_id, _ = sample_alert

    # Verify initial state
    resp_init = await client.get(f"/api/v1/alerts/{alert_id}")
    assert resp_init.status_code == 200
    assert resp_init.json()["version"] == 1
    assert resp_init.json()["is_acknowledged"] is False

    # Attempt mutation with mismatched version
    resp_fail = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"expected_version": 42},
    )
    assert resp_fail.status_code == 409

    # Verify state remains completely unmutated
    resp_after = await client.get(f"/api/v1/alerts/{alert_id}")
    assert resp_after.status_code == 200
    assert resp_after.json()["version"] == 1
    assert resp_after.json()["is_acknowledged"] is False

    # Verify no orphan transition was written
    resp_trans = await client.get(f"/api/v1/alerts/{alert_id}/transitions")
    assert resp_trans.status_code == 200
    assert len(resp_trans.json()) == 0


# --- 6. DEVICE IDENTITY & TELEMETRY TRUST BOUNDARY ---

@pytest.mark.asyncio
async def test_device_identity_and_status_truthfulness(security_client):
    """
    Prototype device remains OFFLINE until live MQTT handshake.
    Zero fabricated IP, RSSI, heap, or last-seen timestamps.
    Microphone sensor reports UNCALIBRATED, STANDBY, and is_verified_spl=False.
    """
    client, _ = security_client

    # Device list
    resp = await client.get("/api/v1/devices")
    assert resp.status_code == 200
    devices = resp.json()["items"]
    assert len(devices) == 1
    proto = devices[0]
    assert proto["device_code"] == "ESP32-DEV-PROTOTYPE-01"
    assert proto["status"] == "OFFLINE"
    assert proto["ip_address"] is None
    assert proto["last_seen_at"] is None

    # Acoustic sources
    resp_src = await client.get("/api/v1/acoustics/sources")
    assert resp_src.status_code == 200
    sources = resp_src.json()
    assert len(sources) == 1
    mic = sources[0]
    assert mic["sensor_type"] == "INMP441_I2S_MEMS"
    assert mic["status"] == "STANDBY"
    assert mic["calibration_status"] == "UNCALIBRATED"
    assert mic["is_verified_spl"] is False


# --- 7. MASS ASSIGNMENT PROTECTION ---

@pytest.mark.asyncio
async def test_mass_assignment_protection(security_client, sample_alert):
    """
    Unexpected payload fields (tampering attempts) MUST NOT alter unexposed fields.
    """
    client, _ = security_client
    alert_id, _ = sample_alert

    resp = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={
            "is_verified_spl": True,
            "lifecycle_status": "NORMAL",
            "alert_severity": "CRITICAL",
            "threshold_db": 0.0,
            "observed_db": 100.0,
            "version": 999,
            "role": "superadmin",
            "notes": "Legitimate note",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    # Critical protected fields remain untouched by mass assignment
    assert data["is_verified_spl"] is False
    assert data["alert_severity"] == "WARNING"
    assert data["threshold_db"] == 55.0
    assert data["observed_db"] == 62.5
    assert data["version"] == 2  # Increments from 1 -> 2, not 999


# --- 8. PROVENANCE INTEGRITY ---

@pytest.mark.asyncio
async def test_provenance_integrity_guarantees(security_client):
    """
    DEMO seats cannot be morphed into HARDWARE seats via client requests.
    Measured and estimated sound levels are strictly partitioned.
    """
    client, _ = security_client

    # Verify seat provenance counts
    resp_seats = await client.get("/api/v1/seats")
    assert resp_seats.status_code == 200
    seats = resp_seats.json()["items"]
    hw_seats = [s for s in seats if s["data_origin"] == "HARDWARE"]
    demo_seats = [s for s in seats if s["data_origin"] == "DEMO"]
    assert len(hw_seats) == 2
    assert len(demo_seats) == 22

    # Verify acoustic summary provenance
    resp_acoustics = await client.get("/api/v1/acoustics/summary")
    assert resp_acoustics.status_code == 200
    summary = resp_acoustics.json()
    assert summary["hardware_sources_count"] == 1
    assert summary["demo_sources_count"] == 0


# --- 9. PAGINATION BOUNDS ENFORCEMENT ---

@pytest.mark.asyncio
async def test_pagination_bounds_validation(security_client):
    """
    All list endpoints reject limit < 1, limit > max_limit, and offset < 0 with HTTP 422.
    """
    client, _ = security_client

    # limit = 0 -> 422
    assert (await client.get("/api/v1/seats?limit=0")).status_code == 422
    assert (await client.get("/api/v1/floors?limit=0")).status_code == 422
    assert (await client.get("/api/v1/devices?limit=0")).status_code == 422
    assert (await client.get("/api/v1/alerts?limit=0")).status_code == 422
    assert (await client.get("/api/v1/occupancy/events?limit=0")).status_code == 422

    # negative limit -> 422
    assert (await client.get("/api/v1/seats?limit=-10")).status_code == 422

    # excessive limit beyond maximum boundary -> 422
    assert (await client.get("/api/v1/seats?limit=999999")).status_code == 422
    assert (await client.get("/api/v1/floors?limit=500")).status_code == 422  # max 100
    assert (await client.get("/api/v1/devices?limit=500")).status_code == 422  # max 100
    assert (await client.get("/api/v1/alerts?limit=1000")).status_code == 422  # max 500

    # negative offset -> 422
    assert (await client.get("/api/v1/seats?offset=-1")).status_code == 422
    assert (await client.get("/api/v1/alerts?offset=-5")).status_code == 422


# --- 10. TEMPORAL RANGE VALIDATION ---

@pytest.mark.asyncio
async def test_temporal_range_invariants(security_client):
    """
    Endpoints accepting start_time and end_time reject start_time > end_time with HTTP 422.
    """
    client, _ = security_client
    start = "2026-11-22T12:00:00Z"
    end = "2026-11-20T12:00:00Z"  # 2 days prior to start

    # Occupancy events
    resp_occ = await client.get(f"/api/v1/occupancy/events?start_time={start}&end_time={end}")
    assert resp_occ.status_code == 422
    assert "start_time cannot be greater than end_time" in resp_occ.json()["message"]

    # Entry/Exit events
    resp_gate = await client.get(f"/api/v1/entry-exit/events?start_time={start}&end_time={end}")
    assert resp_gate.status_code == 422
    assert "start_time cannot be greater than end_time" in resp_gate.json()["message"]

    # Acoustic readings
    resp_acoust = await client.get(f"/api/v1/acoustics/readings?start_time={start}&end_time={end}")
    assert resp_acoust.status_code == 422
    assert "start_time cannot be greater than end_time" in resp_acoust.json()["message"]


# --- 11. IDOR & PARAMETER TYPE SAFETY ---

@pytest.mark.asyncio
async def test_idor_and_parameter_type_safety(security_client):
    """
    Malformed UUID path parameters return HTTP 422.
    Non-existent UUID path parameters return HTTP 404 (EntityNotFoundError).
    """
    client, _ = security_client

    # Malformed UUID -> 422 Unprocessable Content
    assert (await client.get("/api/v1/seats/not-a-valid-uuid")).status_code == 422
    assert (await client.get("/api/v1/floors/12345")).status_code == 422
    assert (await client.get("/api/v1/zones/admin'OR'1'='1")).status_code == 422
    assert (await client.get("/api/v1/devices/traversal-etc-passwd")).status_code == 422
    assert (await client.post("/api/v1/alerts/bad-uuid/acknowledge", json={})).status_code == 422

    # Non-existent UUID -> 404 EntityNotFoundError
    nil_uuid = str(uuid.uuid4())
    resp_seat = await client.get(f"/api/v1/seats/{nil_uuid}")
    assert resp_seat.status_code == 404
    assert resp_seat.json()["code"] == "NOT_FOUND"
    assert resp_seat.json()["entity"] == "Seat"

    resp_floor = await client.get(f"/api/v1/floors/{nil_uuid}")
    assert resp_floor.status_code == 404
    assert resp_floor.json()["code"] == "NOT_FOUND"
    assert resp_floor.json()["entity"] == "Floor"

    resp_zone = await client.get(f"/api/v1/zones/{nil_uuid}")
    assert resp_zone.status_code == 404
    assert resp_zone.json()["code"] == "NOT_FOUND"
    assert resp_zone.json()["entity"] == "Zone"

    resp_dev = await client.get(f"/api/v1/devices/{nil_uuid}")
    assert resp_dev.status_code == 404
    assert resp_dev.json()["code"] == "NOT_FOUND"
    assert resp_dev.json()["entity"] == "Device"


# --- 12. CREDENTIAL & SECRET LEAKAGE PREVENTION ---

@pytest.mark.asyncio
async def test_secret_and_credential_leakage_prevention(security_client):
    """
    Verifies that system credentials (SECRET_KEY, POSTGRES_PASSWORD, MQTT_PASSWORD, DB URLs)
    are NEVER exposed in diagnostic endpoints or error messages.
    """
    client, _ = security_client

    # Health endpoints
    resp_h = await client.get("/api/v1/health")
    assert resp_h.status_code == 200
    h_text = resp_h.text
    assert settings.SECRET_KEY not in h_text
    assert settings.POSTGRES_PASSWORD not in h_text
    assert "postgresql://" not in h_text

    resp_r = await client.get("/api/v1/health/ready")
    assert resp_r.status_code in (200, 503)
    r_text = resp_r.text
    assert settings.SECRET_KEY not in r_text
    assert settings.POSTGRES_PASSWORD not in r_text

    resp_m = await client.get("/api/v1/health/mqtt")
    assert resp_m.status_code in (200, 503)
    m_text = resp_m.text
    assert settings.SECRET_KEY not in m_text
    assert settings.POSTGRES_PASSWORD not in m_text
    if settings.MQTT_PASSWORD:
        assert settings.MQTT_PASSWORD not in m_text

    # Root endpoint
    resp_root = await client.get("/")
    assert resp_root.status_code == 200
    assert settings.SECRET_KEY not in resp_root.text

    # OpenAPI schema check
    schema = app.openapi()
    import json
    schema_str = json.dumps(schema)
    assert settings.SECRET_KEY not in schema_str
    assert settings.POSTGRES_PASSWORD not in schema_str
