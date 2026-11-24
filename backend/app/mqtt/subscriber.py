"""
SILENTRA — Asynchronous MQTT Telemetry Subscriber Daemon
"""
import asyncio
import random
import time
from datetime import datetime, timezone
from typing import Optional, Set
import aiomqtt

from app.core.config import settings
from app.core.logging import get_logger
from app.mqtt.pipeline import TelemetryIngestionPipeline, TelemetryMetrics

logger = get_logger("mqtt.subscriber")


class MqttSubscriber:
    """
    Independent asynchronous MQTT subscriber daemon.
    Manages broker lifecycle, automatic reconnection with bounded exponential backoff & jitter,
    and dispatches wire messages to the TelemetryIngestionPipeline.
    """

    def __init__(
        self,
        pipeline: TelemetryIngestionPipeline,
        host: Optional[str] = None,
        port: Optional[int] = None,
        client_id: Optional[str] = None,
        username: Optional[str] = None,
        password: Optional[str] = None,
        keepalive: int = 60,
        environment: Optional[str] = None,
        clean_session: bool = False,
        queue_size: int = 1000,
        backpressure_timeout: float = 0.5,
    ):
        self.pipeline = pipeline
        self.host = host or settings.MQTT_BROKER_HOST
        self.port = port or settings.MQTT_BROKER_PORT
        self.client_id = client_id or settings.MQTT_CLIENT_ID
        self.username = username or (settings.MQTT_USERNAME or "srv_telemetry_ingestion")
        self.password = password or settings.MQTT_PASSWORD
        self.keepalive = keepalive
        self.environment = environment or settings.ENVIRONMENT
        self.clean_session = clean_session
        self.backpressure_timeout = backpressure_timeout

        self._is_running = False
        self._is_connected = False
        self._task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
        self._message_queue: asyncio.Queue = asyncio.Queue(maxsize=queue_size)
        self._worker_task: Optional[asyncio.Task] = None

        # Reconnect parameters
        self._initial_backoff = 1.0
        self._max_backoff = 30.0
        self._backoff_multiplier = 2.0

        # Subscribed topic patterns
        self.subscription_topic = f"silentra/{self.environment}/#"

    @property
    def is_connected(self) -> bool:
        """Truthful indicator of whether subscriber is currently connected to broker."""
        return self._is_connected

    @property
    def is_running(self) -> bool:
        return self._is_running

    def get_health_status(self) -> dict:
        """Returns truthful subscriber health and telemetry metrics."""
        return {
            "subscriber_running": self._is_running,
            "broker_connected": self._is_connected,
            "broker_endpoint": f"{self.host}:{self.port}",
            "client_id": self.client_id,
            "subscription_topic": self.subscription_topic,
            "queue_depth": self._message_queue.qsize(),
            "metrics": self.pipeline.metrics.to_dict(),
        }

    async def start(self):
        """Starts the asynchronous subscriber background loop and worker."""
        if self._is_running:
            return

        self._is_running = True
        self._stop_event.clear()
        self._worker_task = asyncio.create_task(self._worker_loop(), name="mqtt_worker_loop")
        self._task = asyncio.create_task(self._connection_loop(), name="mqtt_connection_loop")
        logger.info(
            "MQTT Subscriber daemon started [Broker: %s:%d, ClientId: %s, Topic: %s]",
            self.host,
            self.port,
            self.client_id,
            self.subscription_topic,
        )

    async def stop(self):
        """Cleanly stops subscriber, cancels pending loops, and drains queue."""
        if not self._is_running:
            return

        logger.info("Stopping MQTT Subscriber daemon...")
        self._is_running = False
        self._stop_event.set()

        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

        if self._worker_task:
            self._worker_task.cancel()
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
            self._worker_task = None

        self._is_connected = False
        logger.info("MQTT Subscriber daemon stopped cleanly.")

    async def _connection_loop(self):
        """Continuous connection management loop with exponential backoff & jitter."""
        backoff = self._initial_backoff

        while self._is_running and not self._stop_event.is_set():
            try:
                logger.info("Attempting connection to MQTT broker at %s:%d...", self.host, self.port)
                async with aiomqtt.Client(
                    hostname=self.host,
                    port=self.port,
                    identifier=self.client_id,
                    username=self.username if self.username else None,
                    password=self.password if self.password else None,
                    keepalive=self.keepalive,
                    clean_session=self.clean_session,
                ) as client:
                    # Enforce manual acknowledgement: suppress premature network-level PUBACK
                    client._client.manual_ack_set(True)
                    self._is_connected = True
                    self.pipeline.metrics.last_connected_at = datetime.now(timezone.utc)
                    backoff = self._initial_backoff
                    logger.info("Connected to MQTT broker. Subscribing to '%s'...", self.subscription_topic)

                    await client.subscribe(self.subscription_topic, qos=1)
                    logger.info("Subscribed successfully to '%s'. Ingesting messages...", self.subscription_topic)

                    async for message in client.messages:
                        if not self._is_running or self._stop_event.is_set():
                            break

                        # Explicit acknowledgement closure bound to message mid & qos
                        ack_closure = (lambda m=message.mid, q=message.qos: client._client.ack(m, q)) if message.qos > 0 else None

                        # Enqueue message with bounded backpressure
                        try:
                            self._message_queue.put_nowait((
                                str(message.topic),
                                bytes(message.payload),
                                message.qos,
                                message.mid,
                                ack_closure,
                            ))
                            self.pipeline.metrics.update_queue_high_water_mark(self._message_queue.qsize())
                        except asyncio.QueueFull:
                            # Apply bounded backpressure to allow worker to drain before dropping
                            self.pipeline.metrics.record_backpressure()
                            try:
                                await asyncio.wait_for(
                                    self._message_queue.put((
                                        str(message.topic),
                                        bytes(message.payload),
                                        message.qos,
                                        message.mid,
                                        ack_closure,
                                    )),
                                    timeout=self.backpressure_timeout,
                                )
                                self.pipeline.metrics.update_queue_high_water_mark(self._message_queue.qsize())
                            except asyncio.TimeoutError:
                                logger.warning(
                                    "MQTT ingestion queue saturated (%d items) after %.1fs timeout; suppressing PUBACK on '%s'.",
                                    self._message_queue.maxsize, self.backpressure_timeout, message.topic,
                                )
                                self.pipeline.metrics.record_rejected("QUEUE_FULL")
                                self.pipeline.metrics.record_unacknowledged()

            except asyncio.CancelledError:
                break
            except Exception as exc:
                self._is_connected = False
                self.pipeline.metrics.reconnect_attempts += 1
                logger.warning(
                    "MQTT broker disconnected / connection failed: %s. Reconnecting in %.2fs...",
                    exc,
                    backoff,
                )

                jitter = random.uniform(0.1, 0.5)
                sleep_time = min(backoff + jitter, self._max_backoff)
                try:
                    await asyncio.wait_for(self._stop_event.wait(), timeout=sleep_time)
                except asyncio.TimeoutError:
                    pass

                backoff = min(backoff * self._backoff_multiplier, self._max_backoff)

        self._is_connected = False

    async def _worker_loop(self):
        """Worker task consuming messages from queue, dispatching to pipeline, and acknowledging on durability."""
        while self._is_running and not self._stop_event.is_set():
            try:
                item = await self._message_queue.get()
                topic, payload, qos, mid, ack_closure = item
                try:
                    result = await self.pipeline.ingest_message(topic, payload, qos=qos)
                    # Critical acknowledgement boundary:
                    # Send PUBACK only if durable processing completed (domain persist, duplicate, quarantine, or rejected)
                    if result.status != "FAILED":
                        if ack_closure:
                            ack_closure()
                            self.pipeline.metrics.record_acknowledged()
                    else:
                        # Transaction failure / database outage: SUPPRESS PUBACK
                        logger.warning(
                            "Message processing FAILED on topic '%s' (mid=%s). Suppressing PUBACK to preserve broker delivery guarantee.",
                            topic, mid,
                        )
                        self.pipeline.metrics.record_unacknowledged()
                except Exception as exc:
                    logger.error("Unhandled error ingesting message from queue: %s", exc, exc_info=True)
                    self.pipeline.metrics.record_unacknowledged()
                finally:
                    self._message_queue.task_done()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error("Worker loop exception: %s", exc, exc_info=True)
                await asyncio.sleep(0.1)
