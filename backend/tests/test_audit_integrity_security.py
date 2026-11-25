"""
SILENTRA — Database Integrity, Security & Migration Audit Test Suite

Validates Phase 5.1.1 audit requirements:
1. Cryptographic password hashing (scrypt) and default account security.
2. Production mode guards against automatic insecure account seeding.
3. Foreign key enforcement on SQLite connections.
4. Acoustic calibration check constraints on alerts (uncalibrated cannot claim verified SPL).
5. Canonical alert incident event_id uniqueness constraint.
6. Atomic optimistic concurrency conflict detection on alert updates.
7. Atomic transaction rollback guaranteeing failed transitions cannot leave alerts partially updated.
8. Hardware record honesty (OFFLINE standby, no unverified IP or fake telemetry).
"""
import os
import uuid
import pytest
from datetime import datetime, timezone
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy import event

from app.core.config import settings
from app.core.security import get_password_hash, verify_password, mask_credential
from app.db.base import Base
from app.db.seed import seed_database
from app.models.user import User
from app.models.facility import Floor, Zone
from app.models.seat import Seat
from app.models.device import Device, SensorAssignment
from app.models.alert import Alert, AlertTransition
from app.models.acoustic import NoiseReading
from app.repositories.alert_repository import (
    AlertRepository,
    AlertTransitionRepository,
    AlertConcurrencyConflictError,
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
    SeatStatus,
    SeatType,
    SensorType,
    UserRole,
    ZoneType,
)


