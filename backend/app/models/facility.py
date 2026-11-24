"""
SILENTRA — Floor & Zone Models
"""
import uuid
from typing import Optional, List, Dict, Any
from sqlalchemy import Boolean, Enum, Float, ForeignKey, Index, Integer, JSON, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.schemas.enums import ZoneType


class Floor(Base, TimestampMixin):
    """Architectural building level containing zones, layout geometry, and seats."""
    __tablename__ = "floors"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    floor_number: Mapped[int] = mapped_column(Integer, unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    width_meters: Mapped[float] = mapped_column(Float, nullable=False)
    length_meters: Mapped[float] = mapped_column(Float, nullable=False)
    floor_geometry: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    max_capacity: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Relationships
    zones: Mapped[List["Zone"]] = relationship("Zone", back_populates="floor", cascade="all, delete-orphan")
    seats: Mapped[List["Seat"]] = relationship("Seat", back_populates="floor", cascade="all, delete-orphan")


class Zone(Base, TimestampMixin):
    """Functional library sub-region with localized acoustic policy and spatial bounds."""
    __tablename__ = "zones"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="CASCADE"), nullable=False)
    zone_code: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    zone_type: Mapped[ZoneType] = mapped_column(Enum(ZoneType, native_enum=False), nullable=False)
    boundary_polygon: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON, nullable=True)
    noise_threshold_db: Mapped[float] = mapped_column(Float, nullable=False)
    capacity: Mapped[int] = mapped_column(Integer, nullable=False)

    # Relationships
    floor: Mapped["Floor"] = relationship("Floor", back_populates="zones")
    seats: Mapped[List["Seat"]] = relationship("Seat", back_populates="zone", cascade="all, delete-orphan")

    __table_args__ = (
        UniqueConstraint("floor_id", "zone_code", name="uq_zones_floor_zone_code"),
        Index("idx_zones_zone_code", "zone_code"),
    )
