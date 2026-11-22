"""
SILENTRA — Facility Dashboard KPI Schemas
"""
import uuid
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field

from app.schemas.facility import FloorRead, ZoneRead
from app.schemas.acoustic import ZoneAcousticStatus


class DashboardOverviewResponse(BaseModel):
    """High-level library management dashboard summary."""
    floors_count: int
    zones_count: int
    total_seats: int
    hardware_seats: int
    demo_seats: int
    occupied_seats: int
    available_seats: int
    seat_utilization_rate_pct: float
    live_headcount: int
    total_library_capacity: int
    headcount_utilization_pct: float
    active_alerts_total: int
    warning_alerts: int
    critical_alerts: int
    devices_configured: int
    devices_online: int
    acoustic_readings_recorded: int


class FloorDashboardResponse(BaseModel):
    """Floor-level operational KPI view."""
    floor: FloorRead
    zones_count: int
    total_seats: int
    occupied_seats: int
    available_seats: int
    seat_occupancy_pct: float
    live_headcount: int
    floor_capacity: int
    headcount_pct: float
    active_alerts_count: int
    zones: List[ZoneRead]


class ZoneDashboardResponse(BaseModel):
    """Zone-level operational KPI view."""
    zone: ZoneRead
    total_seats: int
    occupied_seats: int
    available_seats: int
    seat_occupancy_pct: float
    acoustic_status: ZoneAcousticStatus
    active_alerts_count: int
