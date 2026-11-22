"""
SILENTRA — IoT Device & Sensor Assignment Schemas
"""
import uuid
from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import DeviceStatus, SensorType


class SensorAssignmentRead(BaseModel):
    """Hardware pin to logical entity mapping."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    device_id: uuid.UUID
    sensor_type: SensorType
    channel_or_pin: str
    target_seat_id: Optional[uuid.UUID] = None
    target_zone_id: Optional[uuid.UUID] = None
    target_floor_id: Optional[uuid.UUID] = None
    physical_location_desc: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class DeviceRead(BaseModel):
    """IoT Controller unit (e.g. ESP32 DevKit V1)."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    device_code: str
    mac_address: Optional[str] = None
    ip_address: Optional[str] = None
    firmware_version: Optional[str] = None
    floor_id: Optional[uuid.UUID] = None
    status: DeviceStatus
    last_seen_at: Optional[datetime] = None
    wifi_rssi_dbm: Optional[int] = None
    free_heap_bytes: Optional[int] = None
    uptime_seconds: Optional[int] = None
    created_at: datetime
    updated_at: datetime


class DeviceDetail(DeviceRead):
    """Device with associated sensor pin assignments."""
    sensors: List[SensorAssignmentRead] = Field(default_factory=list)
