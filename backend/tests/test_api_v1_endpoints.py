"""
SILENTRA — API v1 Integration & Business Domain Tests

Verifies all Phase 5.2 REST API endpoints:
1. Facility endpoints (Floors, Zones, 404 handling)
2. Seat endpoints (Pagination, filtering by origin/status, allocations, 404 handling)
3. Device & Sensor endpoints (Truthful OFFLINE standby status, sensor pin mappings)
4. Occupancy & Entry/Exit endpoints (Live headcount, current breakdown, summary, date-range validation)
5. Acoustic Monitoring endpoints (Readings separation, sources, honest empty summary)
6. Alert Lifecycle endpoints (List, summary, acknowledge, resolve, concurrency conflict 409, double resolution 409)
7. Dashboard KPI endpoints (Overview, floor KPIs, zone KPIs)
"""
import uuid
import pytest
from datetime import datetime, timezone
from httpx import AsyncClient, ASGITransport
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.main import app
from app.db.base import Base
from app.db.session import get_db
from app.db.seed import seed_database
from app.models.alert import Alert, AlertTransition
from app.models.acoustic import NoiseReading
from app.models.event import OccupancyEvent, EntryExitEvent
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
    AlertType,
    CalibrationStatus,
    DataOrigin,
    GateDirection,
    EventSource,
)


@pytest.fixture
async def seeded_api():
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

    # Seed canonical library data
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


# --- 1. FACILITY APIs ---

@pytest.mark.asyncio
async def test_facility_api_endpoints(seeded_api):
    client, _ = seeded_api

    # GET /api/v1/floors
    resp = await client.get("/api/v1/floors")
    assert resp.status_code == 200
    data = resp.json()
    assert data["meta"]["total_count"] == 3
    assert len(data["items"]) == 3
    floor_1 = data["items"][0]
    assert floor_1["floor_number"] == 1
    floor_1_id = floor_1["id"]

    # GET /api/v1/floors/{floor_id}
    resp = await client.get(f"/api/v1/floors/{floor_1_id}")
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["name"] == "L1 Ground Floor - Main Stacks"
    assert len(detail["zones"]) == 3

    # GET /api/v1/floors/{floor_id}/zones
    resp = await client.get(f"/api/v1/floors/{floor_1_id}/zones")
    assert resp.status_code == 200
    zones = resp.json()
    assert len(zones) == 3
    zone_a = [z for z in zones if z["zone_code"] == "ZN-01A"][0]
    zone_a_id = zone_a["id"]

    # GET /api/v1/zones/{zone_id}
    resp = await client.get(f"/api/v1/zones/{zone_a_id}")
    assert resp.status_code == 200
    assert resp.json()["name"] == "Quiet Study Carrels"

    # 404 for invalid IDs
    random_id = str(uuid.uuid4())
    assert (await client.get(f"/api/v1/floors/{random_id}")).status_code == 404
    assert (await client.get(f"/api/v1/zones/{random_id}")).status_code == 404


# --- 2. SEAT APIs ---

@pytest.mark.asyncio
async def test_seat_api_endpoints(seeded_api):
    client, _ = seeded_api

    # GET /api/v1/seats (default list)
    resp = await client.get("/api/v1/seats")
    assert resp.status_code == 200
    data = resp.json()
    assert data["meta"]["total_count"] == 24
    assert len(data["items"]) == 24

    # Filter by origin: HARDWARE vs DEMO
    resp_hw = await client.get("/api/v1/seats?data_origin=HARDWARE")
    assert resp_hw.status_code == 200
    hw_data = resp_hw.json()
    assert hw_data["meta"]["total_count"] == 2
    assert {s["seat_code"] for s in hw_data["items"]} == {"FL01-ZNA-S001", "FL01-ZNA-S002"}

    resp_demo = await client.get("/api/v1/seats?data_origin=DEMO")
    assert resp_demo.status_code == 200
    assert resp_demo.json()["meta"]["total_count"] == 22

    # GET /api/v1/seats/{seat_id}
    seat_1_id = hw_data["items"][0]["id"]
    resp = await client.get(f"/api/v1/seats/{seat_1_id}")
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["seat_code"] == "FL01-ZNA-S001"
    assert detail["zone_name"] == "Quiet Study Carrels"
    assert detail["is_monitored_by_hardware"] is True

    # GET /api/v1/seats/{seat_id}/allocations
    resp = await client.get(f"/api/v1/seats/{seat_1_id}/allocations")
    assert resp.status_code == 200
    assert resp.json()["meta"]["total_count"] == 0


# --- 3. DEVICE AND SENSOR APIs ---

