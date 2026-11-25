"""
SILENTRA — Facility (Floor & Zone) REST Endpoints
"""
import uuid
from typing import List
from fastapi import APIRouter, Depends, Query, Path

from app.api.deps import get_facility_service
from app.core.rbac import require_permission, Permission
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.facility import FloorRead, FloorDetail, ZoneRead
from app.services.facility_service import FacilityService

router = APIRouter(tags=["Facilities"], dependencies=[Depends(require_permission(Permission.FACILITY_VIEW))])


@router.get("/floors", response_model=PaginatedResponse[FloorRead])
async def list_floors(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    service: FacilityService = Depends(get_facility_service),
):
    """Retrieve all library architectural building levels."""
    floors, total = await service.list_floors(limit=limit, offset=offset)
    return PaginatedResponse(
        items=[FloorRead.model_validate(f) for f in floors],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(floors) < total),
        ),
    )


@router.get("/floors/{floor_id}", response_model=FloorDetail)
async def get_floor(
    floor_id: uuid.UUID = Path(..., description="Target floor UUID"),
    service: FacilityService = Depends(get_facility_service),
):
    """Retrieve single floor with eagerly loaded acoustic zones."""
    floor = await service.get_floor_by_id(floor_id)
    return FloorDetail.model_validate(floor)


@router.get("/floors/{floor_id}/zones", response_model=List[ZoneRead])
async def list_floor_zones(
    floor_id: uuid.UUID = Path(..., description="Target floor UUID"),
    service: FacilityService = Depends(get_facility_service),
):
    """Retrieve all acoustic and operational zones contained within a floor."""
    zones = await service.list_zones_for_floor(floor_id)
    return [ZoneRead.model_validate(z) for z in zones]


@router.get("/zones/{zone_id}", response_model=ZoneRead)
async def get_zone(
    zone_id: uuid.UUID = Path(..., description="Target zone UUID"),
    service: FacilityService = Depends(get_facility_service),
):
    """Retrieve a single acoustic zone by identity."""
    zone = await service.get_zone_by_id(zone_id)
    return ZoneRead.model_validate(zone)
