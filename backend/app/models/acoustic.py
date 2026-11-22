"""
SILENTRA — Acoustic Noise Reading Model
"""
import uuid
from datetime import datetime, timezone
from typing import Optional, Dict, Any
from sqlalchemy import Boolean, CheckConstraint, DateTime, Enum, Float, ForeignKey, Index, JSON, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.schemas.enums import AcousticDataOrigin, CalibrationStatus


class NoiseReading(Base):
    """
    Time-series acoustic measurement with strict provenance and measurement/estimation partitioning.
    
    Data Integrity Rules:
    - measured_db and estimated_db are mutually exclusive.
    - An UNCALIBRATED reading can NEVER claim is_verified_spl=True.
    - Raw sensor signal (raw_amplitude) is never conflated with calibrated dB SPL.
    """
    __tablename__ = "noise_readings"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    zone_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("zones.id", ondelete="RESTRICT"), nullable=False)
    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="RESTRICT"), nullable=False)
    device_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True)

    data_origin: Mapped[AcousticDataOrigin] = mapped_column(
        Enum(AcousticDataOrigin, native_enum=False),
        nullable=False,
    )
    calibration_status: Mapped[CalibrationStatus] = mapped_column(
        Enum(CalibrationStatus, native_enum=False),
        default=CalibrationStatus.UNCALIBRATED,
        nullable=False,
    )
    is_verified_spl: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # Mutually exclusive measured vs estimated sound levels
    measured_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    estimated_db: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    decibel_spl: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    peak_decibel: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    raw_amplitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    confidence: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    coord_x: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    coord_y: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    is_exceeded: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    calibration_metadata: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    zone: Mapped["Zone"] = relationship("Zone")
    floor: Mapped["Floor"] = relationship("Floor")
    device: Mapped[Optional["Device"]] = relationship("Device")

    __table_args__ = (
        CheckConstraint(
            "NOT (is_verified_spl = TRUE AND calibration_status = 'UNCALIBRATED')",
            name="ck_noise_verified_calibration",
        ),
        CheckConstraint(
            "NOT (measured_db IS NOT NULL AND estimated_db IS NOT NULL)",
            name="ck_noise_measured_estimated_exclusive",
        ),
        Index("idx_noise_readings_zone_time", "zone_id", "recorded_at"),
        Index("idx_noise_readings_floor_time", "floor_id", "recorded_at"),
    )
