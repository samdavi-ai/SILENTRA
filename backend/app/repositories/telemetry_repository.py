"""
SILENTRA — Telemetry Ingestion & Quarantine Repositories
"""
import uuid
from datetime import datetime, timezone
from typing import Optional, Sequence
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.telemetry import IngestedMessage, QuarantineMessage
from app.repositories.base import BaseRepository


class IngestedMessageRepository(BaseRepository[IngestedMessage]):
    """Repository managing durable message deduplication and ingestion audit log."""

    def __init__(self, session: AsyncSession):
        super().__init__(IngestedMessage, session)

    async def get_by_device_and_message_id(
        self,
        device_code: str,
        message_id: str,
    ) -> Optional[IngestedMessage]:
        result = await self.session.execute(
            select(IngestedMessage).where(
                IngestedMessage.device_code == device_code,
                IngestedMessage.message_id == message_id,
            )
        )
        return result.scalar_one_or_none()

    async def record_ingested(
        self,
        device_code: str,
        message_id: str,
        topic: str,
        schema_version: str,
        status: str,
        device_timestamp: datetime,
        sequence_number: Optional[int] = None,
        rejection_reason: Optional[str] = None,
        latency_ms: float = 0.0,
    ) -> IngestedMessage:
        msg = IngestedMessage(
            device_code=device_code,
            message_id=message_id,
            topic=topic,
            schema_version=schema_version,
            status=status,
            device_timestamp=device_timestamp,
            sequence_number=sequence_number,
            rejection_reason=rejection_reason,
            processing_latency_ms=latency_ms,
            received_at=datetime.now(timezone.utc),
        )
        self.session.add(msg)
        return msg


class QuarantineMessageRepository(BaseRepository[QuarantineMessage]):
    """Repository logging poison pill / quarantined messages for forensic auditing."""

    def __init__(self, session: AsyncSession):
        super().__init__(QuarantineMessage, session)

    async def record_quarantine(
        self,
        topic: str,
        payload_preview: str,
        rejection_reason: str,
        error_details: Optional[str] = None,
    ) -> QuarantineMessage:
        quarantine = QuarantineMessage(
            topic=topic,
            payload_preview=payload_preview[:1024],
            rejection_reason=rejection_reason[:255],
            error_details=error_details[:1024] if error_details else None,
            received_at=datetime.now(timezone.utc),
        )
        self.session.add(quarantine)
        return quarantine
