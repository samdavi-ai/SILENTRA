"""
SILENTRA — Facility (Floor & Zone) Repositories
"""
import uuid
from typing import Optional, Sequence
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.facility import Floor, Zone
from app.repositories.base import BaseRepository


class FloorRepository(BaseRepository[Floor]):
    """Repository for architectural floor levels and CAD boundary geometry."""

    def __init__(self, session: AsyncSession):
        super().__init__(Floor, session)

    async def get_by_floor_number(self, floor_number: int) -> Optional[Floor]:
        result = await self.session.execute(
            select(Floor).where(Floor.floor_number == floor_number)
        )
        return result.scalar_one_or_none()

    async def get_with_zones(self, floor_id: uuid.UUID) -> Optional[Floor]:
        """Fetch floor with eagerly loaded zone sub-regions (avoids N+1)."""
        result = await self.session.execute(
            select(Floor)
            .options(selectinload(Floor.zones))
            .where(Floor.id == floor_id)
        )
        return result.scalar_one_or_none()


class ZoneRepository(BaseRepository[Zone]):
    """Repository for functional library acoustic zones."""

    def __init__(self, session: AsyncSession):
        super().__init__(Zone, session)

    async def get_by_code(self, floor_id: uuid.UUID, zone_code: str) -> Optional[Zone]:
        result = await self.session.execute(
            select(Zone).where(
                Zone.floor_id == floor_id,
                Zone.zone_code == zone_code,
            )
        )
        return result.scalar_one_or_none()

    async def list_by_floor(self, floor_id: uuid.UUID) -> Sequence[Zone]:
        result = await self.session.execute(
            select(Zone).where(Zone.floor_id == floor_id).order_by(Zone.zone_code)
        )
        return result.scalars().all()
