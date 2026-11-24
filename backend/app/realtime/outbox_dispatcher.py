"""
SILENTRA — Transactional Outbox Background Dispatcher Service

Hardened background worker providing at-least-once real-time event dissemination
with atomic claiming (2-phase dispatch), bounded exponential backoff with jitter,
poison-pill quarantine/abandonment, sensitive data redaction, and claim timeout recovery.
"""
import asyncio
from datetime import datetime, timedelta, timezone
import random
import re
import time
from typing import Any, Dict, List, Optional, Tuple
import uuid
from sqlalchemy import select, update, func, or_
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.logging import get_logger
from app.models.outbox import OutboxEvent
from app.realtime.broadcaster import EventBroadcaster, broadcaster as default_broadcaster
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("realtime.outbox_dispatcher")


def sanitize_error(err: Any) -> str:
    """Sanitizes sensitive tokens, passwords, and ticket parameters from error strings."""
    if not err:
        return ""
    msg = str(err)
    msg = re.sub(r'(?i)bearer\s+[A-Za-z0-9\-._~+/]+=*', 'Bearer [REDACTED]', msg)
    msg = re.sub(r'(?i)[?&]ticket=[^&\s]+', '?ticket=[REDACTED]', msg)
    msg = re.sub(r'(?i)[?&]token=[^&\s]+', '?token=[REDACTED]', msg)
    msg = re.sub(r'(?i)(password|secret|token|apikey)\s*[:=]\s*[^\s,;]+', r'\1=[REDACTED]', msg)
    return msg[:1024]


