"""
SILENTRA — Real-Time Shared Broadcast Transport & Multi-Instance Pub/Sub

Provides pluggable cross-process event broadcasting across multiple FastAPI worker
processes. Defines an abstract BroadcastTransport interface and concrete adapters:
1. InMemoryBroadcastTransport: Lightweight intra-process delivery for single instances & tests.
2. MqttBroadcastTransport: Cross-process message dissemination via Mosquitto on an isolated
   internal broadcast topic (silentra/internal/realtime/broadcast).
"""
from abc import ABC, abstractmethod
import asyncio
from datetime import datetime, timezone
import json
from typing import Any, Awaitable, Callable, Dict, Optional
import uuid

from app.core.config import settings
from app.core.logging import get_logger
from app.schemas.realtime_events import RealtimeEventEnvelope

logger = get_logger("realtime.transport")

# Strictly isolated internal broadcast topic (separated from device telemetry namespace)
INTERNAL_BROADCAST_TOPIC = "silentra/internal/realtime/broadcast"


class BroadcastTransport(ABC):
    """
    Abstract interface for cross-worker realtime event broadcasting.
    Implementations must be non-blocking and guarantee best-effort live delivery.
    """
    @abstractmethod
    async def start(self) -> None:
        """Starts background consumers or connection loops."""
        pass

    @abstractmethod
    async def stop(self) -> None:
        """Stops background consumers gracefully."""
        pass

    @abstractmethod
    async def broadcast(self, envelope: RealtimeEventEnvelope) -> int:
        """Publishes an event to the shared transport fabric."""
        pass

    @abstractmethod
    def set_listener(self, callback: Callable[[RealtimeEventEnvelope], Awaitable[None]]) -> None:
        """Registers the callback invoked when an event arrives from other instances."""
        pass

    @abstractmethod
    def get_health(self) -> Dict[str, Any]:
        """Returns transport connectivity and transmission metrics."""
        pass


class InMemoryBroadcastTransport(BroadcastTransport):
    """
    In-memory loopback transport for single-instance, development, and test environments.
    Directly delegates broadcast calls to the registered listener.
    """
    def __init__(self, instance_id: Optional[str] = None):
        self.instance_id = instance_id or f"inmem-{uuid.uuid4().hex[:8]}"
        self._listener: Optional[Callable[[RealtimeEventEnvelope], Awaitable[None]]] = None
        self._is_running = False
        self.messages_sent: int = 0
        self.messages_received: int = 0

    async def start(self) -> None:
        self._is_running = True
        logger.debug("InMemoryBroadcastTransport started for instance %s", self.instance_id)

    async def stop(self) -> None:
        self._is_running = False
        logger.debug("InMemoryBroadcastTransport stopped for instance %s", self.instance_id)

    def set_listener(self, callback: Callable[[RealtimeEventEnvelope], Awaitable[None]]) -> None:
        self._listener = callback

    async def broadcast(self, envelope: RealtimeEventEnvelope) -> int:
        if not self._is_running:
            return 0
        self.messages_sent += 1
        # In-memory single-process mode: listener is not called for self-messages
        # because local clients are already reached by broadcaster.broadcast()
        return 1

    def get_health(self) -> Dict[str, Any]:
        return {
            "transport_type": "in_memory",
            "instance_id": self.instance_id,
            "connected": self._is_running,
            "messages_sent": self.messages_sent,
            "messages_received": self.messages_received,
        }