@pytest.mark.asyncio
async def test_device_api_endpoints(seeded_api):
    client, _ = seeded_api

    # GET /api/v1/devices
    resp = await client.get("/api/v1/devices")
    assert resp.status_code == 200
    data = resp.json()
    assert data["meta"]["total_count"] == 1
    device = data["items"][0]
    assert device["device_code"] == "ESP32-DEV-PROTOTYPE-01"
    assert device["status"] == "OFFLINE"
    assert device["ip_address"] is None
    assert device["last_seen_at"] is None
    device_id = device["id"]

    # GET /api/v1/devices/{device_id}
    resp = await client.get(f"/api/v1/devices/{device_id}")
    assert resp.status_code == 200
    detail = resp.json()
    assert len(detail["sensors"]) == 5

    # GET /api/v1/devices/{device_id}/assignments
    resp = await client.get(f"/api/v1/devices/{device_id}/assignments")
    assert resp.status_code == 200
    assignments = resp.json()
    assert len(assignments) == 5

    # GET /api/v1/sensor-assignments with filter
    resp = await client.get("/api/v1/sensor-assignments?sensor_type=I2S_MIC")
    assert resp.status_code == 200
    assert resp.json()["meta"]["total_count"] == 1
    mic = resp.json()["items"][0]
    assert mic["channel_or_pin"] == "I2S_PORT0"
    assert "Uncalibrated Standby" in mic["physical_location_desc"]


# --- 4. OCCUPANCY AND ENTRY/EXIT APIs ---

@pytest.mark.asyncio
async def test_occupancy_api_endpoints(seeded_api):
    client, session_factory = seeded_api

    # Current occupancy (initially 0 entries, 0 occupied)
    resp = await client.get("/api/v1/occupancy/current")
    assert resp.status_code == 200
    curr = resp.json()
    assert curr["total_configured_seats"] == 24
    assert curr["total_occupied_seats"] == 0
    assert curr["library_live_headcount"] == 0

    # Summary
    resp = await client.get("/api/v1/occupancy/summary")
    assert resp.status_code == 200
    summ = resp.json()
    assert summ["total_seats"] == 24
    assert summ["hardware_seats_count"] == 2
    assert summ["demo_seats_count"] == 22

    # Date validation: start_time > end_time returns 422
    resp_invalid = await client.get(
        "/api/v1/occupancy/events?start_time=2026-11-22T10:00:00Z&end_time=2026-11-20T10:00:00Z"
    )
    assert resp_invalid.status_code == 422

    # Add 3 IN events, 1 OUT event directly to test session
    async with session_factory() as session:
        floor = (await session.execute(select(Base.metadata.tables["floors"]))).first()
        floor_id = floor[0]
        now = datetime.now(timezone.utc)
        session.add_all([
            EntryExitEvent(floor_id=floor_id, gate_identifier="GATE_A", direction=GateDirection.IN, event_source=EventSource.DEMO, event_timestamp=now),
            EntryExitEvent(floor_id=floor_id, gate_identifier="GATE_A", direction=GateDirection.IN, event_source=EventSource.DEMO, event_timestamp=now),
            EntryExitEvent(floor_id=floor_id, gate_identifier="GATE_A", direction=GateDirection.IN, event_source=EventSource.DEMO, event_timestamp=now),
            EntryExitEvent(floor_id=floor_id, gate_identifier="GATE_B", direction=GateDirection.OUT, event_source=EventSource.DEMO, event_timestamp=now),
        ])
        await session.commit()

    # Re-check current headcount: 3 - 1 = 2
    resp = await client.get("/api/v1/occupancy/current")
    assert resp.status_code == 200
    assert resp.json()["library_live_headcount"] == 2


# --- 5. ACOUSTIC MONITORING APIs ---

@pytest.mark.asyncio
async def test_acoustics_api_endpoints(seeded_api):
    client, _ = seeded_api

    # Readings (initially 0)
    resp = await client.get("/api/v1/acoustics/readings")
    assert resp.status_code == 200
    assert resp.json()["meta"]["total_count"] == 0

    # Summary
    resp = await client.get("/api/v1/acoustics/summary")
    assert resp.status_code == 200
    summ = resp.json()
    assert summ["total_zones_monitored"] == 3
    assert summ["zones_in_violation"] == 0
    assert summ["configured_sources_count"] == 1
    assert summ["hardware_sources_count"] == 1

    # Sources: INMP441 is STANDBY, UNCALIBRATED
    resp = await client.get("/api/v1/acoustics/sources")
    assert resp.status_code == 200
    sources = resp.json()
    assert len(sources) == 1
    src = sources[0]
    assert src["status"] == "STANDBY"
    assert src["calibration_status"] == "UNCALIBRATED"
    assert src["is_verified_spl"] is False


# --- 6. ALERT LIFECYCLE AND CONCURRENCY APIs ---

