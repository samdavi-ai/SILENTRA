"""
SILENTRA — Seat & Seat Allocation Repositories
"""
import uuid
from datetime import datetime
from typing import Optional, Sequence
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.seat import Seat, SeatAllocation
from app.schemas.enums import AllocationStatus, SeatStatus
from app.repositories.base import BaseRepository


class SeatRepository(BaseRepository[Seat]):
    """Repository managing monitored seating units and precision spatial placements."""

    def __init__(self, session: AsyncSession):
        super().__init__(Seat, session)

    async def get_by_code(self, floor_id: uuid.UUID, seat_code: str) -> Optional[Seat]:
        result = await self.session.execute(
            select(Seat).where(
                Seat.floor_id == floor_id,
                Seat.seat_code == seat_code,
            )
        )
        return result.scalar_one_or_none()

    async def list_by_zone(self, zone_id: uuid.UUID) -> Sequence[Seat]:
        result = await self.session.execute(
            select(Seat).where(Seat.zone_id == zone_id).order_by(Seat.seat_code)
        )
        return result.scalars().all()

    async def list_by_floor(self, floor_id: uuid.UUID) -> Sequence[Seat]:
        result = await self.session.execute(
            select(Seat).where(Seat.floor_id == floor_id).order_by(Seat.seat_code)
        )
        return result.scalars().all()

    async def get_hardware_monitored_seats(self, floor_id: Optional[uuid.UUID] = None) -> Sequence[Seat]:
        """Fetch seats backed by physical hardware sensors."""
        query = select(Seat).where(Seat.is_monitored_by_hardware == True)
        if floor_id:
            query = query.where(Seat.floor_id == floor_id)
        result = await self.session.execute(query.order_by(Seat.seat_code))
        return result.scalars().all()


class SeatAllocationRepository(BaseRepository[SeatAllocation]):
    """Repository managing patron desk reservations and check-in sessions."""

    def __init__(self, session: AsyncSession):
        super().__init__(SeatAllocation, session)

    async def get_active_allocation(self, seat_id: uuid.UUID) -> Optional[SeatAllocation]:
        result = await self.session.execute(
            select(SeatAllocation).where(
                SeatAllocation.seat_id == seat_id,
                SeatAllocation.status == AllocationStatus.ACTIVE,
            )
        )
        return result.scalar_one_or_none()

    async def list_by_student(self, student_id: uuid.UUID) -> Sequence[SeatAllocation]:
        result = await self.session.execute(
            select(SeatAllocation)
            .where(SeatAllocation.student_id == student_id)
            .order_by(SeatAllocation.start_time.desc())
        )
        return result.scalars().all()