class MqttBroadcastTransport(BroadcastTransport):
    """
    Production-ready multi-instance broadcast transport utilizing Mosquitto broker.
    Publishes and subscribes on 'silentra/internal/realtime/broadcast'.
    Includes source instance tagging to prevent self-echo loops.
    """
    def __init__(
        self,
        instance_id: Optional[str] = None,
        host: Optional[str] = None,
        port: Optional[int] = None,
        topic: str = INTERNAL_BROADCAST_TOPIC,
    ):
        self.instance_id = instance_id or f"worker-{uuid.uuid4().hex[:8]}"
        self.host = host or settings.MQTT_BROKER_HOST
        self.port = port or settings.MQTT_BROKER_PORT
        self.topic = topic
        self._listener: Optional[Callable[[RealtimeEventEnvelope], Awaitable[None]]] = None
        self._is_running = False
        self._task: Optional[asyncio.Task] = None
        self._client: Any = None
        self.messages_sent: int = 0
        self.messages_received: int = 0
        self.is_connected = False
        self.last_error: Optional[str] = None

    def set_listener(self, callback: Callable[[RealtimeEventEnvelope], Awaitable[None]]) -> None:
        self._listener = callback

    async def start(self) -> None:
        if self._is_running:
            return
        self._is_running = True
        self._task = asyncio.create_task(self._subscriber_loop(), name=f"mqtt_transport_{self.instance_id}")
        logger.info(
            "MqttBroadcastTransport starting (instance_id=%s, broker=%s:%d, topic=%s)",
            self.instance_id,
            self.host,
            self.port,
            self.topic,
        )

    async def stop(self) -> None:
        self._is_running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        self.is_connected = False
        logger.info("MqttBroadcastTransport stopped for instance %s", self.instance_id)

    async def _subscriber_loop(self) -> None:
        """Background loop subscribing to shared internal broadcast topic."""
        while self._is_running:
            try:
                import aiomqtt
                client_id = f"silentra-rt-{self.instance_id}"
                async with aiomqtt.Client(
                    hostname=self.host,
                    port=self.port,
                    identifier=client_id,
                    timeout=5.0,
                ) as client:
                    self._client = client
                    self.is_connected = True
                    self.last_error = None
                    await client.subscribe(self.topic, qos=0)
                    logger.info("MqttBroadcastTransport subscribed to %s", self.topic)

                    async for message in client.messages:
                        if not self._is_running:
                            break
                        try:
                            raw_payload = message.payload.decode("utf-8")
                            data = json.loads(raw_payload)
                            source_instance = data.get("source_instance")
                            # Deduplicate / drop self-echo
                            if source_instance == self.instance_id:
                                continue

                            envelope_data = data.get("envelope")
                            if envelope_data and self._listener:
                                envelope = RealtimeEventEnvelope.model_validate(envelope_data)
                                self.messages_received += 1
                                await self._listener(envelope)
                        except Exception as msg_err:
                            logger.warning("Error processing transport message: %s", msg_err)

            except asyncio.CancelledError:
                break
            except Exception as exc:
                self.is_connected = False
                self.last_error = str(exc)
                logger.debug("MqttBroadcastTransport disconnected or unreachable (%s). Reconnecting in 3s...", exc)
                await asyncio.sleep(3.0)

    async def broadcast(self, envelope: RealtimeEventEnvelope) -> int:
        """Publishes an event to the shared broadcast topic."""
        self.messages_sent += 1
        if not self.is_connected or not self._client:
            # If transport is offline, best-effort live broadcast continues locally
            return 0

        try:
            payload = {
                "source_instance": self.instance_id,
                "sent_at": datetime.now(timezone.utc).isoformat(),
                "envelope": envelope.model_dump(mode="json"),
            }
            raw = json.dumps(payload)
            await self._client.publish(self.topic, payload=raw, qos=0)
            return 1
        except Exception as exc:
            self.last_error = str(exc)
            logger.warning("Failed to publish to MQTT broadcast transport: %s", exc)
            return 0

    def get_health(self) -> Dict[str, Any]:
        return {
            "transport_type": "mqtt",
            "instance_id": self.instance_id,
            "topic": self.topic,
            "connected": self.is_connected,
            "messages_sent": self.messages_sent,
            "messages_received": self.messages_received,
            "last_error": self.last_error,
        }
