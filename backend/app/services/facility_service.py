"""
SILENTRA — Facility Domain Service
"""
import uuid
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError
from app.models.facility import Floor, Zone
from app.repositories.facility_repository import FloorRepository, ZoneRepository


class FacilityService:
    """Business service governing architectural floors and localized acoustic zones."""

    def __init__(self, session: AsyncSession):
        self.session = session
        self.floor_repo = FloorRepository(session)
        self.zone_repo = ZoneRepository(session)

    async def list_floors(self, limit: int = 50, offset: int = 0) -> Tuple[List[Floor], int]:
        floors = list(await self.floor_repo.list_all(limit=limit, offset=offset))
        total = await self.floor_repo.count()
        return floors, total

    async def get_floor_by_id(self, floor_id: uuid.UUID) -> Floor:
        floor = await self.floor_repo.get_with_zones(floor_id)
        if not floor:
            raise EntityNotFoundError("Floor", floor_id)
        return floor

    async def list_zones_for_floor(self, floor_id: uuid.UUID) -> List[Zone]:
        # Validate floor exists
        floor = await self.floor_repo.get_by_id(floor_id)
        if not floor:
            raise EntityNotFoundError("Floor", floor_id)
        return list(await self.zone_repo.list_by_floor(floor_id))

    async def get_zone_by_id(self, zone_id: uuid.UUID) -> Zone:
        zone = await self.zone_repo.get_by_id(zone_id)
        if not zone:
            raise EntityNotFoundError("Zone", zone_id)
        return zone