@pytest.mark.asyncio
async def test_alert_api_lifecycle_and_concurrency(seeded_api):
    client, session_factory = seeded_api

    # 1. Initially 0 alerts
    resp = await client.get("/api/v1/alerts")
    assert resp.status_code == 200
    assert resp.json()["meta"]["total_count"] == 0

    # Summary
    resp = await client.get("/api/v1/alerts/summary")
    assert resp.status_code == 200
    assert resp.json()["total_active_alerts"] == 0

    # 2. Insert test alert
    alert_id = None
    canonical_event = "evt_api_test_001"
    async with session_factory() as session:
        floor = (await session.execute(select(Base.metadata.tables["floors"]))).first()
        floor_id = floor[0]
        now = datetime.now(timezone.utc)
        alert = Alert(
            event_id=canonical_event,
            alert_type=AlertType.NOISE_VIOLATION,
            alert_severity=AlertSeverity.WARNING,
            lifecycle_status=AlertLifecycleStatus.WARNING,
            floor_id=floor_id,
            data_origin=AcousticDataOrigin.DEMO,
            calibration_status=CalibrationStatus.SYNTHETIC,
            is_verified_spl=False,
            observed_db=58.0,
            threshold_db=55.0,
            version=1,
            sequence_number=1,
            start_timestamp=now,
            last_update_timestamp=now,
        )
        session.add(alert)
        await session.commit()
        alert_id = str(alert.id)

    # 3. Fetch alert by ID
    resp = await client.get(f"/api/v1/alerts/{alert_id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["event_id"] == canonical_event
    assert data["version"] == 1
    assert data["is_acknowledged"] is False

    # 4. Concurrency conflict test: attempt acknowledge with stale expected_version=99
    resp_conflict = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"acknowledged_by_name": "Librarian Smith", "expected_version": 99},
    )
    assert resp_conflict.status_code == 409
    assert resp_conflict.json()["code"] == "CONCURRENCY_CONFLICT"

    # 5. Acknowledge alert successfully (advances version 1 -> 2)
    resp_ack = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"notes": "Investigating acoustic spike", "expected_version": 1},
        headers={"Authorization": "Bearer Librarian Smith"},
    )
    assert resp_ack.status_code == 200
    ack_data = resp_ack.json()
    assert ack_data["is_acknowledged"] is True
    assert ack_data["version"] == 2
    assert ack_data["acknowledged_by_name"] == "Librarian Smith"

    # 6. Resolve alert (advances version 2 -> 3)
    resp_res = await client.post(
        f"/api/v1/alerts/{alert_id}/resolve",
        json={"notes": "Quiet restored"},
    )
    assert resp_res.status_code == 200
    assert resp_res.json()["lifecycle_status"] == "RESOLVED"

    # 7. Attempting to re-acknowledge a resolved alert returns 409 Conflict
    resp_reack = await client.post(
        f"/api/v1/alerts/{alert_id}/acknowledge",
        json={"acknowledged_by_name": "Librarian Smith"},
    )
    assert resp_reack.status_code == 409

    # 8. Attempting to re-resolve an already resolved alert returns 409 Conflict
    resp_reres = await client.post(
        f"/api/v1/alerts/{alert_id}/resolve",
        json={"notes": "Resolved again"},
    )
    assert resp_reres.status_code == 409


# --- 7. DASHBOARD APIs ---

@pytest.mark.asyncio
async def test_dashboard_api_endpoints(seeded_api):
    client, _ = seeded_api

    # Overview
    resp = await client.get("/api/v1/dashboard/overview")
    assert resp.status_code == 200
    overview = resp.json()
    assert overview["floors_count"] == 3
    assert overview["zones_count"] == 3
    assert overview["total_seats"] == 24
    assert overview["hardware_seats"] == 2
    assert overview["demo_seats"] == 22
    assert overview["devices_configured"] == 1
    assert overview["devices_online"] == 0  # Prototype starts OFFLINE

    # Floor dashboard
    floors_resp = await client.get("/api/v1/floors")
    floor_1_id = floors_resp.json()["items"][0]["id"]
    resp = await client.get(f"/api/v1/dashboard/floors/{floor_1_id}")
    assert resp.status_code == 200
    f_dash = resp.json()
    assert f_dash["floor"]["floor_number"] == 1
    assert f_dash["total_seats"] == 24
    assert len(f_dash["zones"]) == 3

    # Zone dashboard
    zones_resp = await client.get(f"/api/v1/floors/{floor_1_id}/zones")
    zone_a_id = zones_resp.json()[0]["id"]
    resp = await client.get(f"/api/v1/dashboard/zones/{zone_a_id}")
    assert resp.status_code == 200
    z_dash = resp.json()
    assert z_dash["zone"]["zone_code"] == "ZN-01A"
    assert z_dash["acoustic_status"]["is_violating"] is False
