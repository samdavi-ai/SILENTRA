"""
SILENTRA — MQTT Telemetry Ingestion Pipeline & Transaction Coordinator
"""
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone, timedelta
import time
from typing import Any, Dict, Optional
import uuid
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.logging import get_logger
from app.models.device import Device, SensorAssignment
from app.models.event import OccupancyEvent, EntryExitEvent
from app.models.acoustic import NoiseReading
from app.models.outbox import OutboxEvent
from app.models.seat import Seat
from app.models.facility import Floor, Zone
from app.models.telemetry import IngestedMessage, QuarantineMessage
from app.schemas.realtime_events import RealtimeEventType
from app.schemas.enums import (
    AcousticDataOrigin,
    CalibrationStatus,
    DataOrigin,
    DeviceStatus,
    EventSource,
    GateDirection,
    SeatStatus,
)
from app.services.device_provisioning_service import DeviceProvisioningService
from app.repositories.event_repository import OccupancyEventRepository
from app.mqtt.topic_router import (
    parse_telemetry_topic,
    ParsedTopic,
    TelemetryMessageType,
    InvalidTopicError,
)
from app.mqtt.validator import (
    MessageValidator,
    IngestionValidationError,
    OversizedPayloadError,
    MalformedPayloadError,
    UnsupportedSchemaVersionError,
    SchemaValidationError,
    IdentityMismatchError,
    MaliciousCalibrationClaimError,
)
from app.mqtt.authz import (
    verify_device_authorization,
    AuthorizationError,
    UnknownDeviceError,
    RevokedDeviceError,
    UnprovisionedDeviceError,
    UncommissionedDeviceError,
    UnauthorizedTopicError,
)

logger = get_logger("mqtt.pipeline")


class TimestampDriftError(IngestionValidationError):
    """Timestamp is in the future beyond allowable clock drift or excessively stale."""
    pass


@dataclass
class TelemetryMetrics:
    """Internal operational counters and telemetry ingestion health metrics."""
    messages_received: int = 0
    messages_accepted: int = 0
    messages_rejected: int = 0
    duplicates_detected: int = 0
    schema_validation_failures: int = 0
    authorization_failures: int = 0
    persistence_failures: int = 0
    quarantine_count: int = 0
    messages_acknowledged: int = 0
    messages_unacknowledged: int = 0
    backpressure_events: int = 0
    queue_high_water_mark: int = 0
    reconnect_attempts: int = 0
    last_connected_at: Optional[datetime] = None
    last_processed_at: Optional[datetime] = None
    processing_latency_ms: float = 0.0
    _total_latency_ms: float = 0.0

    def record_received(self):
        self.messages_received += 1

    def record_accepted(self, latency_ms: float):
        self.messages_accepted += 1
        self._total_latency_ms += latency_ms
        self.processing_latency_ms = round(self._total_latency_ms / self.messages_accepted, 2)
        self.last_processed_at = datetime.now(timezone.utc)

    def record_rejected(self, reason: str = ""):
        self.messages_rejected += 1
        self.last_processed_at = datetime.now(timezone.utc)

    def record_duplicate(self):
        self.duplicates_detected += 1

    def record_quarantine(self):
        self.quarantine_count += 1

    def record_acknowledged(self):
        self.messages_acknowledged += 1

    def record_unacknowledged(self):
        self.messages_unacknowledged += 1

    def record_backpressure(self):
        self.backpressure_events += 1

    def update_queue_high_water_mark(self, current_depth: int):
        if current_depth > self.queue_high_water_mark:
            self.queue_high_water_mark = current_depth

    def to_dict(self) -> Dict[str, Any]:
        return {
            "messages_received": self.messages_received,
            "messages_accepted": self.messages_accepted,
            "messages_rejected": self.messages_rejected,
            "duplicates_detected": self.duplicates_detected,
            "schema_validation_failures": self.schema_validation_failures,
            "authorization_failures": self.authorization_failures,
            "persistence_failures": self.persistence_failures,
            "quarantine_count": self.quarantine_count,
            "messages_acknowledged": self.messages_acknowledged,
            "messages_unacknowledged": self.messages_unacknowledged,
            "backpressure_events": self.backpressure_events,
            "queue_high_water_mark": self.queue_high_water_mark,
            "reconnect_attempts": self.reconnect_attempts,
            "last_connected_at": self.last_connected_at.isoformat() if self.last_connected_at else None,
            "last_processed_at": self.last_processed_at.isoformat() if self.last_processed_at else None,
            "average_latency_ms": self.processing_latency_ms,
        }


