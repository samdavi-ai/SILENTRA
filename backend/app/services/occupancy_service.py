"""
SILENTRA — Occupancy Domain Service
"""
import uuid
from datetime import datetime
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import DomainValidationError
from app.models.event import OccupancyEvent, EntryExitEvent
from app.models.seat import Seat
from app.schemas.enums import GateDirection, SeatStatus, DataOrigin
from app.schemas.occupancy import (
    FloorOccupancyBreakdown,
    OccupancyCurrentResponse,
    OccupancySummaryResponse,
)
from app.repositories.event_repository import OccupancyEventRepository, EntryExitEventRepository
from app.repositories.facility_repository import FloorRepository
from app.repositories.seat_repository import SeatRepository


class OccupancyService:
    """
    Business service governing physical and synthetic library occupancy metrics.
    
    Invariants:
    - Directional headcount: Net occupants calculated by SUM(IN) - SUM(OUT) >= 0.
    - Occupancy events are strictly append-only and never modified.
    - Handles empty event datasets honestly without fabricating synthetic occupancy.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.occupancy_repo = OccupancyEventRepository(session)
        self.entry_exit_repo = EntryExitEventRepository(session)
        self.floor_repo = FloorRepository(session)
        self.seat_repo = SeatRepository(session)

    async def list_occupancy_events(
        self,
        seat_id: Optional[uuid.UUID] = None,
        floor_id: Optional[uuid.UUID] = None,
        start_time: Optional[datetime] = None,
        end_time: Optional[datetime] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[OccupancyEvent], int]:
        if start_time and end_time and start_time > end_time:
            raise DomainValidationError("start_time cannot be greater than end_time.")

        events = list(await self.occupancy_repo.list_filtered(
            seat_id=seat_id,
            floor_id=floor_id,
            start_time=start_time,
            end_time=end_time,
            limit=limit,
            offset=offset,
        ))
        total = await self.occupancy_repo.count_filtered(
            seat_id=seat_id,
            floor_id=floor_id,
            start_time=start_time,
            end_time=end_time,
        )
        return events, total

    async def list_entry_exit_events(
        self,
        floor_id: Optional[uuid.UUID] = None,
        direction: Optional[GateDirection] = None,
        start_time: Optional[datetime] = None,
        end_time: Optional[datetime] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[EntryExitEvent], int]:
        if start_time and end_time and start_time > end_time:
            raise DomainValidationError("start_time cannot be greater than end_time.")

        events = list(await self.entry_exit_repo.list_filtered(
            floor_id=floor_id,
            direction=direction,
            start_time=start_time,
            end_time=end_time,
            limit=limit,
            offset=offset,
        ))
        total = await self.entry_exit_repo.count_filtered(
            floor_id=floor_id,
            direction=direction,
            start_time=start_time,
            end_time=end_time,
        )
        return events, total

    async def get_current_occupancy(self) -> OccupancyCurrentResponse:
        floors = await self.floor_repo.list_all(limit=100)
        floor_breakdowns: List[FloorOccupancyBreakdown] = []

        total_configured = 0
        total_occupied = 0
        total_available = 0

        for f in floors:
            seats = await self.seat_repo.list_by_floor(f.id)
            total_f_seats = len(seats)
            occupied_f = sum(1 for s in seats if s.status == SeatStatus.OCCUPIED)
            available_f = sum(1 for s in seats if s.status == SeatStatus.AVAILABLE)
            hw_f = sum(1 for s in seats if s.is_monitored_by_hardware)
            demo_f = sum(1 for s in seats if not s.is_monitored_by_hardware)
            f_headcount = await self.entry_exit_repo.get_live_headcount(f.id)

            total_configured += total_f_seats
            total_occupied += occupied_f
            total_available += available_f

            floor_breakdowns.append(FloorOccupancyBreakdown(
                floor_id=f.id,
                floor_number=f.floor_number,
                floor_name=f.name,
                total_seats=total_f_seats,
                occupied_seats=occupied_f,
                available_seats=available_f,
                hardware_seats=hw_f,
                demo_seats=demo_f,
                live_headcount=f_headcount,
                capacity=f.max_capacity,
            ))

        rate_pct = round((total_occupied / total_configured * 100), 1) if total_configured > 0 else 0.0
        library_headcount = await self.entry_exit_repo.get_live_headcount(None)

        return OccupancyCurrentResponse(
            total_configured_seats=total_configured,
            total_occupied_seats=total_occupied,
            total_available_seats=total_available,
            seat_occupancy_rate_pct=rate_pct,
            library_live_headcount=library_headcount,
            floors=floor_breakdowns,
        )

    async def get_occupancy_summary(self) -> OccupancySummaryResponse:
        floors = await self.floor_repo.list_all(limit=100)
        total_capacity = sum(f.max_capacity for f in floors)
        live_headcount = await self.entry_exit_repo.get_live_headcount(None)
        headcount_util_pct = round((live_headcount / total_capacity * 100), 1) if total_capacity > 0 else 0.0

        all_seats = await self.seat_repo.list_all(limit=1000)
        total_seats = len(all_seats)
        occupied_seats = sum(1 for s in all_seats if s.status == SeatStatus.OCCUPIED)
        available_seats = sum(1 for s in all_seats if s.status == SeatStatus.AVAILABLE)
        hw_count = sum(1 for s in all_seats if s.is_monitored_by_hardware)
        demo_count = sum(1 for s in all_seats if not s.is_monitored_by_hardware)

        return OccupancySummaryResponse(
            total_capacity=total_capacity,
            live_headcount=live_headcount,
            headcount_utilization_pct=headcount_util_pct,
            total_seats=total_seats,
            occupied_seats=occupied_seats,
            available_seats=available_seats,
            hardware_seats_count=hw_count,
            demo_seats_count=demo_count,
        )
