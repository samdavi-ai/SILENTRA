"""
SILENTRA — Facility Dashboard KPI REST Endpoints
"""
import uuid
from fastapi import APIRouter, Depends, Path

from app.api.deps import get_dashboard_service
from app.core.rbac import require_permission, Permission
from app.schemas.dashboard import (
    DashboardOverviewResponse,
    FloorDashboardResponse,
    ZoneDashboardResponse,
)
from app.services.dashboard_service import DashboardService

router = APIRouter(tags=["Dashboard"], dependencies=[Depends(require_permission(Permission.OCCUPANCY_VIEW))])


@router.get("/dashboard/overview", response_model=DashboardOverviewResponse)
async def get_dashboard_overview(
    service: DashboardService = Depends(get_dashboard_service),
):
    """
    Retrieve real-time executive dashboard KPIs for the entire library facility.
    
    Includes seat counts (hardware vs demo), real-time occupancy rates,
    live entry/exit headcount, alert summaries, and device health status.
    """
    return await service.get_overview()


@router.get("/dashboard/floors/{floor_id}", response_model=FloorDashboardResponse)
async def get_floor_dashboard(
    floor_id: uuid.UUID = Path(..., description="Target floor UUID"),
    service: DashboardService = Depends(get_dashboard_service),
):
    """Retrieve floor-level operational KPIs, zone roster, and directional headcount."""
    return await service.get_floor_dashboard(floor_id)


@router.get("/dashboard/zones/{zone_id}", response_model=ZoneDashboardResponse)
async def get_zone_dashboard(
    zone_id: uuid.UUID = Path(..., description="Target zone UUID"),
    service: DashboardService = Depends(get_dashboard_service),
):
    """Retrieve zone-level operational KPIs, current acoustic reading, and seat occupancy."""
    return await service.get_zone_dashboard(zone_id)
