"""
SILENTRA — Server-Sent Events (SSE) Real-Time Telemetry Stream

Provides unidirectional HTTP event streaming with race-free pre-registration,
Last-Event-ID replay cursor recovery, unknown/expired cursor resync signaling,
subscription filtering, and heartbeat keepalive comments.
"""
import asyncio
from datetime import datetime, timezone
import json
from typing import Any, AsyncGenerator, Dict, List, Optional, Set
import uuid
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.api.deps import get_db
from app.api.deps_auth import authenticate_token, consume_websocket_ticket, redact_ticket
from app.models.outbox import OutboxEvent
from app.realtime.broadcaster import broadcaster
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("routes.sse")
router = APIRouter(tags=["Real-Time Streaming"])


@router.get("/events/stream", summary="Server-Sent Events Telemetry Stream")
async def sse_event_stream(
    request: Request,
    ticket: Optional[str] = Query(default=None),
    token: Optional[str] = Query(default=None),
    authorization: Optional[str] = Header(default=None),
    last_event_id_header: Optional[str] = Header(default=None, alias="Last-Event-ID"),
    last_event_id_query: Optional[str] = Query(default=None, alias="last_event_id"),
    event_types: Optional[str] = Query(default=None, description="Comma-separated event types filter"),
    floor_id: Optional[str] = Query(default=None),
    zone_id: Optional[str] = Query(default=None),
    seat_id: Optional[str] = Query(default=None),
    device_code: Optional[str] = Query(default=None),
    limit: Optional[int] = Query(default=None, description="Optional max events limit before closing stream"),
    db: AsyncSession = Depends(get_db),
):
    """
    Server-Sent Events endpoint delivering real-time telemetry updates.
    
    Features:
    - Ticket authentication via ?ticket= (purpose-bound to 'sse') or Bearer token.
    - Race-free replay recovery: pre-registers client queue before historical catch-up query.
    - Explicit resync signaling: emits 'silentra.resync_required' when Last-Event-ID is invalid or expired.
    - Subscription filtering by event_types, floor_id, zone_id, seat_id, and device_code.
    - Periodic heartbeat ping comments (: ping) to maintain firewall/proxy traversal.
    """
    if ticket:
        operator = consume_websocket_ticket(ticket, expected_purpose="sse")
        if not operator:
            logger.warning("SSE ticket rejected or expired: %s", redact_ticket(ticket))
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={"code": "INVALID_TICKET", "message": "Ticket is invalid or expired for SSE streaming"},
                headers={"WWW-Authenticate": "Bearer"},
            )
    else:
        raw_token = token or authorization
        operator = authenticate_token(raw_token)

    last_event_id = last_event_id_header or last_event_id_query

    # Build filters dictionary
    parsed_types = [t.strip() for t in event_types.split(",") if t.strip()] if event_types else None
    filters: Dict[str, Any] = {
        "event_types": parsed_types,
        "floor_id": floor_id,
        "zone_id": zone_id,
        "seat_id": seat_id,
        "device_code": device_code,
    }

    client_id = str(uuid.uuid4())

    async def event_generator() -> AsyncGenerator[str, None]:
        yielded_events = 0
        replayed_event_ids: Set[str] = set()

        # STEP 1: Pre-register client queue BEFORE querying replay window.
        # This eliminates the race condition where events published during replay query are lost.
        queue = await broadcaster.register(client_id, is_sse=True, filters=filters)

        try:
            # Initial comment frame to establish streaming connection immediately
            yield ": connected\n\n"

            # STEP 2: Replay Recovery (if Last-Event-ID supplied)
            if last_event_id:
                try:
                    ref_stmt = select(OutboxEvent.occurred_at).where(OutboxEvent.event_id == last_event_id)
                    ref_res = await db.execute(ref_stmt)
                    ref_ts = ref_res.scalar_one_or_none()

                    if ref_ts is None:
                        # Cursor is unknown or expired: emit explicit resync event so client triggers REST snapshot
                        logger.warning("SSE Last-Event-ID '%s' is expired or unknown. Emitting resync signal.", last_event_id)
                        resync_payload = {
                            "event": "silentra.resync_required",
                            "reason": "CURSOR_EXPIRED_OR_UNKNOWN",
                            "requested_cursor": last_event_id,
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        }
                        yield f"event: silentra.resync_required\ndata: {json.dumps(resync_payload)}\n\n"
                    else:
                        replay_stmt = (
                            select(OutboxEvent)
                            .where(
                                OutboxEvent.occurred_at >= ref_ts,
                                OutboxEvent.event_id != last_event_id,
                            )
                            .order_by(OutboxEvent.occurred_at.asc())
                            .limit(100)
                        )
                        replay_res = await db.execute(replay_stmt)
                        replayed_events = list(replay_res.scalars().all())

                        for rev in replayed_events:
                            replayed_event_ids.add(rev.event_id)
                            envelope = RealtimeEventEnvelope(
                                event_id=rev.event_id,
                                event_type=rev.event_type,
                                schema_version=rev.schema_version,
                                entity_type=rev.entity_type,
                                entity_id=rev.entity_id,
                                occurred_at=rev.occurred_at,
                                payload=rev.payload,
                                correlation_id=rev.correlation_id,
                                data_origin=rev.data_origin,
                            )
                            yield envelope.to_sse_event()
                            yielded_events += 1
                            if limit is not None and yielded_events >= limit:
                                return
                except Exception as replay_err:
                    logger.warning("Error replaying outbox events for Last-Event-ID '%s': %s", last_event_id, replay_err)

            # STEP 3: Stream Live Events (Deduplicating any already emitted in replay)
            while True:
                if limit is not None and yielded_events >= limit:
                    break
                try:
                    event: RealtimeEventEnvelope = await asyncio.wait_for(queue.get(), timeout=15.0 if limit is None else 0.5)
                    # Deduplicate against replayed event IDs
                    if event.event_id in replayed_event_ids:
                        continue

                    yield event.to_sse_event()
                    yielded_events += 1
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
                    if limit is not None:
                        break
        except (asyncio.CancelledError, GeneratorExit):
            pass
        finally:
            await broadcaster.unregister(client_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
