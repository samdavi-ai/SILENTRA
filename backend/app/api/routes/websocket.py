"""
SILENTRA — Authenticated WebSocket Real-Time Telemetry Endpoint

Provides bidirectional real-time event streaming, client-defined subscription filtering,
ping/pong keepalive, and non-blocking backpressure notification.
"""
import asyncio
from datetime import datetime, timezone
import json
from typing import Any, Dict, Optional
import uuid
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query, HTTPException, status

from app.core.logging import get_logger
from app.api.deps_auth import authenticate_token, consume_websocket_ticket, redact_ticket
from app.realtime.broadcaster import broadcaster
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("routes.websocket")
router = APIRouter(tags=["Real-Time Streaming"])


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    ticket: Optional[str] = Query(default=None),
    token: Optional[str] = Query(default=None),
):
    """
    Authenticated WebSocket streaming endpoint.
    
    Accepts single-use ticket (?ticket=...), query parameter (?token=...), or Authorization header.
    Supports subscription management (subscribe/unsubscribe filters) and ping/pong.
    """
    # 1. Authenticate connection: Check single-use ticket first if provided
    if ticket:
        operator = consume_websocket_ticket(ticket, expected_purpose="ws")
        if not operator:
            logger.warning("WebSocket ticket rejected or expired: %s", redact_ticket(ticket))
            await websocket.close(code=4001, reason="Invalid or expired ticket")
            return
    else:
        auth_header = websocket.headers.get("authorization")
        raw_token = token
        if not raw_token and auth_header:
            raw_token = auth_header

        try:
            operator = authenticate_token(raw_token)
        except HTTPException as exc:
            logger.warning("WebSocket authentication rejected: %s", exc.detail)
            await websocket.close(code=4001, reason="Unauthorized")
            return
        except Exception as exc:
            logger.error("WebSocket auth unexpected error: %s", exc)
            await websocket.close(code=4001, reason="Authentication failed")
            return

    await websocket.accept()
    client_id = str(uuid.uuid4())
    queue = await broadcaster.register(client_id, is_sse=False)

    try:
        # Send initial connection ACK
        await websocket.send_json({
            "type": "connected",
            "client_id": client_id,
            "operator": operator.operator_name,
            "server_time": datetime.now(timezone.utc).isoformat(),
        })

        async def reader_loop():
            """Handles client commands (subscribe, unsubscribe, ping)."""
            try:
                while True:
                    data = await websocket.receive_json()
                    action = data.get("action") or data.get("type")
                    if action == "ping":
                        await websocket.send_json({
                            "type": "pong",
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        })
                    elif action == "subscribe":
                        filters = data.get("filters", {})
                        await broadcaster.update_subscription(client_id, filters)
                        await websocket.send_json({
                            "type": "subscription_ack",
                            "filters": filters,
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        })
                    elif action == "unsubscribe":
                        await broadcaster.update_subscription(client_id, {
                            "event_types": None,
                            "floor_id": None,
                            "zone_id": None,
                            "seat_id": None,
                            "device_code": None,
                        })
                        await websocket.send_json({
                            "type": "subscription_ack",
                            "filters": {},
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        })
                    else:
                        logger.debug("Unknown websocket action received: %s", action)
            except WebSocketDisconnect:
                pass
            except Exception as exc:
                logger.debug("WebSocket reader loop terminated: %s", exc)

        async def writer_loop():
            """Pushes queued events to the client and alerts on backpressure overflow."""
            try:
                while True:
                    event: RealtimeEventEnvelope = await queue.get()
                    sub = broadcaster.get_client(client_id)
                    if sub and sub.has_overflowed and not sub.resync_notified:
                        sub.resync_notified = True
                        resync_envelope = RealtimeEventEnvelope(
                            event_id=f"resync-{uuid.uuid4().hex[:8]}",
                            event_type="control.resync_required",
                            schema_version="1.0.0",
                            entity_type="control",
                            entity_id=client_id,
                            occurred_at=datetime.now(timezone.utc),
                            payload={
                                "reason": "QUEUE_OVERFLOW_BACKPRESSURE",
                                "dropped_count": sub.messages_dropped,
                                "action": "RESYNC_RECOMMENDED",
                            },
                            data_origin="DERIVED",
                        )
                        await websocket.send_text(resync_envelope.model_dump_json())
                    await websocket.send_text(event.model_dump_json())
            except WebSocketDisconnect:
                pass
            except Exception as exc:
                logger.debug("WebSocket writer loop terminated: %s", exc)

        reader_task = asyncio.create_task(reader_loop())
        writer_task = asyncio.create_task(writer_loop())

        done, pending = await asyncio.wait(
            [reader_task, writer_task],
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()

    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected: %s", client_id)
    except Exception as exc:
        logger.warning("WebSocket connection terminated with error: %s", exc)
    finally:
        await broadcaster.unregister(client_id)
