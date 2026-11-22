"""
SILENTRA — Seat & Seat Allocation Schemas
"""
import uuid
from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import AllocationStatus, DataOrigin, SeatStatus, SeatType


class SeatAllocationRead(BaseModel):
    """Seat allocation session."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    seat_id: uuid.UUID
    student_id: uuid.UUID
    start_time: datetime
    end_time: datetime
    status: AllocationStatus
    checked_in_at: Optional[datetime] = None
    checked_out_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class SeatRead(BaseModel):
    """Monitored seating unit with precision spatial coordinates and provenance tracking."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    floor_id: uuid.UUID
    zone_id: uuid.UUID
    seat_code: str
    coord_x: float
    coord_y: float
    rotation_deg: float
    seat_type: SeatType
    has_power_outlet: bool
    status: SeatStatus
    connectivity: str = Field(default="DISCONNECTED", description="'CONNECTED' if backed by active device, else 'DISCONNECTED'")
    is_monitored_by_hardware: bool
    is_simulated: bool
    data_origin: DataOrigin
    created_at: datetime
    updated_at: datetime


class SeatDetail(SeatRead):
    """Seat with localized zone metadata and active allocation details."""
    zone_name: Optional[str] = None
    active_allocation: Optional[SeatAllocationRead] = None
