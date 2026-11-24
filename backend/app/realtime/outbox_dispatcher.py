"""
SILENTRA — Transactional Outbox Background Dispatcher Service

Continuously claims and dispatches staged OutboxEvent records to the in-memory
EventBroadcaster, updating publication status and enforcing retry limits.
"""
import asyncio
from datetime import datetime, timezone
import time
from typing import Any, Dict, List, Optional
from sqlalchemy import select, update, func
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.logging import get_logger
from app.models.outbox import OutboxEvent
from app.realtime.broadcaster import EventBroadcaster, broadcaster as default_broadcaster
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("realtime.outbox_dispatcher")


class OutboxDispatcher:
    """
    Background worker guaranteeing at-least-once real-time event dissemination
    by querying the durable outbox_events table and pushing events to the EventBroadcaster.
    """
    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        broadcaster: Optional[EventBroadcaster] = None,
        poll_interval_seconds: float = 0.5,
        batch_size: int = 50,
    ):
        self.session_factory = session_factory
        self.broadcaster = broadcaster or default_broadcaster
        self.poll_interval = poll_interval_seconds
        self.batch_size = batch_size
        self._is_running = False
        self._task: Optional[asyncio.Task] = None
        self._wake_event = asyncio.Event()

        # Operational metrics
        self.events_dispatched: int = 0
        self.events_failed: int = 0
        self.batches_processed: int = 0
        self.last_dispatch_at: Optional[datetime] = None

    def trigger_immediate(self) -> None:
        """Wakes up the dispatcher immediately to process staged events without waiting for poll interval."""
        self._wake_event.set()

    async def start(self) -> None:
        """Starts the background dispatcher loop."""
        if self._is_running:
            return
        self._is_running = True
        self._task = asyncio.create_task(self._run_loop(), name="silentra_outbox_dispatcher")
        logger.info("OutboxDispatcher started (poll_interval=%.2fs, batch_size=%d)", self.poll_interval, self.batch_size)

    async def stop(self) -> None:
        """Stops the dispatcher loop gracefully."""
        if not self._is_running:
            return
        self._is_running = False
        self._wake_event.set()
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        logger.info("OutboxDispatcher stopped.")

    async def _run_loop(self) -> None:
        """Main dispatcher loop."""
        while self._is_running:
            try:
                dispatched = await self.dispatch_pending(limit=self.batch_size)
                if dispatched == 0:
                    # No pending events, wait for trigger or poll timeout
                    try:
                        await asyncio.wait_for(self._wake_event.wait(), timeout=self.poll_interval)
                    except asyncio.TimeoutError:
                        pass
                    self._wake_event.clear()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("Unexpected error in OutboxDispatcher loop: %s", exc, exc_info=True)
                await asyncio.sleep(self.poll_interval)

    async def dispatch_pending(self, limit: int = 50) -> int:
        """
        Fetches up to `limit` pending outbox records, broadcasts them, and updates their status.
        Returns the number of events successfully published in this cycle.
        """
        async with self.session_factory() as session:
            try:
                stmt = (
                    select(OutboxEvent)
                    .where(
                        OutboxEvent.publication_status.in_(["PENDING", "FAILED"]),
                        OutboxEvent.retry_count < OutboxEvent.max_retries,
                    )
                    .order_by(OutboxEvent.occurred_at.asc())
                    .limit(limit)
                )
                result = await session.execute(stmt)
                events: List[OutboxEvent] = list(result.scalars().all())

                if not events:
                    return 0

                dispatched_count = 0
                now_utc = datetime.now(timezone.utc)

                for ev in events:
                    try:
                        envelope = RealtimeEventEnvelope(
                            event_id=ev.event_id,
                            event_type=ev.event_type,
                            schema_version=ev.schema_version,
                            entity_type=ev.entity_type,
                            entity_id=ev.entity_id,
                            occurred_at=ev.occurred_at,
                            payload=ev.payload,
                            correlation_id=ev.correlation_id,
                            data_origin=ev.data_origin,
                        )
                        # Broadcast to in-memory listeners
                        await self.broadcaster.broadcast(envelope)

                        # Mark as published
                        ev.publication_status = "PUBLISHED"
                        ev.published_at = now_utc
                        dispatched_count += 1
                        self.events_dispatched += 1
                    except Exception as broadcast_err:
                        self.events_failed += 1
                        ev.retry_count += 1
                        ev.last_error = str(broadcast_err)[:1024]
                        if ev.retry_count >= ev.max_retries:
                            ev.publication_status = "ABANDONED"
                            logger.error(
                                "Outbox event '%s' (%s) exceeded max retries (%d): abandoned",
                                ev.event_id,
                                ev.event_type,
                                ev.max_retries,
                            )
                        else:
                            ev.publication_status = "FAILED"
                            logger.warning(
                                "Outbox event '%s' broadcast failed (retry %d/%d): %s",
                                ev.event_id,
                                ev.retry_count,
                                ev.max_retries,
                                broadcast_err,
                            )

                await session.commit()
                self.batches_processed += 1
                self.last_dispatch_at = now_utc
                return dispatched_count

            except Exception as db_err:
                await session.rollback()
                logger.error("Outbox dispatch transaction failed: %s", db_err, exc_info=True)
                return 0

    async def get_pending_count(self) -> int:
        """Returns the number of pending outbox events awaiting publication."""
        try:
            async with self.session_factory() as session:
                stmt = select(func.count(OutboxEvent.id)).where(OutboxEvent.publication_status == "PENDING")
                res = await session.execute(stmt)
                return res.scalar_one() or 0
        except Exception as exc:
            logger.warning("Could not count pending outbox events: %s", exc)
            return 0

    def get_health_status(self) -> Dict[str, Any]:
        """Returns operational telemetry for health probes and dashboards."""
        return {
            "is_running": self._is_running,
            "events_dispatched": self.events_dispatched,
            "events_failed": self.events_failed,
            "batches_processed": self.batches_processed,
            "last_dispatch_at": self.last_dispatch_at.isoformat() if self.last_dispatch_at else None,
        }
