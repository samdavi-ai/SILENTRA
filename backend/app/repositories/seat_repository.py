"""
SILENTRA — Seat & Seat Allocation Repositories
"""
import uuid
from datetime import datetime
from typing import Optional, Sequence
from sqlalchemy import select, and_, func
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.seat import Seat, SeatAllocation
from app.schemas.enums import AllocationStatus, SeatStatus, DataOrigin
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

    async def get_with_details(self, seat_id: uuid.UUID) -> Optional[Seat]:
        """Fetch seat with eagerly loaded zone."""
        result = await self.session.execute(
            select(Seat)
            .options(selectinload(Seat.zone))
            .where(Seat.id == seat_id)
        )
        return result.scalar_one_or_none()

    async def list_filtered(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        data_origin: Optional[DataOrigin] = None,
        status: Optional[SeatStatus] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Sequence[Seat]:
        """List seats matching filter parameters with pagination."""
        query = select(Seat).options(selectinload(Seat.zone))
        if floor_id:
            query = query.where(Seat.floor_id == floor_id)
        if zone_id:
            query = query.where(Seat.zone_id == zone_id)
        if data_origin:
            query = query.where(Seat.data_origin == data_origin)
        if status:
            query = query.where(Seat.status == status)

        result = await self.session.execute(query.order_by(Seat.seat_code).limit(limit).offset(offset))
        return result.scalars().all()

    async def count_filtered(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        data_origin: Optional[DataOrigin] = None,
        status: Optional[SeatStatus] = None,
    ) -> int:
        """Count seats matching filter parameters."""
        query = select(func.count(Seat.id))
        if floor_id:
            query = query.where(Seat.floor_id == floor_id)
        if zone_id:
            query = query.where(Seat.zone_id == zone_id)
        if data_origin:
            query = query.where(Seat.data_origin == data_origin)
        if status:
            query = query.where(Seat.status == status)

        result = await self.session.execute(query)
        return result.scalar() or 0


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

    async def list_by_seat(self, seat_id: uuid.UUID, limit: int = 50, offset: int = 0) -> Sequence[SeatAllocation]:
        result = await self.session.execute(
            select(SeatAllocation)
            .where(SeatAllocation.seat_id == seat_id)
            .order_by(SeatAllocation.start_time.desc())
            .limit(limit)
            .offset(offset)
        )
        return result.scalars().all()

    async def count_by_seat(self, seat_id: uuid.UUID) -> int:
        result = await self.session.execute(
            select(func.count(SeatAllocation.id))
            .where(SeatAllocation.seat_id == seat_id)
        )
        return result.scalar() or 0
