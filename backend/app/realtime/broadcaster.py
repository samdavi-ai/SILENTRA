"""
SILENTRA — Real-Time In-Memory Event Broadcaster & Subscription Hub

Manages active WebSocket and SSE client connections, subscription filtering,
bounded queuing, and non-blocking backpressure handling.
Supports pluggable multi-instance BroadcastTransport adapters.
"""
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Set
import uuid

from app.core.logging import get_logger
from app.realtime.transport import BroadcastTransport
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("realtime.broadcaster")


@dataclass
class ClientSubscription:
    """Represents a connected client's queue and subscription filters."""
    client_id: str
    queue: asyncio.Queue
    is_sse: bool = False
    event_types: Optional[Set[str]] = None
    floor_id: Optional[str] = None
    zone_id: Optional[str] = None
    seat_id: Optional[str] = None
    device_code: Optional[str] = None
    min_severity: Optional[str] = None
    connected_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    messages_sent: int = 0
    messages_dropped: int = 0
    has_overflowed: bool = False
    resync_notified: bool = False

    def matches(self, event: RealtimeEventEnvelope) -> bool:
        """Determines whether this client's subscription matches the incoming event."""
        # Control events always bypass filters to ensure delivery to targeted client
        if event.entity_type == "control":
            return event.entity_id == self.client_id or event.entity_id == "*"

        # 1. Event Type filtering
        if self.event_types is not None and event.event_type not in self.event_types:
            return False

        payload = event.payload or {}

        # 2. Floor filter
        if self.floor_id is not None:
            event_floor = payload.get("floor_id")
            if event_floor and str(event_floor) != str(self.floor_id):
                return False

        # 3. Zone filter
        if self.zone_id is not None:
            event_zone = payload.get("zone_id")
            if event_zone and str(event_zone) != str(self.zone_id):
                return False

        # 4. Seat filter
        if self.seat_id is not None:
            event_seat = payload.get("seat_id")
            if event_seat and str(event_seat) != str(self.seat_id):
                return False

        # 5. Device filter
        if self.device_code is not None:
            event_device = payload.get("device_code")
            if event_device and str(event_device) != str(self.device_code):
                return False

        return True


