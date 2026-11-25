"""
SILENTRA — Occupancy & Entry/Exit REST Endpoints
"""
import uuid
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, Query

from app.api.deps import get_occupancy_service
from app.core.rbac import require_permission, Permission
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.occupancy import (
    OccupancyEventRead,
    EntryExitEventRead,
    OccupancyCurrentResponse,
    OccupancySummaryResponse,
)
from app.schemas.enums import GateDirection
from app.services.occupancy_service import OccupancyService

router = APIRouter(tags=["Occupancy & Gate Telemetry"], dependencies=[Depends(require_permission(Permission.OCCUPANCY_VIEW))])


@router.get("/occupancy/events", response_model=PaginatedResponse[OccupancyEventRead])
async def list_occupancy_events(
    seat_id: Optional[uuid.UUID] = Query(default=None, description="Filter by seat UUID"),
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter by floor UUID"),
    start_time: Optional[datetime] = Query(default=None, description="ISO 8601 start timestamp"),
    end_time: Optional[datetime] = Query(default=None, description="ISO 8601 end timestamp"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: OccupancyService = Depends(get_occupancy_service),
):
    """Query immutable seat occupancy transition records."""
    events, total = await service.list_occupancy_events(
        seat_id=seat_id,
        floor_id=floor_id,
        start_time=start_time,
        end_time=end_time,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[OccupancyEventRead.model_validate(e) for e in events],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(events) < total),
        ),
    )


@router.get("/occupancy/current", response_model=OccupancyCurrentResponse)
async def get_current_occupancy(
    service: OccupancyService = Depends(get_occupancy_service),
):
    """
    Retrieve real-time occupancy status per floor and library-wide.
    
    Includes directional net headcount calculated via SUM(IN) - SUM(OUT) >= 0.
    """
    return await service.get_current_occupancy()


@router.get("/occupancy/headcount")
async def get_occupancy_headcount(
    service: OccupancyService = Depends(get_occupancy_service),
):
    """Retrieve directional live headcount snapshot."""
    current = await service.get_current_occupancy()
    return {
        "current_occupancy": current.library_live_headcount,
        "library_live_headcount": current.library_live_headcount,
        "total_configured_seats": current.total_configured_seats,
        "total_occupied_seats": current.total_occupied_seats,
        "floors": current.floors,
    }


@router.get("/occupancy/summary", response_model=OccupancySummaryResponse)
async def get_occupancy_summary(
    service: OccupancyService = Depends(get_occupancy_service),
):
    """Retrieve aggregated capacity and seat utilization metrics."""
    return await service.get_occupancy_summary()


@router.get("/entry-exit/events", response_model=PaginatedResponse[EntryExitEventRead])
async def list_entry_exit_events(
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter by floor UUID"),
    direction: Optional[GateDirection] = Query(default=None, description="Filter by IN or OUT"),
    start_time: Optional[datetime] = Query(default=None, description="ISO 8601 start timestamp"),
    end_time: Optional[datetime] = Query(default=None, description="ISO 8601 end timestamp"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: OccupancyService = Depends(get_occupancy_service),
):
    """Query pedestrian gate passage events."""
    events, total = await service.list_entry_exit_events(
        floor_id=floor_id,
        direction=direction,
        start_time=start_time,
        end_time=end_time,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[EntryExitEventRead.model_validate(e) for e in events],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(events) < total),
        ),
    )
