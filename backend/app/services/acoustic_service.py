"""
SILENTRA — Acoustic Monitoring Domain Service
"""
import uuid
from datetime import datetime
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError, DomainValidationError
from app.models.acoustic import NoiseReading
from app.models.facility import Zone
from app.schemas.enums import AcousticDataOrigin, CalibrationStatus, SensorType
from app.schemas.acoustic import (
    AcousticSourceRead,
    AcousticSummaryResponse,
    NoiseReadingRead,
    ZoneAcousticStatus,
)
from app.repositories.noise_repository import NoiseReadingRepository
from app.repositories.facility_repository import ZoneRepository
from app.repositories.device_repository import SensorAssignmentRepository


class AcousticService:
    """
    Business service governing acoustic monitoring and measurement provenance.
    
    Integrity Guarantees:
    - Measured and estimated sound levels are strictly partitioned.
    - Uncalibrated microphone readings are NEVER claimed as verified dB SPL.
    - Configured sources accurately describe standby / prototype status.
    - Empty datasets produce truthful empty states.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.noise_repo = NoiseReadingRepository(session)
        self.zone_repo = ZoneRepository(session)
        self.sensor_repo = SensorAssignmentRepository(session)

    async def list_readings(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
        calibration_status: Optional[CalibrationStatus] = None,
        start_time: Optional[datetime] = None,
        end_time: Optional[datetime] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[NoiseReading], int]:
        if start_time and end_time and start_time > end_time:
            raise DomainValidationError("start_time cannot be greater than end_time.")

        readings = list(await self.noise_repo.list_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            data_origin=data_origin,
            calibration_status=calibration_status,
            start_time=start_time,
            end_time=end_time,
            limit=limit,
            offset=offset,
        ))
        total = await self.noise_repo.count_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            data_origin=data_origin,
            calibration_status=calibration_status,
            start_time=start_time,
            end_time=end_time,
        )
        return readings, total

    async def list_zone_readings(
        self,
        zone_id: uuid.UUID,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[NoiseReading], int]:
        zone = await self.zone_repo.get_by_id(zone_id)
        if not zone:
            raise EntityNotFoundError("Zone", zone_id)

        readings = list(await self.noise_repo.list_filtered(
            zone_id=zone_id,
            limit=limit,
            offset=offset,
        ))
        total = await self.noise_repo.count_filtered(zone_id=zone_id)
        return readings, total

    async def get_acoustic_sources(self) -> List[AcousticSourceRead]:
        """Returns truthful configured physical microphone and simulation sources."""
        assignments = await self.sensor_repo.list_filtered(sensor_type=SensorType.I2S_MIC)
        sources: List[AcousticSourceRead] = []

        for sa in assignments:
            sources.append(AcousticSourceRead(
                source_id=f"MIC-{sa.channel_or_pin}",
                floor_id=sa.target_floor_id or uuid.UUID("00000000-0000-0000-0000-000000000000"),
                zone_id=sa.target_zone_id or uuid.UUID("00000000-0000-0000-0000-000000000000"),
                sensor_type="INMP441_I2S_MEMS",
                channel_or_pin=sa.channel_or_pin,
                data_origin="HARDWARE",
                calibration_status="UNCALIBRATED",
                is_verified_spl=False,
                status="STANDBY",
                description=sa.physical_location_desc or "Physical microphone in standby",
            ))

        return sources

    async def get_acoustic_summary(self) -> AcousticSummaryResponse:
        zones = await self.zone_repo.list_all(limit=100)
        zone_statuses: List[ZoneAcousticStatus] = []
        violations_count = 0

        for z in zones:
            latest = await self.noise_repo.get_latest_by_zone(z.id)
            is_violating = latest.is_exceeded if latest else False
            if is_violating:
                violations_count += 1

            zone_statuses.append(ZoneAcousticStatus(
                zone_id=z.id,
                zone_code=z.zone_code,
                zone_name=z.name,
                threshold_db=z.noise_threshold_db,
                current_reading=NoiseReadingRead.model_validate(latest) if latest else None,
                is_violating=is_violating,
                data_origin=latest.data_origin.value if latest else None,
                calibration_status=latest.calibration_status.value if latest else None,
            ))

        sources = await self.get_acoustic_sources()
        hw_sources = sum(1 for s in sources if s.data_origin == "HARDWARE")
        demo_sources = sum(1 for s in sources if s.data_origin == "DEMO")

        return AcousticSummaryResponse(
            total_zones_monitored=len(zones),
            zones_in_violation=violations_count,
            configured_sources_count=len(sources),
            hardware_sources_count=hw_sources,
            demo_sources_count=demo_sources,
            zones=zone_statuses,
        )
