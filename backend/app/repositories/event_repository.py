"""
SILENTRA — Occupancy & Entry/Exit Event Repositories
"""
import uuid
from typing import Optional, Sequence
from sqlalchemy import select, func, case
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import OccupancyEvent, EntryExitEvent
from app.schemas.enums import GateDirection
from app.repositories.base import BaseRepository


class OccupancyEventRepository(BaseRepository[OccupancyEvent]):
    """Repository logging immutable seat state transitions."""

    def __init__(self, session: AsyncSession):
        super().__init__(OccupancyEvent, session)

    async def get_latest_by_seat(self, seat_id: uuid.UUID) -> Optional[OccupancyEvent]:
        """Fetch the most recent occupancy event for a seat."""
        result = await self.session.execute(
            select(OccupancyEvent)
            .where(OccupancyEvent.seat_id == seat_id)
            .order_by(OccupancyEvent.event_timestamp.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def list_history_for_seat(
        self,
        seat_id: uuid.UUID,
        limit: int = 50,
    ) -> Sequence[OccupancyEvent]:
        result = await self.session.execute(
            select(OccupancyEvent)
            .where(OccupancyEvent.seat_id == seat_id)
            .order_by(OccupancyEvent.event_timestamp.desc())
            .limit(limit)
        )
        return result.scalars().all()


class EntryExitEventRepository(BaseRepository[EntryExitEvent]):
    """Repository logging pedestrian gate passages and computing live headcount."""

    def __init__(self, session: AsyncSession):
        super().__init__(EntryExitEvent, session)

    async def get_live_headcount(self, floor_id: Optional[uuid.UUID] = None) -> int:
        """
        Calculates live directional headcount: SUM(IN) - SUM(OUT).
        Guarantees non-negative integer result.
        """
        in_expr = func.sum(case((EntryExitEvent.direction == GateDirection.IN, 1), else_=0))
        out_expr = func.sum(case((EntryExitEvent.direction == GateDirection.OUT, 1), else_=0))

        query = select(in_expr, out_expr)
        if floor_id:
            query = query.where(EntryExitEvent.floor_id == floor_id)

        result = await self.session.execute(query)
        in_count, out_count = result.one()
        in_count = in_count or 0
        out_count = out_count or 0

        headcount = in_count - out_count
        return max(0, headcount)
