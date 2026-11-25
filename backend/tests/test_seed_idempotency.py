"""
SILENTRA — Seed Idempotency & Initial Facility Configuration Tests

Verifies:
1. Initial run creates canonical facility: 3 floors, 3 zones, 1 device, 24 seats, 5 sensor assignments, 1 user
2. Strict hardware vs demo seat partitioning (Seats S001 & S002 are HARDWARE, S003-S024 are DEMO)
3. Seed idempotency: repeating seed_database creates 0 duplicate rows and leaves counts unchanged
"""
import pytest
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.db.base import Base
from app.db.seed import seed_database
from app.models import Floor, Zone, Seat, Device, SensorAssignment, User
from app.schemas.enums import DataOrigin


@pytest.fixture
async def seed_session():
    """Provides an isolated database session with full schema initialized."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    async with session_maker() as session:
        yield session

    await engine.dispose()


@pytest.mark.asyncio
async def test_seed_database_idempotency_and_seat_partitioning(seed_session: AsyncSession):
    """
    Test 1: Initial seed execution generates exact canonical entities.
    Test 2: Second seed execution is completely idempotent (0 created).
    Test 3: Hardware vs DEMO seat tagging strictly adheres to specification.
    """
    # First seed run (Phase 5.5 seeds deterministic accounts across 4 RBAC roles)
    counts_run1 = await seed_database(seed_session)
    assert counts_run1["users"] == 4
    assert counts_run1["floors"] == 3
    assert counts_run1["zones"] == 3
    assert counts_run1["devices"] == 1
    assert counts_run1["seats"] == 24
    assert counts_run1["sensor_assignments"] == 5

    # Verify seat count & hardware separation
    total_seats = (await seed_session.execute(select(func.count(Seat.id)))).scalar_one()
    assert total_seats == 24

    hw_seats = (await seed_session.execute(
        select(Seat).where(Seat.is_monitored_by_hardware == True)
    )).scalars().all()
    assert len(hw_seats) == 2
    hw_codes = {s.seat_code for s in hw_seats}
    assert hw_codes == {"FL01-ZNA-S001", "FL01-ZNA-S002"}
    for s in hw_seats:
        assert s.data_origin == DataOrigin.HARDWARE
        assert s.is_simulated is False

    demo_seats = (await seed_session.execute(
        select(Seat).where(Seat.is_monitored_by_hardware == False)
    )).scalars().all()
    assert len(demo_seats) == 22
    for s in demo_seats:
        assert s.data_origin == DataOrigin.DEMO
        assert s.is_simulated is True

    # Second seed run (must be completely idempotent)
    counts_run2 = await seed_database(seed_session)
    assert counts_run2["users"] == 0
    assert counts_run2["floors"] == 0
    assert counts_run2["zones"] == 0
    assert counts_run2["devices"] == 0
    assert counts_run2["seats"] == 0
    assert counts_run2["sensor_assignments"] == 0

    # Total counts must remain unchanged
    assert (await seed_session.execute(select(func.count(Seat.id)))).scalar_one() == 24
    assert (await seed_session.execute(select(func.count(Floor.id)))).scalar_one() == 3
    assert (await seed_session.execute(select(func.count(Zone.id)))).scalar_one() == 3