@dataclass(frozen=True)
class IngestionResult:
    """Outcome of processing a single MQTT message."""
    status: str  # ACCEPTED, DUPLICATE, REJECTED, QUARANTINED, FAILED
    message_id: Optional[str] = None
    device_code: Optional[str] = None
    topic: Optional[str] = None
    latency_ms: float = 0.0
    error: Optional[str] = None
    details: Optional[Dict[str, Any]] = None


# Max allowable clock drift: 60s into the future, 24h into the past
MAX_FUTURE_DRIFT = timedelta(seconds=60)
MAX_PAST_DRIFT = timedelta(hours=24)


class TelemetryIngestionPipeline:
    """
    Core MQTT message ingestion pipeline.
    Executes ordered, transactional validation, authorization, and persistence.
    """

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        validator: Optional[MessageValidator] = None,
        provisioning_service: Optional[DeviceProvisioningService] = None,
        metrics: Optional[TelemetryMetrics] = None,
    ):
        self.session_factory = session_factory
        self.validator = validator or MessageValidator()
        self.provisioning_service = provisioning_service
        self.metrics = metrics or TelemetryMetrics()

    async def ingest_message(
        self,
        topic: str,
        raw_payload: bytes,
        qos: int = 1,
    ) -> IngestionResult:
        """
        Executes the complete, ordered message ingestion pipeline:
        1. Metrics receipt recording
        2. Topic parsing
        3. Raw payload & JSON Schema validation
        4. Timestamp drift check
        5. Atomic database transaction:
           - Duplicate / Idempotency check
           - Device & Sensor authorization
           - Domain model action
           - IngestedMessage record persistence
        6. Dead-letter quarantine on unrecoverable validation failure
        """
        start_time = time.perf_counter()
        self.metrics.record_received()

        # Step 1: Topic Parsing
        try:
            parsed_topic = parse_telemetry_topic(topic)
        except InvalidTopicError as exc:
            logger.warning("Invalid topic '%s': %s", topic, exc)
            self.metrics.record_quarantine()
            self.metrics.record_rejected("INVALID_TOPIC")
            await self._quarantine_message(topic, raw_payload, "INVALID_TOPIC", str(exc))
            latency = (time.perf_counter() - start_time) * 1000
            return IngestionResult(
                status="QUARANTINED",
                topic=topic,
                latency_ms=round(latency, 2),
                error=f"Invalid topic: {exc}",
            )

        # Step 2: Payload Validation (Size, UTF-8, JSON, Schema, Anti-spoofing)
        try:
            payload = self.validator.validate_raw(raw_payload, parsed_topic)
        except (OversizedPayloadError, MalformedPayloadError, SchemaValidationError,
                UnsupportedSchemaVersionError, IdentityMismatchError, MaliciousCalibrationClaimError) as exc:
            error_type = type(exc).__name__
            logger.warning("Payload validation failure on topic '%s' [%s]: %s", topic, error_type, exc)
            self.metrics.record_quarantine()
            self.metrics.schema_validation_failures += 1
            self.metrics.record_rejected(error_type)
            await self._quarantine_message(topic, raw_payload, error_type, str(exc))
            latency = (time.perf_counter() - start_time) * 1000
            return IngestionResult(
                status="QUARANTINED",
                topic=topic,
                latency_ms=round(latency, 2),
                error=f"Validation failed: {exc}",
            )
        except Exception as exc:
            logger.error("Unexpected validation exception on topic '%s': %s", topic, exc, exc_info=True)
            self.metrics.record_quarantine()
            self.metrics.record_rejected("UNEXPECTED_VALIDATION_ERROR")
            await self._quarantine_message(topic, raw_payload, "UNEXPECTED_VALIDATION_ERROR", str(exc))
            latency = (time.perf_counter() - start_time) * 1000
            return IngestionResult(
                status="QUARANTINED",
                topic=topic,
                latency_ms=round(latency, 2),
                error=f"Unexpected error: {exc}",
            )

        message_id = payload.get("message_id")
        device_code = payload.get("device_id")
        schema_version = payload.get("schema_version", "1.0.0")
        sequence_number = payload.get("sequence_number")

        # Step 3: Timestamp & Clock Drift Validation
        try:
            raw_ts = payload.get("timestamp")
            if not raw_ts:
                raise TimestampDriftError("Missing required timestamp")
            device_ts = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
            now_utc = datetime.now(timezone.utc)

            if device_ts > (now_utc + MAX_FUTURE_DRIFT):
                raise TimestampDriftError(
                    f"Timestamp is in the future beyond allowable drift: {raw_ts} (server: {now_utc.isoformat()})"
                )
            if device_ts < (now_utc - MAX_PAST_DRIFT):
                raise TimestampDriftError(
                    f"Timestamp is excessively stale (> 24h past): {raw_ts}"
                )
        except (ValueError, TypeError, TimestampDriftError) as exc:
            logger.warning("Timestamp validation failure for device '%s': %s", device_code, exc)
            self.metrics.record_rejected("TIMESTAMP_DRIFT")
            latency = (time.perf_counter() - start_time) * 1000
            return IngestionResult(
                status="REJECTED",
                message_id=message_id,
                device_code=device_code,
                topic=topic,
                latency_ms=round(latency, 2),
                error=f"Timestamp validation failed: {exc}",
            )

        # Step 4: Atomic Database Transaction
        async with self.session_factory() as session:
            try:
                # 4a. Idempotency Check (Check if already processed)
                existing_msg = await session.execute(
                    select(IngestedMessage).where(
                        IngestedMessage.device_code == device_code,
                        IngestedMessage.message_id == message_id,
                    )
                )
                if existing_msg.scalar_one_or_none():
                    self.metrics.record_duplicate()
                    latency = (time.perf_counter() - start_time) * 1000
                    logger.info("Duplicate message detected: device=%s, message_id=%s", device_code, message_id)
                    return IngestionResult(
                        status="DUPLICATE",
                        message_id=message_id,
                        device_code=device_code,
                        topic=topic,
                        latency_ms=round(latency, 2),
                    )

                # 4b. Device Authorization & Lifecycle Verification
                try:
                    device = await verify_device_authorization(
                        session=session,
                        parsed_topic=parsed_topic,
                        payload=payload,
                        provisioning_service=self.provisioning_service,
                    )
                except AuthorizationError as exc:
                    self.metrics.authorization_failures += 1
                    self.metrics.record_rejected("AUTHORIZATION_FAILURE")
                    logger.warning("Authorization rejected for device '%s' on '%s': %s", device_code, topic, exc)
                    # Record rejected message in idempotency log so replay remains rejected
                    ingested_record = IngestedMessage(
                        device_code=device_code,
                        message_id=message_id,
                        topic=topic,
                        schema_version=schema_version,
                        status="REJECTED",
                        rejection_reason=str(exc)[:255],
                        sequence_number=sequence_number,
                        device_timestamp=device_ts,
                        received_at=now_utc,
                        processing_latency_ms=round((time.perf_counter() - start_time) * 1000, 2),
                    )
                    session.add(ingested_record)
                    await session.commit()
                    latency = (time.perf_counter() - start_time) * 1000
                    return IngestionResult(
                        status="REJECTED",
                        message_id=message_id,
                        device_code=device_code,
                        topic=topic,
                        latency_ms=round(latency, 2),
                        error=f"Authorization rejected: {exc}",
                    )

                # 4c. Domain Service Dispatch
                await self._dispatch_domain_action(session, parsed_topic, payload, device, device_ts)

                # 4d. Record IngestedMessage
                ingested_record = IngestedMessage(
                    device_code=device_code,
                    message_id=message_id,
                    topic=topic,
                    schema_version=schema_version,
                    status="ACCEPTED",
                    sequence_number=sequence_number,
                    device_timestamp=device_ts,
                    received_at=now_utc,
                    processing_latency_ms=round((time.perf_counter() - start_time) * 1000, 2),
                )
                session.add(ingested_record)

                # 4e. Commit transaction atomically
                await session.commit()

                latency = (time.perf_counter() - start_time) * 1000
                self.metrics.record_accepted(latency)
                return IngestionResult(
                    status="ACCEPTED",
                    message_id=message_id,
                    device_code=device_code,
                    topic=topic,
                    latency_ms=round(latency, 2),
                )

            except IntegrityError as exc:
                await session.rollback()
                # Unique constraint collision on (device_code, message_id) from concurrent delivery
                self.metrics.record_duplicate()
                latency = (time.perf_counter() - start_time) * 1000
                logger.info("Concurrent duplicate delivery collision for device=%s, message_id=%s", device_code, message_id)
                return IngestionResult(
                    status="DUPLICATE",
                    message_id=message_id,
                    device_code=device_code,
                    topic=topic,
                    latency_ms=round(latency, 2),
                )
            except Exception as exc:
                await session.rollback()
                self.metrics.persistence_failures += 1
                self.metrics.record_rejected("PERSISTENCE_FAILURE")
                logger.error("Database persistence transaction failure for topic '%s': %s", topic, exc, exc_info=True)
                latency = (time.perf_counter() - start_time) * 1000
                return IngestionResult(
                    status="FAILED",
                    message_id=message_id,
                    device_code=device_code,
                    topic=topic,
                    latency_ms=round(latency, 2),
                    error=f"Database transaction failure: {exc}",
                )

    async def _dispatch_domain_action(
        self,
        session: AsyncSession,
        parsed_topic: ParsedTopic,
        payload: Dict[str, Any],
        device: Device,
        device_ts: datetime,
    ):
        """Dispatches verified payload to respective domain repositories."""
        msg_type = parsed_topic.message_type

        if msg_type == TelemetryMessageType.SEAT_OCCUPANCY:
            seat_code = parsed_topic.entity_id
            seat = getattr(device, "_resolved_target", None)
            if not isinstance(seat, Seat) or getattr(seat, "seat_code", None) != seat_code:
                seat_res = await session.execute(select(Seat).where(Seat.seat_code == seat_code))
                seat = seat_res.scalar_one_or_none()
            if not seat:
                return

            occ_repo = OccupancyEventRepository(session)
            latest = await occ_repo.get_latest_by_seat(seat.id)

            is_occupied = payload["is_occupied"]
            new_status_str = "OCCUPIED" if is_occupied else "AVAILABLE"
            prev_status_str = seat.status.value

            # Check for out-of-order event: stale transitions must not overwrite current state
            is_out_of_order = False
            if latest and latest.event_timestamp:
                latest_ts = latest.event_timestamp if latest.event_timestamp.tzinfo else latest.event_timestamp.replace(tzinfo=timezone.utc)
                norm_device_ts = device_ts if device_ts.tzinfo else device_ts.replace(tzinfo=timezone.utc)
                is_out_of_order = norm_device_ts <= latest_ts

            if not is_out_of_order:
                seat.status = SeatStatus.OCCUPIED if is_occupied else SeatStatus.AVAILABLE
                seat.data_origin = DataOrigin.HARDWARE
                seat.is_monitored_by_hardware = True

            # Record event in audit trail
            occ_event = OccupancyEvent(
                seat_id=seat.id,
                previous_status=prev_status_str,
                new_status=new_status_str,
                duration_seconds=payload.get("debounce_duration_ms", 0) // 1000,
                event_source=EventSource.HARDWARE,
                event_timestamp=device_ts,
            )
            session.add(occ_event)

            # Stage transactional outbox event
            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.SEAT_OCCUPANCY_CHANGED.value,
                schema_version="1.0.0",
                entity_type="seat",
                entity_id=str(seat.id),
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "seat_id": str(seat.id),
                    "seat_code": seat.seat_code,
                    "floor_id": str(seat.floor_id) if seat.floor_id else None,
                    "zone_id": str(seat.zone_id) if seat.zone_id else None,
                    "previous_status": prev_status_str,
                    "new_status": new_status_str,
                    "is_occupied": is_occupied,
                    "changed_at": device_ts.isoformat(),
                    "confidence": 1.0,
                    "duration_seconds": payload.get("debounce_duration_ms", 0) // 1000,
                    "source": "HARDWARE",
                    "device_code": device.device_code,
                },
                correlation_id=payload.get("message_id"),
                data_origin=DataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

        elif msg_type == TelemetryMessageType.ENTRY_EXIT:
            floor_number = payload["floor_number"]
            floor_res = await session.execute(select(Floor).where(Floor.floor_number == floor_number))
            floor = floor_res.scalar_one_or_none()
            if not floor:
                return

            entry_exit = EntryExitEvent(
                floor_id=floor.id,
                gate_identifier=payload["gate_id"],
                direction=GateDirection(payload["direction"]),
                sensor_channel=f"BEAM_SEQ_{len(payload.get('beam_sequence', []))}",
                event_source=EventSource.HARDWARE,
                event_timestamp=device_ts,
            )
            session.add(entry_exit)

            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.GATE_PASSAGE_RECORDED.value,
                schema_version="1.0.0",
                entity_type="gate",
                entity_id=str(payload["gate_id"]),
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "gate_id": str(payload["gate_id"]),
                    "floor_id": str(floor.id),
                    "floor_number": floor.floor_number,
                    "direction": payload["direction"],
                    "sensor_channel": f"BEAM_SEQ_{len(payload.get('beam_sequence', []))}",
                    "timestamp": device_ts.isoformat(),
                },
                correlation_id=payload.get("message_id"),
                data_origin=DataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

        elif msg_type == TelemetryMessageType.ACOUSTIC_SAMPLE:
            zone_code = parsed_topic.entity_id
            zone = getattr(device, "_resolved_target", None)
            if not isinstance(zone, Zone) or getattr(zone, "zone_code", None) != zone_code:
                zone_res = await session.execute(select(Zone).where(Zone.zone_code == zone_code))
                zone = zone_res.scalar_one_or_none()
            if not zone:
                return

            # Physical INMP441 is UNCALIBRATED. It NEVER asserts verified SPL or creates heatmap SPL
            reading = NoiseReading(
                zone_id=zone.id,
                floor_id=zone.floor_id,
                device_id=device.id,
                data_origin=AcousticDataOrigin.HARDWARE,
                calibration_status=CalibrationStatus.UNCALIBRATED,
                is_verified_spl=False,
                raw_amplitude=payload.get("raw_digital_rms"),
                peak_decibel=payload.get("raw_digital_peak"),
                measured_db=None,  # Partitioned: raw microphone amplitude is never conflated with calibrated SPL
                estimated_db=None,
                recorded_at=device_ts,
                notes=f"Physical INMP441 raw sample {payload.get('sample_window_ms')}ms (standby)",
            )
            session.add(reading)

            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.ACOUSTIC_SAMPLE_RECEIVED.value,
                schema_version="1.0.0",
                entity_type="zone",
                entity_id=str(zone.zone_code),
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "zone_id": str(zone.id),
                    "zone_code": zone.zone_code,
                    "floor_id": str(zone.floor_id) if zone.floor_id else None,
                    "device_code": device.device_code,
                    "raw_amplitude": payload.get("raw_digital_rms"),
                    "peak_decibel": payload.get("raw_digital_peak"),
                    "is_verified_spl": False,
                    "calibration_status": "UNCALIBRATED",
                    "sample_window_ms": payload.get("sample_window_ms", 1000),
                    "timestamp": device_ts.isoformat(),
                },
                correlation_id=payload.get("message_id"),
                data_origin=AcousticDataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

        elif msg_type == TelemetryMessageType.DEVICE_HEARTBEAT:
            # Update device live telemetry (only if commissioned)
            device.last_seen_at = datetime.now(timezone.utc)
            device.wifi_rssi_dbm = payload.get("wifi_rssi_dbm")
            device.free_heap_bytes = payload.get("free_heap_bytes")
            device.uptime_seconds = payload.get("uptime_seconds")
            device.status = DeviceStatus.ONLINE

            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.DEVICE_HEARTBEAT_RECEIVED.value,
                schema_version="1.0.0",
                entity_type="device",
                entity_id=device.device_code,
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "device_code": device.device_code,
                    "wifi_rssi_dbm": payload.get("wifi_rssi_dbm"),
                    "free_heap_bytes": payload.get("free_heap_bytes"),
                    "uptime_seconds": payload.get("uptime_seconds"),
                    "battery_pct": payload.get("battery_pct"),
                    "timestamp": device_ts.isoformat(),
                },
                correlation_id=payload.get("message_id"),
                data_origin=DataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

        elif msg_type == TelemetryMessageType.DEVICE_AVAILABILITY:
            prev_status = device.status.value
            status_str = payload.get("status")
            if status_str == "OFFLINE":
                # LWT disconnection: sets status to OFFLINE (does NOT revoke commissioning)
                device.status = DeviceStatus.OFFLINE
            elif status_str == "ONLINE":
                device.status = DeviceStatus.ONLINE
                device.last_seen_at = datetime.now(timezone.utc)

            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.DEVICE_AVAILABILITY_CHANGED.value,
                schema_version="1.0.0",
                entity_type="device",
                entity_id=device.device_code,
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "device_code": device.device_code,
                    "previous_status": prev_status,
                    "new_status": device.status.value,
                    "status_reason": payload.get("reason", "LWT_DISCONNECT" if device.status.value == "OFFLINE" else "CONNECTED"),
                    "timestamp": device_ts.isoformat(),
                },
                correlation_id=payload.get("message_id"),
                data_origin=DataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

        elif msg_type == TelemetryMessageType.DEVICE_DIAGNOSTICS:
            prev_status = device.status.value
            severity = payload.get("severity")
            if severity in ("ERROR", "CRITICAL"):
                device.status = DeviceStatus.DEGRADED

            outbox_event = OutboxEvent(
                event_id=str(uuid.uuid4()),
                event_type=RealtimeEventType.DEVICE_STATUS_CHANGED.value,
                schema_version="1.0.0",
                entity_type="device",
                entity_id=device.device_code,
                occurred_at=device_ts,
                publication_status="PENDING",
                payload={
                    "device_code": device.device_code,
                    "previous_status": prev_status,
                    "new_status": device.status.value,
                    "severity": severity,
                    "error_code": payload.get("error_code"),
                    "message": payload.get("message"),
                    "timestamp": device_ts.isoformat(),
                },
                correlation_id=payload.get("message_id"),
                data_origin=DataOrigin.HARDWARE.value,
            )
            session.add(outbox_event)

    async def _quarantine_message(
        self,
        topic: str,
        raw_payload: bytes,
        rejection_reason: str,
        error_details: str,
    ):
        """Durable dead-letter quarantine for malformed or poison-pill messages."""
        try:
            preview = raw_payload[:512].decode("utf-8", errors="replace")
        except Exception:
            preview = "<non-decodable bytes>"

        try:
            async with self.session_factory() as session:
                quarantine = QuarantineMessage(
                    topic=topic,
                    payload_preview=preview,
                    rejection_reason=rejection_reason[:255],
                    error_details=error_details[:1024] if error_details else None,
                    received_at=datetime.now(timezone.utc),
                )
                session.add(quarantine)
                await session.commit()
        except Exception as exc:
            logger.error("Failed to persist quarantine record for topic '%s': %s", topic, exc)
