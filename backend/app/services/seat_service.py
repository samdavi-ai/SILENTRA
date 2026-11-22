"""
SILENTRA — Seat Domain Service
"""
import uuid
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError
from app.models.seat import Seat, SeatAllocation
from app.schemas.enums import DataOrigin, SeatStatus
from app.repositories.seat_repository import SeatRepository, SeatAllocationRepository
from app.repositories.device_repository import SensorAssignmentRepository, DeviceRepository


class SeatService:
    """
    Business service governing monitored seating units and reservations.
    
    Domain Rules:
    - Distinguishes occupancy status from hardware sensor connectivity.
    - Does NOT infer occupied status merely because a sensor is connected or active.
    - Does NOT mutate seat occupancy on ordinary read operations.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.seat_repo = SeatRepository(session)
        self.allocation_repo = SeatAllocationRepository(session)
        self.sensor_repo = SensorAssignmentRepository(session)
        self.device_repo = DeviceRepository(session)

    async def list_seats(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        data_origin: Optional[DataOrigin] = None,
        status: Optional[SeatStatus] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[Seat], int]:
        seats = list(await self.seat_repo.list_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            data_origin=data_origin,
            status=status,
            limit=limit,
            offset=offset,
        ))
        total = await self.seat_repo.count_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            data_origin=data_origin,
            status=status,
        )
        return seats, total

    async def get_seat_by_id(self, seat_id: uuid.UUID) -> Seat:
        seat = await self.seat_repo.get_with_details(seat_id)
        if not seat:
            raise EntityNotFoundError("Seat", seat_id)
        return seat

    async def list_allocations_for_seat(
        self,
        seat_id: uuid.UUID,
        limit: int = 50,
        offset: int = 0,
    ) -> Tuple[List[SeatAllocation], int]:
        seat = await self.seat_repo.get_by_id(seat_id)
        if not seat:
            raise EntityNotFoundError("Seat", seat_id)
        allocations = list(await self.allocation_repo.list_by_seat(seat_id, limit=limit, offset=offset))
        total = await self.allocation_repo.count_by_seat(seat_id)
        return allocations, total
