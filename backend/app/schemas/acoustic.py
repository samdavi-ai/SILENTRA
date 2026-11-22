"""
SILENTRA — Acoustic Monitoring Schemas
"""
import uuid
from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import AcousticDataOrigin, CalibrationStatus


class NoiseReadingRead(BaseModel):
    """Time-series acoustic measurement with strict provenance partitioning."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    floor_id: uuid.UUID
    zone_id: uuid.UUID
    device_id: Optional[uuid.UUID] = None
    data_origin: AcousticDataOrigin
    calibration_status: CalibrationStatus
    is_verified_spl: bool
    measured_db: Optional[float] = Field(default=None, description="Actual measured physical decibel reading")
    estimated_db: Optional[float] = Field(default=None, description="Mathematically estimated spatial propagation level")
    decibel_spl: Optional[float] = Field(default=None, description="Effective Sound Pressure Level")
    peak_decibel: Optional[float] = None
    raw_amplitude: Optional[float] = None
    confidence: Optional[float] = None
    is_exceeded: bool
    unit: str = Field(default="dB SPL (A-weighted)", description="Acoustic measurement unit")
    calibration_metadata: Optional[Dict[str, Any]] = None
    notes: Optional[str] = None
    recorded_at: datetime
    created_at: datetime


class AcousticSourceRead(BaseModel):
    """Configured physical microphone or synthetic demo source."""
    source_id: str
    floor_id: uuid.UUID
    zone_id: uuid.UUID
    sensor_type: str
    channel_or_pin: str
    data_origin: str
    calibration_status: str
    is_verified_spl: bool
    status: str
    description: str


class ZoneAcousticStatus(BaseModel):
    """Acoustic status summary for a single zone."""
    zone_id: uuid.UUID
    zone_code: str
    zone_name: str
    threshold_db: float
    current_reading: Optional[NoiseReadingRead] = None
    is_violating: bool = False
    data_origin: Optional[str] = None
    calibration_status: Optional[str] = None


class AcousticSummaryResponse(BaseModel):
    """Facility-wide acoustic summary."""
    total_zones_monitored: int
    zones_in_violation: int
    configured_sources_count: int
    hardware_sources_count: int
    demo_sources_count: int
    zones: List[ZoneAcousticStatus]
