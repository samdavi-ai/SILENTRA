"""
SILENTRA — Acoustic Monitoring REST Endpoints
"""
import uuid
from datetime import datetime
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, Path

from app.api.deps import get_acoustic_service
from app.core.rbac import require_permission, Permission
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.acoustic import (
    NoiseReadingRead,
    AcousticSourceRead,
    AcousticSummaryResponse,
)
from app.schemas.enums import AcousticDataOrigin, CalibrationStatus
from app.services.acoustic_service import AcousticService

router = APIRouter(tags=["Acoustics"], dependencies=[Depends(require_permission(Permission.ALERT_VIEW))])


@router.get("/acoustics/readings", response_model=PaginatedResponse[NoiseReadingRead])
async def list_acoustic_readings(
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter by floor UUID"),
    zone_id: Optional[uuid.UUID] = Query(default=None, description="Filter by zone UUID"),
    data_origin: Optional[AcousticDataOrigin] = Query(default=None, description="Filter by HARDWARE, DEMO, or ESTIMATED"),
    calibration_status: Optional[CalibrationStatus] = Query(default=None, description="Filter by calibration status"),
    start_time: Optional[datetime] = Query(default=None, description="ISO 8601 start timestamp"),
    end_time: Optional[datetime] = Query(default=None, description="ISO 8601 end timestamp"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: AcousticService = Depends(get_acoustic_service),
):
    """
    Retrieve acoustic readings with strict measurement provenance.
    
    Guarantees:
    - Measured and estimated sound levels are returned as separate fields.
    - Uncalibrated microphone readings are NEVER claimed as verified dB SPL.
    - Mutual exclusivity between measured_db and estimated_db is preserved.
    """
    readings, total = await service.list_readings(
        floor_id=floor_id,
        zone_id=zone_id,
        data_origin=data_origin,
        calibration_status=calibration_status,
        start_time=start_time,
        end_time=end_time,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[NoiseReadingRead.model_validate(r) for r in readings],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(readings) < total),
        ),
    )


@router.get("/acoustics/summary", response_model=AcousticSummaryResponse)
async def get_acoustic_summary(
    service: AcousticService = Depends(get_acoustic_service),
):
    """Retrieve library-wide acoustic monitoring summary by zone."""
    return await service.get_acoustic_summary()


@router.get("/acoustics/sources", response_model=List[AcousticSourceRead])
async def list_acoustic_sources(
    service: AcousticService = Depends(get_acoustic_service),
):
    """Retrieve truthful configured acoustic emitters and physical microphone nodes."""
    return await service.get_acoustic_sources()


@router.get("/acoustics/zones/{zone_id}/readings", response_model=PaginatedResponse[NoiseReadingRead])
async def list_zone_readings(
    zone_id: uuid.UUID = Path(..., description="Target zone UUID"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: AcousticService = Depends(get_acoustic_service),
):
    """Retrieve time-series decibel readings for a specific zone."""
    readings, total = await service.list_zone_readings(zone_id=zone_id, limit=limit, offset=offset)
    return PaginatedResponse(
        items=[NoiseReadingRead.model_validate(r) for r in readings],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(readings) < total),
        ),
    )