class EventBroadcaster:
    """
    Thread-safe / async-safe pub/sub engine distributing canonical events
    to connected WebSocket and SSE subscribers with bounded queues.
    Optionally federates events across processes using BroadcastTransport.
    """
    def __init__(self, queue_maxsize: int = 256, transport: Optional[BroadcastTransport] = None):
        self._clients: Dict[str, ClientSubscription] = {}
        self._lock = asyncio.Lock()
        self.queue_maxsize = queue_maxsize
        self._total_broadcast_events: int = 0
        self._total_dropped_events: int = 0
        self.transport: Optional[BroadcastTransport] = None
        if transport:
            self.set_transport(transport)

    def set_transport(self, transport: BroadcastTransport) -> None:
        """Configures cross-process broadcast transport adapter."""
        self.transport = transport
        transport.set_listener(self._on_remote_event)
        logger.info("EventBroadcaster configured with transport: %s", type(transport).__name__)

    async def _on_remote_event(self, envelope: RealtimeEventEnvelope) -> None:
        """Callback invoked when an event arrives from another worker via shared transport."""
        await self.broadcast(envelope, publish_to_transport=False)

    async def register(
        self,
        client_id: str,
        is_sse: bool = False,
        filters: Optional[Dict[str, Any]] = None,
    ) -> asyncio.Queue:
        """Registers a new streaming client and returns its bounded delivery queue."""
        queue: asyncio.Queue[RealtimeEventEnvelope] = asyncio.Queue(maxsize=self.queue_maxsize)
        sub = ClientSubscription(
            client_id=client_id,
            queue=queue,
            is_sse=is_sse,
        )
        if filters:
            self._apply_filters(sub, filters)

        async with self._lock:
            self._clients[client_id] = sub

        logger.debug("Registered realtime client '%s' (is_sse=%s)", client_id, is_sse)
        return queue

    async def unregister(self, client_id: str) -> None:
        """Removes a client from active distribution registry."""
        async with self._lock:
            if client_id in self._clients:
                del self._clients[client_id]
                logger.debug("Unregistered realtime client '%s'", client_id)

    async def update_subscription(self, client_id: str, filters: Dict[str, Any]) -> bool:
        """Updates subscription filters for an existing client."""
        async with self._lock:
            sub = self._clients.get(client_id)
            if not sub:
                return False
            self._apply_filters(sub, filters)
            return True

    def _apply_filters(self, sub: ClientSubscription, filters: Dict[str, Any]) -> None:
        """Helper to parse and set filters on a ClientSubscription."""
        if "event_types" in filters:
            raw_types = filters["event_types"]
            if raw_types:
                sub.event_types = set(raw_types) if isinstance(raw_types, (list, set, tuple)) else {str(raw_types)}
            else:
                sub.event_types = None

        if "floor_id" in filters:
            sub.floor_id = str(filters["floor_id"]) if filters["floor_id"] else None
        if "zone_id" in filters:
            sub.zone_id = str(filters["zone_id"]) if filters["zone_id"] else None
        if "seat_id" in filters:
            sub.seat_id = str(filters["seat_id"]) if filters["seat_id"] else None
        if "device_code" in filters:
            sub.device_code = str(filters["device_code"]) if filters["device_code"] else None
        if "min_severity" in filters:
            sub.min_severity = str(filters["min_severity"]) if filters["min_severity"] else None

    def get_client(self, client_id: str) -> Optional[ClientSubscription]:
        """Retrieves client subscription by ID."""
        return self._clients.get(client_id)

    async def broadcast(self, event: RealtimeEventEnvelope, publish_to_transport: bool = True) -> int:
        """
        Dispatches an event to all matching local clients.
        If a client queue is saturated, slides buffer, increments drops, and flags overflow.
        Optionally fans out to shared transport for multi-instance delivery.
        """
        self._total_broadcast_events += 1
        delivered = 0

        async with self._lock:
            clients_snapshot = list(self._clients.values())

        for sub in clients_snapshot:
            if not sub.matches(event):
                continue

            try:
                sub.queue.put_nowait(event)
                sub.messages_sent += 1
                delivered += 1
            except asyncio.QueueFull:
                # Bounded queue backpressure: drop oldest item, queue new item
                try:
                    _ = sub.queue.get_nowait()
                    sub.queue.put_nowait(event)
                    sub.messages_dropped += 1
                    sub.has_overflowed = True
                    self._total_dropped_events += 1
                    delivered += 1
                except Exception as exc:
                    logger.warning("Failed backpressure buffer slide for client '%s': %s", sub.client_id, exc)

        # Cross-worker broadcast delegation
        if publish_to_transport and self.transport:
            try:
                await self.transport.broadcast(event)
            except Exception as trans_err:
                logger.warning("Transport broadcast error: %s", trans_err)

        return delivered

    def get_metrics(self) -> Dict[str, Any]:
        """Returns snapshot of broadcaster health and connection metrics."""
        ws_count = sum(1 for c in self._clients.values() if not c.is_sse)
        sse_count = sum(1 for c in self._clients.values() if c.is_sse)
        overflow_count = sum(1 for c in self._clients.values() if c.has_overflowed)
        transport_metrics = self.transport.get_health() if self.transport else {"transport_type": "none"}
        return {
            "total_clients": len(self._clients),
            "websocket_connections": ws_count,
            "sse_connections": sse_count,
            "events_broadcast": self._total_broadcast_events,
            "events_dropped_backpressure": self._total_dropped_events,
            "active_overflow_clients": overflow_count,
            "transport": transport_metrics,
        }


# Global broadcaster singleton
broadcaster = EventBroadcaster()
