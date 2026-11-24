"""
SILENTRA — IoT Device & Sensor Assignment Models
"""
import uuid
from datetime import datetime
from typing import Optional, List
from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Index, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.schemas.enums import DeviceStatus, SensorType


class Device(Base, TimestampMixin):
    """Physical hardware unit (e.g. ESP32 DevKit V1) monitoring sensors."""
    __tablename__ = "devices"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    device_code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    mac_address: Mapped[Optional[str]] = mapped_column(String(32), unique=True, index=True, nullable=True)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    firmware_version: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    floor_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[DeviceStatus] = mapped_column(
        Enum(DeviceStatus, native_enum=False),
        default=DeviceStatus.OFFLINE,
        nullable=False,
    )
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    wifi_rssi_dbm: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    free_heap_bytes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    uptime_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Relationships
    sensors: Mapped[List["SensorAssignment"]] = relationship(
        "SensorAssignment",
        back_populates="device",
        cascade="all, delete-orphan",
    )


class SensorAssignment(Base, TimestampMixin):
    """Decoupled mapping layer between physical pins/channels and monitored entities."""
    __tablename__ = "sensor_assignments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    device_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("devices.id", ondelete="CASCADE"), nullable=False)
    sensor_type: Mapped[SensorType] = mapped_column(Enum(SensorType, native_enum=False), nullable=False)
    channel_or_pin: Mapped[str] = mapped_column(String(64), nullable=False)
    target_seat_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("seats.id", ondelete="SET NULL"), nullable=True)
    target_zone_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("zones.id", ondelete="SET NULL"), nullable=True)
    target_floor_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="SET NULL"), nullable=True)
    physical_location_desc: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Relationships
    device: Mapped["Device"] = relationship("Device", back_populates="sensors")
    seat: Mapped[Optional["Seat"]] = relationship("Seat")

    __table_args__ = (
        UniqueConstraint("device_id", "channel_or_pin", name="uq_sensor_device_channel"),
        Index("idx_sensor_assignments_device_seat", "device_id", "target_seat_id"),
        Index("idx_sensor_assignments_device_zone", "device_id", "target_zone_id"),
    )
