"""
SILENTRA — Facility (Floor & Zone) Schemas
"""
import uuid
from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import ZoneType


class ZoneRead(BaseModel):
    """Zone representation."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    floor_id: uuid.UUID
    zone_code: str
    name: str
    zone_type: ZoneType
    noise_threshold_db: float
    capacity: int
    boundary_polygon: Optional[Dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime


class FloorRead(BaseModel):
    """Floor architectural level representation."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    floor_number: int
    name: str
    width_meters: float
    length_meters: float
    floor_geometry: Optional[Dict[str, Any]] = None
    max_capacity: int
    is_active: bool
    created_at: datetime
    updated_at: datetime


class FloorDetail(FloorRead):
    """Floor with eagerly loaded zones."""
    zones: List[ZoneRead] = Field(default_factory=list)
