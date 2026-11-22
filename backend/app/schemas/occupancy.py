"""
SILENTRA — Occupancy & Entry/Exit Event Schemas
"""
import uuid
from datetime import datetime
from typing import Optional, List, Dict
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import EventSource, GateDirection


class OccupancyEventRead(BaseModel):
    """Immutable seat occupancy transition audit event."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    seat_id: uuid.UUID
    student_id: Optional[uuid.UUID] = None
    previous_status: str
    new_status: str
    duration_seconds: Optional[int] = None
    event_source: EventSource
    event_timestamp: datetime
    created_at: datetime


class EntryExitEventRead(BaseModel):
    """Immutable pedestrian portal passage event."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    floor_id: uuid.UUID
    gate_identifier: str
    direction: GateDirection
    sensor_channel: Optional[str] = None
    event_source: EventSource
    event_timestamp: datetime
    created_at: datetime


class FloorOccupancyBreakdown(BaseModel):
    """Occupancy breakdown for a single floor."""
    floor_id: uuid.UUID
    floor_number: int
    floor_name: str
    total_seats: int
    occupied_seats: int
    available_seats: int
    hardware_seats: int
    demo_seats: int
    live_headcount: int
    capacity: int


class OccupancyCurrentResponse(BaseModel):
    """Current live occupancy and headcount status."""
    total_configured_seats: int
    total_occupied_seats: int
    total_available_seats: int
    seat_occupancy_rate_pct: float
    library_live_headcount: int
    floors: List[FloorOccupancyBreakdown]


class OccupancySummaryResponse(BaseModel):
    """Aggregated occupancy metrics."""
    total_capacity: int
    live_headcount: int
    headcount_utilization_pct: float
    total_seats: int
    occupied_seats: int
    available_seats: int
    hardware_seats_count: int
    demo_seats_count: int
