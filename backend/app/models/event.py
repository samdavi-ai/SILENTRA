"""
SILENTRA — Occupancy & Entry/Exit Event Models
"""
import uuid
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import DateTime, Enum, ForeignKey, Index, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.schemas.enums import EventSource, GateDirection


class OccupancyEvent(Base):
    """Immutable time-series audit trail of seat occupancy transitions."""
    __tablename__ = "occupancy_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    seat_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("seats.id", ondelete="RESTRICT"), nullable=False)
    student_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("students.id", ondelete="RESTRICT"), nullable=True)
    previous_status: Mapped[str] = mapped_column(String(32), nullable=False)
    new_status: Mapped[str] = mapped_column(String(32), nullable=False)
    duration_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    event_source: Mapped[EventSource] = mapped_column(Enum(EventSource, native_enum=False), nullable=False)
    event_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    seat: Mapped["Seat"] = relationship("Seat")
    student: Mapped[Optional["Student"]] = relationship("Student")

    __table_args__ = (
        Index("idx_occupancy_events_seat_time", "seat_id", "event_timestamp"),
    )


class EntryExitEvent(Base):
    """Immutable time-series log of pedestrian gate entries and exits for live headcount."""
    __tablename__ = "entry_exit_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    floor_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("floors.id", ondelete="RESTRICT"), nullable=False)
    gate_identifier: Mapped[str] = mapped_column(String(64), nullable=False)
    direction: Mapped[GateDirection] = mapped_column(Enum(GateDirection, native_enum=False), nullable=False)
    sensor_channel: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    event_source: Mapped[EventSource] = mapped_column(Enum(EventSource, native_enum=False), nullable=False)
    event_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    floor: Mapped["Floor"] = relationship("Floor")

    __table_args__ = (
        Index("idx_entry_exit_floor_time", "floor_id", "event_timestamp"),
    )
