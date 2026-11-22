"""
SILENTRA — Telemetry Ingestion Audit & Quarantine Models
"""
import uuid
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import DateTime, Float, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class IngestedMessage(Base):
    """
    Durable idempotency registry and message audit log.
    Guarantees exactly-once domain processing semantics for QoS 1 MQTT telemetry.
    """
    __tablename__ = "ingested_messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    device_code: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    message_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    topic: Mapped[str] = mapped_column(String(255), nullable=False)
    schema_version: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)  # ACCEPTED, DUPLICATE, REJECTED, QUARANTINED
    rejection_reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    sequence_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    device_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    processing_latency_ms: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)

    __table_args__ = (
        UniqueConstraint("device_code", "message_id", name="uq_ingested_device_message_id"),
        Index("idx_ingested_device_time", "device_code", "received_at"),
    )


class QuarantineMessage(Base):
    """
    Dead-letter quarantine repository for malformed, unparseable, or schema-violating payloads.
    Prevents broker poison-pill replay loops while preserving forensic evidence.
    """
    __tablename__ = "quarantine_messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    topic: Mapped[str] = mapped_column(String(255), nullable=False)
    payload_preview: Mapped[str] = mapped_column(String(1024), nullable=False)
    rejection_reason: Mapped[str] = mapped_column(String(255), nullable=False)
    error_details: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    __table_args__ = (
        Index("idx_quarantine_received_at", "received_at"),
    )
