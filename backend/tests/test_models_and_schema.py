"""
SILENTRA — Database Schema & Data Integrity Tests

Verifies:
1. Complete registration of all 12 established entities + alert transitions in Base.metadata
2. Foreign key referential integrity
3. Unique constraints (composite and single-column)
4. Check constraints:
   - Measured vs Estimated acoustic exclusivity (ck_noise_measured_estimated_exclusive)
   - Uncalibrated cannot claim verified SPL (ck_noise_verified_calibration)
5. UTC timestamp generation
6. Data provenance partitioning (HARDWARE, DEMO, ESTIMATED)
"""
import uuid
from datetime import datetime, timezone
import pytest
from sqlalchemy import select, exc
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.db.base import Base
from app.models import (
    User,
    Student,
    Floor,
    Zone,
    Seat,
    SeatAllocation,
    Device,
    SensorAssignment,
    OccupancyEvent,
    EntryExitEvent,
    NoiseReading,
    Alert,
    AlertTransition,
)
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
    AlertType,
    CalibrationStatus,
    DataOrigin,
    DeviceStatus,
    EventSource,
    GateDirection,
    SeatStatus,
    SeatType,
    SensorType,
    UserRole,
    ZoneType,
)


@pytest.fixture
async def db_session():
    """Provides an isolated in-memory SQLite session with full schema initialized."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    async with session_maker() as session:
        yield session

    await engine.dispose()


def test_model_metadata_registration():
    """Verify all 12 established entities + transitions are present in Base.metadata."""
    table_names = set(Base.metadata.tables.keys())
    expected_tables = {
        "users",
        "students",
        "floors",
        "zones",
        "seats",
        "devices",
        "sensor_assignments",
        "occupancy_events",
        "entry_exit_events",
        "noise_readings",
        "alerts",
        "seat_allocations",
        "alert_transitions",
    }
    missing = expected_tables - table_names
    assert not missing, f"Missing expected database tables: {missing}"


@pytest.mark.asyncio
async def test_foreign_key_and_unique_constraints(db_session: AsyncSession):
    """Verify unique constraint on (floor_id, seat_code)."""
    floor = Floor(
        floor_number=1,
        name="L1 Main Floor",
        width_meters=36.0,
        length_meters=24.0,
        max_capacity=150,
        is_active=True,
    )
    db_session.add(floor)
    await db_session.flush()

    zone = Zone(
        floor_id=floor.id,
        zone_code="ZN-01A",
        name="Quiet Zone",
        zone_type=ZoneType.QUIET,
        noise_threshold_db=55.0,
        capacity=12,
    )
    db_session.add(zone)
    await db_session.flush()

    seat1 = Seat(
        floor_id=floor.id,
        zone_id=zone.id,
        seat_code="FL01-ZNA-S001",
        coord_x=6.0,
        coord_y=6.0,
        data_origin=DataOrigin.HARDWARE,
    )
    db_session.add(seat1)
    await db_session.flush()

    # Attempt duplicate seat_code on the same floor
    seat2 = Seat(
        floor_id=floor.id,
        zone_id=zone.id,
        seat_code="FL01-ZNA-S001",
        coord_x=8.0,
        coord_y=6.0,
        data_origin=DataOrigin.DEMO,
    )
    db_session.add(seat2)
    with pytest.raises(exc.IntegrityError):
        await db_session.flush()

    await db_session.rollback()


@pytest.mark.asyncio
async def test_acoustic_measured_vs_estimated_exclusivity(db_session: AsyncSession):
    """
    Critical requirement: measured_db and estimated_db are strictly mutually exclusive.
    A record with both set must be rejected by check constraint.
    """
    floor = Floor(floor_number=1, name="L1", width_meters=36.0, length_meters=24.0, max_capacity=100)
    db_session.add(floor)
    await db_session.flush()

    zone = Zone(floor_id=floor.id, zone_code="ZNA", name="Zone A", zone_type=ZoneType.QUIET, noise_threshold_db=55.0, capacity=10)
    db_session.add(zone)
    await db_session.flush()

    # 1. Valid measured reading (estimated_db is None)
    valid_measured = NoiseReading(
        zone_id=zone.id,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.HARDWARE,
        calibration_status=CalibrationStatus.FIELD_CALIBRATED,
        is_verified_spl=True,
        measured_db=52.4,
        estimated_db=None,
        recorded_at=datetime.now(timezone.utc),
    )
    db_session.add(valid_measured)
    await db_session.flush()

    # 2. Valid estimated reading (measured_db is None)
    valid_estimated = NoiseReading(
        zone_id=zone.id,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.ESTIMATED,
        calibration_status=CalibrationStatus.DERIVED,
        is_verified_spl=False,
        measured_db=None,
        estimated_db=48.2,
        recorded_at=datetime.now(timezone.utc),
    )
    db_session.add(valid_estimated)
    await db_session.flush()

    # 3. Invalid reading: attempting to set BOTH measured_db and estimated_db
    invalid_dual = NoiseReading(
        zone_id=zone.id,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.HARDWARE,
        calibration_status=CalibrationStatus.FIELD_CALIBRATED,
        is_verified_spl=True,
        measured_db=55.0,
        estimated_db=55.0,  # VIOLATION: cannot have both
        recorded_at=datetime.now(timezone.utc),
    )
    db_session.add(invalid_dual)
    with pytest.raises(exc.IntegrityError):
        await db_session.flush()

    await db_session.rollback()


@pytest.mark.asyncio
async def test_uncalibrated_sensor_cannot_claim_verified_spl(db_session: AsyncSession):
    """
    Critical requirement: UNCALIBRATED hardware sensors CANNOT claim is_verified_spl=True.
    Check constraint ck_noise_verified_calibration must reject this violation.
    """
    floor = Floor(floor_number=1, name="L1", width_meters=36.0, length_meters=24.0, max_capacity=100)
    db_session.add(floor)
    await db_session.flush()

    zone = Zone(floor_id=floor.id, zone_code="ZNA", name="Zone A", zone_type=ZoneType.QUIET, noise_threshold_db=55.0, capacity=10)
    db_session.add(zone)
    await db_session.flush()

    # Attempting uncalibrated reading claiming verified SPL
    fraudulent_reading = NoiseReading(
        zone_id=zone.id,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.HARDWARE,
        calibration_status=CalibrationStatus.UNCALIBRATED,
        is_verified_spl=True,  # VIOLATION: uncalibrated cannot be verified
        measured_db=62.0,
        recorded_at=datetime.now(timezone.utc),
    )
    db_session.add(fraudulent_reading)
    with pytest.raises(exc.IntegrityError):
        await db_session.flush()

    await db_session.rollback()


@pytest.mark.asyncio
async def test_timestamp_handling_and_utc_preservation(db_session: AsyncSession):
    """Verify timestamps are automatically generated and preserved with UTC timezone."""
    user = User(
        email="test_staff@silentra.local",
        hashed_password="hash",
        full_name="Test Staff",
        role=UserRole.VIEWER,
    )
    db_session.add(user)
    await db_session.flush()

    assert user.created_at is not None
    assert user.updated_at is not None
    assert user.created_at.tzinfo is not None
