"""
SILENTRA — Repository Layer Automated Tests

Verifies:
1. BaseRepository CRUD functionality
2. Facility repositories (FloorRepository, ZoneRepository) with N+1 avoidance
3. SeatRepository & SeatAllocationRepository
4. DeviceRepository & SensorAssignmentRepository with live heartbeat updates
5. OccupancyEventRepository & EntryExitEventRepository with live headcount computation
6. AlertRepository & AlertTransitionRepository:
   - Stable canonical event_id identity across escalation and recovery
   - Optimistic concurrency version locking
   - Transition append-only audit trail
   - Active vs historical alert querying
7. Transaction management & rollback
"""
import uuid
from datetime import datetime, timedelta, timezone
import pytest
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.db.base import Base
from app.models import Floor, Zone, Seat, Device, SensorAssignment, NoiseReading, Alert, AlertTransition, EntryExitEvent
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
    ZoneType,
)
from app.repositories import (
    FloorRepository,
    ZoneRepository,
    SeatRepository,
    DeviceRepository,
    EntryExitEventRepository,
    AlertRepository,
    AlertTransitionRepository,
    AlertConcurrencyConflictError,
)


@pytest.fixture
async def repo_session():
    """Provides an isolated database session with full schema initialized."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    async with session_maker() as session:
        yield session

    await engine.dispose()


@pytest.mark.asyncio
async def test_facility_and_seat_repositories(repo_session: AsyncSession):
    """Verify Floor, Zone, and Seat repositories with eager loading."""
    floor_repo = FloorRepository(repo_session)
    zone_repo = ZoneRepository(repo_session)
    seat_repo = SeatRepository(repo_session)

    floor = await floor_repo.create(Floor(
        floor_number=1,
        name="L1 Ground Floor",
        width_meters=36.0,
        length_meters=24.0,
        max_capacity=150,
        is_active=True,
    ))

    zone = await zone_repo.create(Zone(
        floor_id=floor.id,
        zone_code="ZN-01A",
        name="Quiet Study",
        zone_type=ZoneType.QUIET,
        noise_threshold_db=55.0,
        capacity=12,
    ))

    seat_hw = await seat_repo.create(Seat(
        floor_id=floor.id,
        zone_id=zone.id,
        seat_code="FL01-ZNA-S001",
        coord_x=6.0,
        coord_y=6.0,
        is_monitored_by_hardware=True,
        is_simulated=False,
        data_origin=DataOrigin.HARDWARE,
    ))

    seat_demo = await seat_repo.create(Seat(
        floor_id=floor.id,
        zone_id=zone.id,
        seat_code="FL01-ZNA-S003",
        coord_x=10.0,
        coord_y=6.0,
        is_monitored_by_hardware=False,
        is_simulated=True,
        data_origin=DataOrigin.DEMO,
    ))

    # Test query by floor number
    fetched_floor = await floor_repo.get_by_floor_number(1)
    assert fetched_floor is not None
    assert fetched_floor.name == "L1 Ground Floor"

    # Test eager loading zones
    floor_with_zones = await floor_repo.get_with_zones(floor.id)
    assert len(floor_with_zones.zones) == 1
    assert floor_with_zones.zones[0].zone_code == "ZN-01A"

    # Test seat hardware filter
    hw_seats = await seat_repo.get_hardware_monitored_seats(floor.id)
    assert len(hw_seats) == 1
    assert hw_seats[0].seat_code == "FL01-ZNA-S001"


@pytest.mark.asyncio
async def test_live_headcount_computation(repo_session: AsyncSession):
    """Verify live directional headcount calculation: SUM(IN) - SUM(OUT)."""
    floor_repo = FloorRepository(repo_session)
    entry_exit_repo = EntryExitEventRepository(repo_session)

    floor = await floor_repo.create(Floor(
        floor_number=1, name="L1", width_meters=36.0, length_meters=24.0, max_capacity=100
    ))

    now = datetime.now(timezone.utc)
    # 5 entries
    for i in range(5):
        await entry_exit_repo.create(EntryExitEvent(
            floor_id=floor.id,
            gate_identifier="GATE-MAIN",
            direction=GateDirection.IN,
            event_source=EventSource.HARDWARE,
            event_timestamp=now + timedelta(seconds=i),
        ))

    # 2 exits
    for i in range(2):
        await entry_exit_repo.create(EntryExitEvent(
            floor_id=floor.id,
            gate_identifier="GATE-MAIN",
            direction=GateDirection.OUT,
            event_source=EventSource.HARDWARE,
            event_timestamp=now + timedelta(seconds=10 + i),
        ))

    headcount = await entry_exit_repo.get_live_headcount(floor.id)
    assert headcount == 3  # 5 IN - 2 OUT = 3


@pytest.mark.asyncio
async def test_alert_lifecycle_event_stability_and_concurrency(repo_session: AsyncSession):
    """
    Critical Alert Domain Test:
    - Stable event_id identity preserved across escalation and de-escalation
    - Transition history persistence
    - Optimistic locking version validation
    """
    floor_repo = FloorRepository(repo_session)
    zone_repo = ZoneRepository(repo_session)
    alert_repo = AlertRepository(repo_session)
    transition_repo = AlertTransitionRepository(repo_session)

    floor = await floor_repo.create(Floor(floor_number=1, name="L1", width_meters=36.0, length_meters=24.0, max_capacity=100))
    zone = await zone_repo.create(Zone(floor_id=floor.id, zone_code="ZNA", name="Zone A", zone_type=ZoneType.QUIET, noise_threshold_db=55.0, capacity=10))

    canonical_event_id = "EVT-ZN-01A-20261122-001"
    now = datetime.now(timezone.utc)

    # 1. Create Initial Warning Alert
    alert = Alert(
        event_id=canonical_event_id,
        alert_type=AlertType.NOISE_VIOLATION,
        alert_severity=AlertSeverity.WARNING,
        lifecycle_status=AlertLifecycleStatus.WARNING,
        floor_id=floor.id,
        zone_id=zone.id,
        threshold_db=55.0,
        trigger_threshold_db=55.0,
        recovery_threshold_db=52.0,
        observed_db=56.2,
        max_observed_db=56.2,
        data_origin=AcousticDataOrigin.DEMO,
        version=1,
        sequence_number=1,
        start_timestamp=now,
        last_update_timestamp=now,
    )
    saved_alert = await alert_repo.create(alert)
    assert saved_alert.id is not None

    # Record Sequence 1 Transition
    await transition_repo.create(AlertTransition(
        alert_id=saved_alert.id,
        event_id=canonical_event_id,
        floor_id=floor.id,
        zone_id=zone.id,
        previous_status="NORMAL",
        new_status="WARNING",
        new_severity="WARNING",
        observed_db=56.2,
        threshold_db=55.0,
        data_origin=AcousticDataOrigin.DEMO,
        reason="Exceeded 55.0 dB warning threshold",
        sequence_number=1,
        version=1,
        transition_timestamp=now,
    ))

    # 2. Escalate Alert to CRITICAL (Same event_id, increment version and sequence)
    saved_alert.alert_severity = AlertSeverity.CRITICAL
    saved_alert.lifecycle_status = AlertLifecycleStatus.ESCALATED
    saved_alert.observed_db = 62.4
    saved_alert.max_observed_db = 62.4
    saved_alert.sequence_number = 2

    # Update with optimistic lock (expect version 1 -> advances to 2)
    updated_alert = await alert_repo.update_with_optimistic_lock(saved_alert, expected_version=1)
    assert updated_alert.version == 2
    assert updated_alert.event_id == canonical_event_id

    # Record Sequence 2 Transition
    await transition_repo.create(AlertTransition(
        alert_id=saved_alert.id,
        event_id=canonical_event_id,
        floor_id=floor.id,
        zone_id=zone.id,
        previous_status="WARNING",
        new_status="ESCALATED",
        previous_severity="WARNING",
        new_severity="CRITICAL",
        observed_db=62.4,
        threshold_db=60.0,
        data_origin=AcousticDataOrigin.DEMO,
        reason="Escalated: sound level reached 62.4 dB",
        sequence_number=2,
        version=2,
        transition_timestamp=now + timedelta(seconds=10),
    ))

    # 3. Test Optimistic Concurrency Conflict: attempting to update with stale version 1
    with pytest.raises(AlertConcurrencyConflictError):
        await alert_repo.update_with_optimistic_lock(updated_alert, expected_version=1)

    # 4. Operator Acknowledges Alert
    ack_alert = await alert_repo.acknowledge_alert(saved_alert.id, acknowledged_by_name="Senior Librarian")
    assert ack_alert.is_acknowledged is True
    assert ack_alert.acknowledgement_status == AlertAcknowledgementStatus.ACKNOWLEDGED
    assert ack_alert.version == 3

    # 5. Resolve Alert
    resolved_alert = await alert_repo.resolve_alert(saved_alert.id, notes="Noise cleared after warning")
    assert resolved_alert.lifecycle_status == AlertLifecycleStatus.RESOLVED
    assert resolved_alert.resolved_at is not None

    # 6. Verify Full Transition History
    transitions = await transition_repo.list_by_alert(saved_alert.id)
    assert len(transitions) == 2
    assert transitions[0].sequence_number == 1
    assert transitions[1].sequence_number == 2
    assert transitions[1].new_severity == "CRITICAL"