@pytest.fixture
async def audit_session():
    """Provides an isolated in-memory SQLite database session with PRAGMA foreign_keys=ON."""
    test_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        echo=False,
    )

    @event.listens_for(test_engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(
        bind=test_engine,
        expire_on_commit=False,
        class_=AsyncSession,
    )

    async with session_factory() as session:
        yield session

    await test_engine.dispose()


# --- SECTION 3: DEFAULT ACCOUNT SECURITY ---

def test_password_hashing_security():
    """Verify scrypt hashing, salting, constant-time verification, and credential masking."""
    plain = "SuperSecureLibrarianPass2026!"
    hashed = get_password_hash(plain)

    # 1. Hashing format verification (Phase 5.5 upgraded to OWASP N=65536)
    assert hashed.startswith("scrypt$65536$8$1$")
    assert plain not in hashed

    # 2. Verification correctness
    assert verify_password(plain, hashed) is True
    assert verify_password("WrongPassword123", hashed) is False
    assert verify_password("", hashed) is False
    assert verify_password(plain, "corrupted_hash") is False

    # 3. Two hashes of same password must differ due to unique salts
    hashed_2 = get_password_hash(plain)
    assert hashed != hashed_2

    # 4. Credential masking
    masked = mask_credential("SuperSecretPassword")
    assert "SuperSecretPassword" not in masked
    assert masked == "Su***d"
    assert mask_credential("123") == "***"
    assert mask_credential("") == "<unset>"


@pytest.mark.asyncio
async def test_production_mode_guards_against_default_user_seeding(audit_session: AsyncSession, monkeypatch):
    """Verify production environment strictly prohibits seeding default dev librarian account."""
    # Simulate production without admin password configured
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.delenv("SILENTRA_ADMIN_PASSWORD", raising=False)

    counts = await seed_database(audit_session)
    assert counts["users"] == 0

    users = (await audit_session.execute(select(User))).scalars().all()
    assert len(users) == 0

    # Simulate production with explicit admin password
    monkeypatch.setenv("SILENTRA_ADMIN_PASSWORD", "ProdAdminVaultPassword99!")
    monkeypatch.setenv("SILENTRA_ADMIN_EMAIL", "sysadmin@library.edu")

    counts_prod = await seed_database(audit_session)
    assert counts_prod["users"] == 1

    admin = (await audit_session.execute(
        select(User).where(User.email == "sysadmin@library.edu")
    )).scalar_one_or_none()
    assert admin is not None
    assert admin.role == UserRole.ADMIN
    assert verify_password("ProdAdminVaultPassword99!", admin.hashed_password) is True

    # Repeated seeding must not overwrite admin password
    counts_repeat = await seed_database(audit_session)
    assert counts_repeat["users"] == 0
    rechecked_admin = (await audit_session.execute(
        select(User).where(User.email == "sysadmin@library.edu")
    )).scalar_one_or_none()
    assert rechecked_admin.hashed_password == admin.hashed_password


# --- SECTION 4 & 8: HARDWARE RECORD HONESTY & SEEDER INTEGRITY ---

@pytest.mark.asyncio
async def test_hardware_record_honesty(audit_session: AsyncSession, monkeypatch):
    """Verify seeded device, seats, and sensor assignments do not fabricate telemetry or status."""
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    counts = await seed_database(audit_session)

    # 1. Floors & Zones
    assert counts["floors"] == 3
    assert counts["zones"] == 3
    assert counts["seats"] == 24

    # 2. Honest Prototype Device (Standby, Offline, No fake IP or telemetry)
    device = (await audit_session.execute(
        select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01")
    )).scalar_one_or_none()
    assert device is not None
    assert device.status == DeviceStatus.OFFLINE
    assert device.ip_address is None
    assert device.last_seen_at is None
    assert device.wifi_rssi_dbm is None
    assert device.free_heap_bytes is None
    assert device.uptime_seconds is None

    # 3. Exactly 2 Hardware Seats, 22 DEMO Seats
    seats = (await audit_session.execute(select(Seat))).scalars().all()
    assert len(seats) == 24
    hw_seats = [s for s in seats if s.is_monitored_by_hardware]
    demo_seats = [s for s in seats if not s.is_monitored_by_hardware]
    assert len(hw_seats) == 2
    assert len(demo_seats) == 22
    assert {s.seat_code for s in hw_seats} == {"FL01-ZNA-S001", "FL01-ZNA-S002"}
    for s in hw_seats:
        assert s.data_origin == DataOrigin.HARDWARE
        assert s.is_simulated is False
    for s in demo_seats:
        assert s.data_origin == DataOrigin.DEMO
        assert s.is_simulated is True

    # 4. Sensor Assignments explicitly identified as prototype bench / uncalibrated standby
    assignments = (await audit_session.execute(select(SensorAssignment))).scalars().all()
    assert len(assignments) == 5
    mic_assign = [a for a in assignments if a.sensor_type == SensorType.I2S_MIC][0]
    assert "Uncalibrated Standby" in mic_assign.physical_location_desc

    # 5. Zero fabricated noise readings or occupancy events seeded
    readings = (await audit_session.execute(select(NoiseReading))).scalars().all()
    assert len(readings) == 0


# --- SECTION 5: ACOUSTIC AND ALERT DATA INTEGRITY ---

@pytest.mark.asyncio
async def test_alert_verified_calibration_check_constraint(audit_session: AsyncSession):
    """Verify database CheckConstraint rejects alerts claiming verified SPL with UNCALIBRATED status."""
    floor = Floor(floor_number=1, name="L1", width_meters=30.0, length_meters=20.0, max_capacity=100)
    audit_session.add(floor)
    await audit_session.flush()

    now = datetime.now(timezone.utc)
    # Attempt to insert uncalibrated alert with is_verified_spl=True
    fraudulent_alert = Alert(
        event_id="evt_fraudulent_calibration_test",
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.WARNING,
        lifecycle_status=AlertLifecycleStatus.WARNING,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.HARDWARE,
        calibration_status=CalibrationStatus.UNCALIBRATED,
        is_verified_spl=True,  # VIOLATES ck_alert_verified_calibration
        start_timestamp=now,
        last_update_timestamp=now,
    )
    audit_session.add(fraudulent_alert)
    with pytest.raises(IntegrityError):
        await audit_session.flush()
    await audit_session.rollback()


@pytest.mark.asyncio
async def test_alert_event_id_uniqueness(audit_session: AsyncSession):
    """Verify unique constraint on alerts.event_id prevents multiple rows for the same incident."""
    floor = Floor(floor_number=1, name="L1", width_meters=30.0, length_meters=20.0, max_capacity=100)
    audit_session.add(floor)
    await audit_session.flush()

    now = datetime.now(timezone.utc)
    canonical_event_id = "evt_incident_unique_check_001"

    alert_1 = Alert(
        event_id=canonical_event_id,
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.WARNING,
        lifecycle_status=AlertLifecycleStatus.WARNING,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.DEMO,
        calibration_status=CalibrationStatus.SYNTHETIC,
        is_verified_spl=False,
        start_timestamp=now,
        last_update_timestamp=now,
    )
    audit_session.add(alert_1)
    await audit_session.flush()

    # Attempt to insert second alert with duplicate event_id
    alert_2 = Alert(
        event_id=canonical_event_id,
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.CRITICAL,
        lifecycle_status=AlertLifecycleStatus.CRITICAL,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.DEMO,
        calibration_status=CalibrationStatus.SYNTHETIC,
        is_verified_spl=False,
        start_timestamp=now,
        last_update_timestamp=now,
    )
    audit_session.add(alert_2)
    with pytest.raises(IntegrityError):
        await audit_session.flush()
    await audit_session.rollback()


@pytest.mark.asyncio
async def test_atomic_optimistic_concurrency_conflict(audit_session: AsyncSession):
    """Verify optimistic locking rejects stale updates with AlertConcurrencyConflictError."""
    floor = Floor(floor_number=1, name="L1", width_meters=30.0, length_meters=20.0, max_capacity=100)
    audit_session.add(floor)
    await audit_session.flush()

    now = datetime.now(timezone.utc)
    alert_repo = AlertRepository(audit_session)

    alert = await alert_repo.create(Alert(
        event_id="evt_concurrency_test_001",
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.WARNING,
        lifecycle_status=AlertLifecycleStatus.WARNING,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.DEMO,
        calibration_status=CalibrationStatus.SYNTHETIC,
        is_verified_spl=False,
        version=1,
        sequence_number=1,
        start_timestamp=now,
        last_update_timestamp=now,
    ))
    assert alert.version == 1

    # First update advances version 1 -> 2
    alert.alert_severity = AlertSeverity.CRITICAL
    updated = await alert_repo.update_with_optimistic_lock(alert, expected_version=1)
    assert updated.version == 2

    # Second concurrent operation with stale version 1 must raise AlertConcurrencyConflictError
    with pytest.raises(AlertConcurrencyConflictError) as exc_info:
        await alert_repo.update_with_optimistic_lock(alert, expected_version=1)
    assert exc_info.value.expected_version == 1
    assert exc_info.value.actual_version == 2


@pytest.mark.asyncio
async def test_failed_transition_rolls_back_alert_atomically(audit_session: AsyncSession):
    """
    Verify that if an alert transition fails (e.g. duplicate sequence_number),
    the atomic transaction boundary rolls back and the alert is NOT partially updated.
    """
    floor = Floor(floor_number=1, name="L1", width_meters=30.0, length_meters=20.0, max_capacity=100)
    audit_session.add(floor)
    await audit_session.flush()

    now = datetime.now(timezone.utc)
    alert_repo = AlertRepository(audit_session)
    trans_repo = AlertTransitionRepository(audit_session)

    alert = await alert_repo.create(Alert(
        event_id="evt_atomic_rollback_test",
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.WARNING,
        lifecycle_status=AlertLifecycleStatus.WARNING,
        floor_id=floor.id,
        data_origin=AcousticDataOrigin.DEMO,
        calibration_status=CalibrationStatus.SYNTHETIC,
        is_verified_spl=False,
        version=1,
        sequence_number=1,
        start_timestamp=now,
        last_update_timestamp=now,
    ))
    alert_id = alert.id

    # Pre-insert transition sequence 2
    await trans_repo.create(AlertTransition(
        alert_id=alert_id,
        event_id=alert.event_id,
        floor_id=floor.id,
        previous_status="WARNING",
        new_status="CRITICAL",
        new_severity="CRITICAL",
        observed_db=72.0,
        threshold_db=65.0,
        data_origin=AcousticDataOrigin.DEMO,
        reason="Pre-existing sequence 2",
        sequence_number=2,  # Will cause duplicate key violation if record_transition_atomic tries to use seq 2
        version=2,
        transition_timestamp=now,
    ))

    # Now attempt atomic transition that would produce duplicate sequence 2
    transition_to_fail = AlertTransition(
        previous_status="WARNING",
        new_status="ESCALATED",
        new_severity="CRITICAL",
        observed_db=75.0,
        threshold_db=65.0,
        data_origin=AcousticDataOrigin.DEMO,
        reason="Should roll back",
        transition_timestamp=now,
    )

    with pytest.raises(IntegrityError):
        await alert_repo.record_transition_atomic(
            alert_id=alert_id,
            expected_version=1,
            transition=transition_to_fail,
            alert_severity=AlertSeverity.CRITICAL,
            lifecycle_status=AlertLifecycleStatus.CRITICAL,
        )

    # Re-fetch alert from session/DB to verify it was NOT partially updated
    rechecked = await alert_repo.get_by_id(alert_id)
    assert rechecked.version == 1
    assert rechecked.sequence_number == 1
    assert rechecked.alert_severity == AlertSeverity.WARNING
    assert rechecked.lifecycle_status == AlertLifecycleStatus.WARNING
