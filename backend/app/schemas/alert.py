"""
SILENTRA — Alert & Alert Transition Schemas
"""
import uuid
from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.enums import (
    AcousticDataOrigin,
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
    AlertType,
    CalibrationStatus,
)


class AlertTransitionRead(BaseModel):
    """Immutable transition audit log record."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    alert_id: uuid.UUID
    event_id: str
    floor_id: uuid.UUID
    zone_id: Optional[uuid.UUID] = None
    previous_status: str
    new_status: str
    previous_severity: Optional[str] = None
    new_severity: str
    observed_db: float
    threshold_db: float
    data_origin: AcousticDataOrigin
    reason: str
    sequence_number: int
    version: int
    transition_timestamp: datetime
    created_at: datetime


class AlertRead(BaseModel):
    """Canonical Alert incident model."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    event_id: str
    alert_type: AlertType
    alert_severity: AlertSeverity
    lifecycle_status: AlertLifecycleStatus
    acknowledgement_status: AlertAcknowledgementStatus
    floor_id: uuid.UUID
    zone_id: Optional[uuid.UUID] = None
    seat_id: Optional[uuid.UUID] = None
    device_id: Optional[uuid.UUID] = None
    message: Optional[str] = None
    threshold_db: Optional[float] = None
    observed_db: Optional[float] = None
    max_observed_db: Optional[float] = None
    duration_ms: int
    data_origin: AcousticDataOrigin
    is_verified_spl: bool
    calibration_status: CalibrationStatus
    is_acknowledged: bool
    acknowledged_by_id: Optional[uuid.UUID] = None
    acknowledged_by_name: Optional[str] = None
    acknowledged_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    version: int
    sequence_number: int
    start_timestamp: datetime
    last_update_timestamp: datetime
    notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class AlertDetail(AlertRead):
    """Alert incident with full transition history."""
    transitions: List[AlertTransitionRead] = Field(default_factory=list)


class AlertAcknowledgeRequest(BaseModel):
    """Request payload for acknowledging an active alert."""
    acknowledged_by_name: Optional[str] = Field(
        default=None,
        description="Deprecated/Ignored: Operator name is strictly derived from the authentication context to prevent client spoofing.",
    )
    notes: Optional[str] = Field(default=None, max_length=500)
    expected_version: Optional[int] = Field(
        default=None,
        description="Optional expected alert version for strict optimistic concurrency control",
    )


class AlertResolveRequest(BaseModel):
    """Request payload for resolving an alert."""
    notes: Optional[str] = Field(default=None, max_length=500)
    expected_version: Optional[int] = Field(
        default=None,
        description="Optional expected alert version for strict optimistic concurrency control",
    )


class AlertSummaryResponse(BaseModel):
    """Aggregated alert counts across dimensions."""
    total_active_alerts: int
    warning_alerts_count: int
    critical_alerts_count: int
    unacknowledged_alerts_count: int
    acknowledged_alerts_count: int
    resolved_historical_count: int
    by_origin: Dict[str, int]
