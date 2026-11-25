"""
SILENTRA — Seat & Seat Allocation REST Endpoints
"""
import uuid
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, Path

from app.api.deps import get_seat_service
from app.core.rbac import require_permission, Permission
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.seat import SeatRead, SeatDetail, SeatAllocationRead
from app.schemas.enums import DataOrigin, SeatStatus
from app.services.seat_service import SeatService

router = APIRouter(tags=["Seats"], dependencies=[Depends(require_permission(Permission.SEAT_VIEW))])


@router.get("/seats", response_model=PaginatedResponse[SeatRead])
async def list_seats(
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter by floor UUID"),
    zone_id: Optional[uuid.UUID] = Query(default=None, description="Filter by zone UUID"),
    data_origin: Optional[DataOrigin] = Query(default=None, description="Filter by HARDWARE, DEMO, or MANUAL"),
    status: Optional[SeatStatus] = Query(default=None, description="Filter by AVAILABLE, OCCUPIED, etc."),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: SeatService = Depends(get_seat_service),
):
    """
    Query monitored seating units across the library with spatial and provenance filtering.
    
    Guarantees:
    - Distinguishes occupancy status from hardware sensor connectivity.
    - Preserves HARDWARE vs DEMO origin.
    - Read-only: does NOT mutate occupancy state.
    """
    seats, total = await service.list_seats(
        floor_id=floor_id,
        zone_id=zone_id,
        data_origin=data_origin,
        status=status,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[SeatRead.model_validate(s) for s in seats],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(seats) < total),
        ),
    )


@router.get("/seats/{seat_id}", response_model=SeatDetail)
async def get_seat(
    seat_id: uuid.UUID = Path(..., description="Target seat UUID"),
    service: SeatService = Depends(get_seat_service),
):
    """Retrieve single seat details with localized zone metadata."""
    seat = await service.get_seat_by_id(seat_id)
    detail = SeatDetail.model_validate(seat)
    if seat.zone:
        detail.zone_name = seat.zone.name
    return detail


@router.get("/floors/{floor_id}/seats", response_model=List[SeatRead])
async def list_seats_for_floor(
    floor_id: uuid.UUID = Path(..., description="Target floor UUID"),
    service: SeatService = Depends(get_seat_service),
):
    """Convenience endpoint returning all seats on a specific floor."""
    seats, _ = await service.list_seats(floor_id=floor_id, limit=500, offset=0)
    return [SeatRead.model_validate(s) for s in seats]


@router.get("/zones/{zone_id}/seats", response_model=List[SeatRead])
async def list_seats_for_zone(
    zone_id: uuid.UUID = Path(..., description="Target zone UUID"),
    service: SeatService = Depends(get_seat_service),
):
    """Convenience endpoint returning all seats in a specific zone."""
    seats, _ = await service.list_seats(zone_id=zone_id, limit=500, offset=0)
    return [SeatRead.model_validate(s) for s in seats]


@router.get("/seats/{seat_id}/allocations", response_model=PaginatedResponse[SeatAllocationRead])
async def list_seat_allocations(
    seat_id: uuid.UUID = Path(..., description="Target seat UUID"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    service: SeatService = Depends(get_seat_service),
):
    """Retrieve reservation and patron allocation history for a specific seat."""
    allocations, total = await service.list_allocations_for_seat(seat_id, limit=limit, offset=offset)
    return PaginatedResponse(
        items=[SeatAllocationRead.model_validate(a) for a in allocations],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(allocations) < total),
        ),
    )
