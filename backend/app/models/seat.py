"""
SILENTRA — Seat & Seat Allocation Models
"""
import uuid
from datetime import datetime
from typing import Optional, List
from sqlalchemy import Boolean, DateTime, Enum, Float, ForeignKey, Index, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.schemas.enums import AllocationStatus, DataOrigin, SeatStatus, SeatType


class Seat(Base, TimestampMixin):
    """Monitored seating unit with precision spatial coordinates and provenance tracking."""
    __tablename__ = "seats"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="CASCADE"), nullable=False)
    zone_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("zones.id", ondelete="CASCADE"), nullable=False)
    seat_code: Mapped[str] = mapped_column(String(64), nullable=False)
    coord_x: Mapped[float] = mapped_column(Float, nullable=False)
    coord_y: Mapped[float] = mapped_column(Float, nullable=False)
    rotation_deg: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    seat_type: Mapped[SeatType] = mapped_column(
        Enum(SeatType, native_enum=False),
        default=SeatType.DESK_CHAIR,
        nullable=False,
    )
    has_power_outlet: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[SeatStatus] = mapped_column(
        Enum(SeatStatus, native_enum=False),
        default=SeatStatus.AVAILABLE,
        nullable=False,
    )
    is_monitored_by_hardware: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    data_origin: Mapped[DataOrigin] = mapped_column(
        Enum(DataOrigin, native_enum=False),
        default=DataOrigin.DEMO,
        nullable=False,
    )

    # Relationships
    floor: Mapped["Floor"] = relationship("Floor", back_populates="seats")
    zone: Mapped["Zone"] = relationship("Zone", back_populates="seats")
    allocations: Mapped[List["SeatAllocation"]] = relationship("SeatAllocation", back_populates="seat")

    __table_args__ = (
        UniqueConstraint("floor_id", "seat_code", name="uq_seats_floor_seat_code"),
        Index("idx_seats_seat_code", "seat_code"),
        Index("idx_seats_zone_id", "zone_id"),
    )


class SeatAllocation(Base, TimestampMixin):
    """Correlates patron reservations with physical desk occupancy."""
    __tablename__ = "seat_allocations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    seat_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("seats.id", ondelete="RESTRICT"), nullable=False)
    student_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("students.id", ondelete="RESTRICT"), nullable=False)
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[AllocationStatus] = mapped_column(
        Enum(AllocationStatus, native_enum=False),
        default=AllocationStatus.ACTIVE,
        nullable=False,
    )
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    checked_out_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    seat: Mapped["Seat"] = relationship("Seat", back_populates="allocations")
    student: Mapped["Student"] = relationship("Student")

    __table_args__ = (
        Index("idx_seat_allocations_seat_time", "seat_id", "start_time", "end_time"),
    )
