"""
SILENTRA — Acoustic Noise Reading Repository
"""
import uuid
from datetime import datetime
from typing import Optional, Sequence
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.acoustic import NoiseReading
from app.repositories.base import BaseRepository


class NoiseReadingRepository(BaseRepository[NoiseReading]):
    """Repository persisting time-series acoustic decibel readings with strict provenance."""

    def __init__(self, session: AsyncSession):
        super().__init__(NoiseReading, session)

    async def get_latest_by_zone(self, zone_id: uuid.UUID) -> Optional[NoiseReading]:
        """Fetch the most recent acoustic reading for a zone."""
        result = await self.session.execute(
            select(NoiseReading)
            .where(NoiseReading.zone_id == zone_id)
            .order_by(NoiseReading.recorded_at.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def list_by_window(
        self,
        zone_id: uuid.UUID,
        start_time: datetime,
        end_time: datetime,
        limit: int = 1000,
    ) -> Sequence[NoiseReading]:
        """Fetch readings within a specific time window for historical heatmap or analytics."""
        result = await self.session.execute(
            select(NoiseReading)
            .where(
                NoiseReading.zone_id == zone_id,
                NoiseReading.recorded_at >= start_time,
                NoiseReading.recorded_at <= end_time,
            )
            .order_by(NoiseReading.recorded_at.desc())
            .limit(limit)
        )
        return result.scalars().all()