class OutboxDispatcher:
    """
    Background worker guaranteeing at-least-once real-time event dissemination
    by querying the durable outbox_events table and pushing events to the EventBroadcaster.
    Employs 2-phase atomic claiming, claim recovery, and backoff retry logic.
    """
    _sqlite_claim_lock = asyncio.Lock()

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        broadcaster: Optional[EventBroadcaster] = None,
        poll_interval_seconds: float = 0.5,
        batch_size: int = 50,
        instance_id: Optional[str] = None,
        claim_timeout_seconds: float = 60.0,
    ):
        self.session_factory = session_factory
        self.broadcaster = broadcaster or default_broadcaster
        self.poll_interval = poll_interval_seconds
        self.batch_size = batch_size
        self.instance_id = instance_id or f"dispatcher-{uuid.uuid4().hex[:8]}"
        self.claim_timeout_seconds = claim_timeout_seconds
        self._is_running = False
        self._task: Optional[asyncio.Task] = None
        self._wake_event = asyncio.Event()

        # Operational metrics
        self.events_dispatched: int = 0
        self.events_failed: int = 0
        self.events_abandoned: int = 0
        self.batches_processed: int = 0
        self.stale_claims_recovered: int = 0
        self.last_dispatch_at: Optional[datetime] = None

    def trigger_immediate(self) -> None:
        """Wakes up the dispatcher immediately to process staged events without waiting for poll interval."""
        self._wake_event.set()

    async def start(self) -> None:
        """Starts the background dispatcher loop."""
        if self._is_running:
            return
        self._is_running = True
        self._task = asyncio.create_task(self._run_loop(), name=f"silentra_outbox_{self.instance_id}")
        logger.info(
            "OutboxDispatcher started (instance_id=%s, poll_interval=%.2fs, batch_size=%d)",
            self.instance_id,
            self.poll_interval,
            self.batch_size,
        )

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
        logger.info("OutboxDispatcher stopped (instance_id=%s).", self.instance_id)

    async def _run_loop(self) -> None:
        """Main dispatcher loop."""
        while self._is_running:
            try:
                dispatched = await self.dispatch_pending(limit=self.batch_size)
                if dispatched == 0:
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

    async def recover_stale_claims(self) -> int:
        """
        Reclaims events stuck in CLAIMED status when the claiming worker died or timed out.
        Transitions eligible events to FAILED with backoff or ABANDONED if retry limit reached.
        """
        now_utc = datetime.now(timezone.utc)
        stale_threshold = now_utc - timedelta(seconds=self.claim_timeout_seconds)

        async with self.session_factory() as session:
            try:
                stmt = (
                    select(OutboxEvent)
                    .where(
                        OutboxEvent.publication_status == "CLAIMED",
                        OutboxEvent.claimed_at < stale_threshold,
                    )
                    .limit(self.batch_size)
                )
                res = await session.execute(stmt)
                stale_events = list(res.scalars().all())
                if not stale_events:
                    return 0

                recovered_count = 0
                for ev in stale_events:
                    ev.retry_count += 1
                    worker_name = ev.claimed_by or "unknown"
                    ev.claimed_at = None
                    ev.claimed_by = None
                    ev.last_error = f"Claim timeout ({self.claim_timeout_seconds}s) expired on worker '{worker_name}'"
                    if ev.retry_count >= ev.max_retries:
                        ev.publication_status = "ABANDONED"
                        self.events_abandoned += 1
                    else:
                        ev.publication_status = "FAILED"
                        delay = min(60.0, 1.0 * (2 ** (ev.retry_count - 1))) + random.uniform(0.1, 0.5)
                        ev.next_retry_at = now_utc + timedelta(seconds=delay)
                    recovered_count += 1

                await session.commit()
                self.stale_claims_recovered += recovered_count
                logger.warning(
                    "Recovered %d stale claimed outbox events (stale_threshold=%s)",
                    recovered_count,
                    stale_threshold.isoformat(),
                )
                return recovered_count
            except Exception as exc:
                await session.rollback()
                logger.error("Failed to recover stale claims: %s", exc)
                return 0

    async def dispatch_pending(self, limit: Optional[int] = None) -> int:
        """
        Executes a 2-phase dispatch cycle:
        Phase 1: Atomically claims pending/failed events (with SKIP LOCKED on Postgres).
        Phase 2: Broadcasts events to the in-memory broadcaster / shared transport without holding DB locks.
        Phase 3: Settles event statuses (PUBLISHED, FAILED with exponential backoff, or ABANDONED).
        """
        batch_limit = limit or self.batch_size
        now_utc = datetime.now(timezone.utc)

        # Recover stale claims before proceeding
        await self.recover_stale_claims()

        # PHASE 1: ATOMIC CLAIM
        claimed_payloads: List[Tuple[int, RealtimeEventEnvelope, int, int]] = []

        async with self.session_factory() as session:
            try:
                is_postgres = False
                try:
                    dialect_name = session.bind.dialect.name if session.bind else ""
                    is_postgres = (dialect_name == "postgresql")
                except Exception:
                    pass

                async def _claim_in_session() -> int:
                    stmt = (
                        select(OutboxEvent)
                        .where(
                            OutboxEvent.publication_status.in_(["PENDING", "FAILED"]),
                            OutboxEvent.retry_count < OutboxEvent.max_retries,
                            or_(
                                OutboxEvent.next_retry_at.is_(None),
                                OutboxEvent.next_retry_at <= now_utc,
                            ),
                        )
                        .order_by(OutboxEvent.occurred_at.asc())
                        .limit(batch_limit)
                    )

                    if is_postgres:
                        stmt = stmt.with_for_update(skip_locked=True)

                    res = await session.execute(stmt)
                    candidate_events = list(res.scalars().all())

                    if not candidate_events:
                        return 0

                    for ev in candidate_events:
                        ev.publication_status = "CLAIMED"
                        ev.claimed_at = now_utc
                        ev.claimed_by = self.instance_id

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
                        claimed_payloads.append((ev.id, envelope, ev.retry_count, ev.max_retries))

                    await session.commit()
                    return len(candidate_events)

                if is_postgres:
                    claimed_count = await _claim_in_session()
                else:
                    async with self._sqlite_claim_lock:
                        claimed_count = await _claim_in_session()

                if claimed_count == 0:
                    return 0
            except Exception as claim_err:
                await session.rollback()
                logger.error("Outbox claim phase failed: %s", claim_err, exc_info=True)
                return 0

        if not claimed_payloads:
            return 0

        # PHASE 2: BROADCAST (WITHOUT HOLDING DB TRANSACTION OR LOCKS)
        success_ids: List[int] = []
        failed_items: List[Tuple[int, Exception, int, int]] = []

        for ev_id, envelope, retry_count, max_retries in claimed_payloads:
            try:
                await self.broadcaster.broadcast(envelope)
                success_ids.append(ev_id)
                self.events_dispatched += 1
            except Exception as broadcast_err:
                self.events_failed += 1
                failed_items.append((ev_id, broadcast_err, retry_count, max_retries))

        # PHASE 3: STATUS SETTLEMENT TRANSACTION
        async with self.session_factory() as session:
            try:
                settle_now = datetime.now(timezone.utc)
                if success_ids:
                    await session.execute(
                        update(OutboxEvent)
                        .where(OutboxEvent.id.in_(success_ids))
                        .values(
                            publication_status="PUBLISHED",
                            published_at=settle_now,
                            claimed_at=None,
                            claimed_by=None,
                            next_retry_at=None,
                            last_error=None,
                        )
                    )

                for ev_id, exc, retry_count, max_retries in failed_items:
                    new_retry = retry_count + 1
                    sanitized_err = sanitize_error(exc)
                    if new_retry >= max_retries:
                        new_status = "ABANDONED"
                        self.events_abandoned += 1
                        next_retry = None
                        logger.error(
                            "Outbox event DB ID %d exceeded max retries (%d): abandoned",
                            ev_id,
                            max_retries,
                        )
                    else:
                        new_status = "FAILED"
                        base_delay = min(60.0, 1.0 * (2 ** (new_retry - 1)))
                        jitter = random.uniform(0.1, 0.5)
                        next_retry = settle_now + timedelta(seconds=base_delay + jitter)
                        logger.warning(
                            "Outbox event DB ID %d broadcast failed (retry %d/%d, next in %.1fs): %s",
                            ev_id,
                            new_retry,
                            max_retries,
                            base_delay + jitter,
                            sanitized_err,
                        )

                    await session.execute(
                        update(OutboxEvent)
                        .where(OutboxEvent.id == ev_id)
                        .values(
                            publication_status=new_status,
                            retry_count=new_retry,
                            claimed_at=None,
                            claimed_by=None,
                            next_retry_at=next_retry,
                            last_error=sanitized_err,
                        )
                    )

                await session.commit()
                self.batches_processed += 1
                self.last_dispatch_at = settle_now
                return len(success_ids)
            except Exception as settle_err:
                await session.rollback()
                logger.error("Outbox status settlement transaction failed: %s", settle_err, exc_info=True)
                return len(success_ids)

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

    async def get_outbox_metrics(self) -> Dict[str, Any]:
        """Returns deep counts across publication_status and oldest pending age."""
        now_utc = datetime.now(timezone.utc)
        metrics: Dict[str, Any] = {
            "pending": 0,
            "claimed": 0,
            "failed": 0,
            "abandoned": 0,
            "published": 0,
            "oldest_pending_age_seconds": None,
        }
        try:
            async with self.session_factory() as session:
                stmt = select(OutboxEvent.publication_status, func.count(OutboxEvent.id)).group_by(OutboxEvent.publication_status)
                res = await session.execute(stmt)
                for status_name, cnt in res.all():
                    key = status_name.lower()
                    if key in metrics:
                        metrics[key] = cnt

                oldest_stmt = (
                    select(OutboxEvent.occurred_at)
                    .where(OutboxEvent.publication_status.in_(["PENDING", "FAILED"]))
                    .order_by(OutboxEvent.occurred_at.asc())
                    .limit(1)
                )
                oldest_res = await session.execute(oldest_stmt)
                oldest_ts = oldest_res.scalar_one_or_none()
                if oldest_ts:
                    if oldest_ts.tzinfo is None:
                        oldest_ts = oldest_ts.replace(tzinfo=timezone.utc)
                    metrics["oldest_pending_age_seconds"] = max(0.0, round((now_utc - oldest_ts).total_seconds(), 2))
        except Exception as exc:
            logger.warning("Could not calculate outbox metrics: %s", exc)
        return metrics

    def get_health_status(self) -> Dict[str, Any]:
        """Returns operational telemetry for health probes and dashboards."""
        return {
            "instance_id": self.instance_id,
            "is_running": self._is_running,
            "events_dispatched": self.events_dispatched,
            "events_failed": self.events_failed,
            "events_abandoned": self.events_abandoned,
            "batches_processed": self.batches_processed,
            "stale_claims_recovered": self.stale_claims_recovered,
            "last_dispatch_at": self.last_dispatch_at.isoformat() if self.last_dispatch_at else None,
        }
