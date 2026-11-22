"""
SILENTRA — Alert & Alert Transition Models
"""
import uuid
from datetime import datetime, timezone
from typing import Optional, List, Dict, Any
from sqlalchemy import Boolean, CheckConstraint, DateTime, Enum, Float, ForeignKey, Index, Integer, JSON, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
    AlertType,
    CalibrationStatus,
)


class Alert(Base, TimestampMixin):
    """
    Canonical Alert Incident entity with complete lifecycle representation.
    
    Data Integrity Rules:
    - event_id: Stable canonical identity preserved across escalation, de-escalation, and resolution.
    - One incident remains one row; state transitions append to alert_transitions.
    - Version counter enforces optimistic concurrency.
    """
    __tablename__ = "alerts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    event_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    alert_type: Mapped[AlertType] = mapped_column(
        Enum(AlertType, native_enum=False),
        default=AlertType.NOISE_VIOLATION,
        nullable=False,
    )
    alert_severity: Mapped[AlertSeverity] = mapped_column(Enum(AlertSeverity, native_enum=False), nullable=False)
    lifecycle_status: Mapped[AlertLifecycleStatus] = mapped_column(Enum(AlertLifecycleStatus, native_enum=False), nullable=False)
    acknowledgement_status: Mapped[AlertAcknowledgementStatus] = mapped_column(
        Enum(AlertAcknowledgementStatus, native_enum=False),
        default=AlertAcknowledgementStatus.UNACKNOWLEDGED,
        nullable=False,
    )

    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="RESTRICT"), nullable=False)
    zone_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("zones.id", ondelete="SET NULL"), nullable=True)
    seat_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("seats.id", ondelete="SET NULL"), nullable=True)
    device_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True)

    message: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    threshold_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    trigger_threshold_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    recovery_threshold_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    observed_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    max_observed_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cumulative_exceedance_duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    recovery_duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    data_origin: Mapped[AcousticDataOrigin] = mapped_column(Enum(AcousticDataOrigin, native_enum=False), nullable=False)
    is_verified_spl: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    calibration_status: Mapped[CalibrationStatus] = mapped_column(
        Enum(CalibrationStatus, native_enum=False),
        default=CalibrationStatus.UNCALIBRATED,
        nullable=False,
    )
    measurement_provenance: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    source_ids: Mapped[Optional[List[str]]] = mapped_column(JSON, nullable=True)

    is_acknowledged: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    acknowledged_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    acknowledged_by_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    acknowledged_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    sequence_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    start_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_update_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Relationships
    floor: Mapped["Floor"] = relationship("Floor")
    zone: Mapped[Optional["Zone"]] = relationship("Zone")
    seat: Mapped[Optional["Seat"]] = relationship("Seat")
    device: Mapped[Optional["Device"]] = relationship("Device")
    acknowledged_by: Mapped[Optional["User"]] = relationship("User")
    transitions: Mapped[List["AlertTransition"]] = relationship(
        "AlertTransition",
        back_populates="alert",
        cascade="all, delete-orphan",
        order_by="AlertTransition.sequence_number",
    )

    __table_args__ = (
        CheckConstraint(
            "NOT (is_verified_spl = TRUE AND calibration_status = 'UNCALIBRATED')",
            name="ck_alert_verified_calibration",
        ),
        Index("idx_alerts_status_severity", "lifecycle_status", "alert_severity"),
        Index("idx_alerts_floor_zone", "floor_id", "zone_id"),
    )


class AlertTransition(Base):
    """Immutable auditable transition record for acoustic and system alerts."""
    __tablename__ = "alert_transitions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    alert_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("alerts.id", ondelete="CASCADE"), nullable=False)
    event_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="RESTRICT"), nullable=False)
    zone_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("zones.id", ondelete="SET NULL"), nullable=True)

    previous_status: Mapped[str] = mapped_column(String(32), nullable=False)
    new_status: Mapped[str] = mapped_column(String(32), nullable=False)
    previous_severity: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    new_severity: Mapped[str] = mapped_column(String(32), nullable=False)

    triggering_reading_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey("noise_readings.id", ondelete="SET NULL"),
        nullable=True,
    )
    observed_db: Mapped[float] = mapped_column(Float, nullable=False)
    threshold_db: Mapped[float] = mapped_column(Float, nullable=False)
    data_origin: Mapped[AcousticDataOrigin] = mapped_column(Enum(AcousticDataOrigin, native_enum=False), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    sequence_number: Mapped[int] = mapped_column(Integer, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    transition_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    alert: Mapped["Alert"] = relationship("Alert", back_populates="transitions")

    __table_args__ = (
        UniqueConstraint("alert_id", "sequence_number", name="uq_alert_transitions_alert_seq"),
        Index("idx_alert_transitions_event_seq", "event_id", "sequence_number"),
    )
