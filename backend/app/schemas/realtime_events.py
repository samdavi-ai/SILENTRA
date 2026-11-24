"""
SILENTRA — Real-Time Streaming Canonical Event Contracts & Schemas

Defines versioned schemas for domain and telemetry events delivered via
WebSockets and Server-Sent Events (SSE).
"""
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field


class RealtimeEventType(str, Enum):
    # Occupancy
    SEAT_OCCUPANCY_CHANGED = "seat.occupancy.changed"
    SEAT_OCCUPANCY_SNAPSHOT = "seat.occupancy.snapshot"
    
    # Device
    DEVICE_AVAILABILITY_CHANGED = "device.availability.changed"
    DEVICE_HEARTBEAT_RECEIVED = "device.heartbeat.received"
    DEVICE_STATUS_CHANGED = "device.status.changed"
    
    # Gate / Headcount
    GATE_PASSAGE_RECORDED = "gate.passage.recorded"
    GATE_HEADCOUNT_UPDATED = "gate.headcount.updated"
    
    # Acoustic
    ACOUSTIC_SAMPLE_RECEIVED = "acoustic.sample.received"
    ACOUSTIC_ZONE_ALERT_CHANGED = "acoustic.zone.alert.changed"
    
    # Alert
    ALERT_CREATED = "alert.created"
    ALERT_UPDATED = "alert.updated"
    ALERT_ACKNOWLEDGED = "alert.acknowledged"
    ALERT_RESOLVED = "alert.resolved"
    
    # Facility
    FLOOR_STATUS_UPDATED = "floor.status.updated"
    ZONE_STATUS_UPDATED = "zone.status.updated"
    
    # Flow Control & Resynchronization
    CONTROL_RESYNC_REQUIRED = "control.resync_required"


class RealtimeEventEnvelope(BaseModel):
    """Canonical event envelope delivered over WebSocket frames and SSE messages."""
    model_config = ConfigDict(frozen=True)

    event_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    event_type: str
    schema_version: str = "1.0.0"
    entity_type: str
    entity_id: str
    occurred_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    payload: Dict[str, Any]
    correlation_id: Optional[str] = None
    data_origin: str = "DEMO"  # HARDWARE, DEMO, ESTIMATED, DERIVED

    def to_sse_event(self) -> str:
        """Serializes event to standard Server-Sent Event format."""
        import json
        json_data = json.dumps(self.model_dump(mode="json"))
        return f"id: {self.event_id}\nevent: {self.event_type}\ndata: {json_data}\n\n"


# --- Specific Event Payload Schemas ---

class SeatOccupancyChangedPayload(BaseModel):
    seat_id: str
    seat_code: str
    floor_id: Optional[str] = None
    zone_id: Optional[str] = None
    floor_number: Optional[int] = None
    zone_code: Optional[str] = None
    previous_status: str
    new_status: str
    is_occupied: bool
    changed_at: datetime
    confidence: float = 1.0
    duration_seconds: int = 0
    source: str = "HARDWARE"
    device_code: Optional[str] = None


class SeatSnapshotItem(BaseModel):
    seat_id: str
    seat_code: str
    status: str
    is_occupied: bool
    is_monitored_by_hardware: bool
    data_origin: str
    last_updated: Optional[datetime] = None


class SeatOccupancySnapshotPayload(BaseModel):
    floor_id: Optional[str] = None
    zone_id: Optional[str] = None
    total_seats: int
    occupied_seats: int
    available_seats: int
    occupancy_rate: float
    seats: List[SeatSnapshotItem] = Field(default_factory=list)
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class DeviceAvailabilityChangedPayload(BaseModel):
    device_code: str
    previous_status: str
    new_status: str
    status_reason: Optional[str] = None
    timestamp: datetime


class DeviceHeartbeatPayload(BaseModel):
    device_code: str
    wifi_rssi_dbm: Optional[int] = None
    free_heap_bytes: Optional[int] = None
    uptime_seconds: Optional[int] = None
    battery_pct: Optional[float] = None
    timestamp: datetime


class DeviceStatusChangedPayload(BaseModel):
    device_code: str
    previous_status: str
    new_status: str
    severity: str = "INFO"
    error_code: Optional[str] = None
    message: Optional[str] = None
    timestamp: datetime


class GatePassageRecordedPayload(BaseModel):
    gate_id: str
    floor_id: str
    floor_number: int
    direction: str  # IN or OUT
    sensor_channel: str
    timestamp: datetime


class GateHeadcountUpdatedPayload(BaseModel):
    floor_id: str
    floor_number: int
    current_occupancy: int
    net_entries: int
    net_exits: int
    timestamp: datetime


class AcousticSampleReceivedPayload(BaseModel):
    zone_id: str
    zone_code: str
    floor_id: Optional[str] = None
    device_code: Optional[str] = None
    raw_amplitude: Optional[float] = None
    peak_decibel: Optional[float] = None
    is_verified_spl: bool = False
    calibration_status: str = "UNCALIBRATED"
    sample_window_ms: int = 1000
    timestamp: datetime


class AcousticZoneAlertChangedPayload(BaseModel):
    zone_id: str
    zone_code: str
    alert_level: str  # NORMAL, WARNING, CRITICAL
    trigger_value: Optional[float] = None
    threshold_value: Optional[float] = None
    timestamp: datetime


class AlertCreatedPayload(BaseModel):
    alert_id: str
    alert_type: str
    severity: str
    status: str
    zone_id: Optional[str] = None
    seat_id: Optional[str] = None
    device_id: Optional[str] = None
    message: str
    created_at: datetime


class AlertUpdatedPayload(BaseModel):
    alert_id: str
    status: str
    updated_at: datetime
    details: Optional[str] = None


class AlertTransitionPayload(BaseModel):
    alert_id: str
    action: str  # ACKNOWLEDGE, RESOLVE
    operator: str
    timestamp: datetime
    notes: Optional[str] = None


class FloorStatusUpdatedPayload(BaseModel):
    floor_id: str
    floor_number: int
    total_capacity: int
    current_occupancy: int
    occupancy_rate: float
    timestamp: datetime


class ZoneStatusUpdatedPayload(BaseModel):
    zone_id: str
    zone_code: str
    floor_id: str
    current_occupancy: int
    capacity: int
    noise_level_status: str = "NORMAL"
    timestamp: datetime
