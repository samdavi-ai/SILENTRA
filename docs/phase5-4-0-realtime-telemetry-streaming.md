# SILENTRA — PHASE 5.4.0: REAL-TIME TELEMETRY STREAMING ARCHITECTURE & BACKEND IMPLEMENTATION

## 1. Executive Summary

Phase 5.4.0 delivers the production-grade real-time event streaming foundation for the **SILENTRA Smart Library Intelligence & Monitoring System**. Building directly on the transactional idempotency and QoS 1 MQTT ingestion pipelines established in Phases 5.3.0–5.3.4, this release implements:
- **Transactional Outbox Pattern**: Staging canonical domain events within the exact same database transaction as entity mutations, eliminating phantom events and dual-write divergence.
- **Durable Asynchronous Outbox Dispatcher**: An asynchronous background worker claiming pending outbox events, pushing them to the distribution layer, and providing exponential retry with eventual abandonment for poisoned events.
- **High-Performance In-Memory Broadcaster**: Central in-memory pub/sub broker providing dynamic subscription filtering (event types, floors, zones, seats, devices) and bounded queue backpressure protection against slow consumers.
- **Authenticated Bidirectional WebSocket Endpoint**: `/api/v1/ws` and `/ws` supporting Bearer token authentication, ping/pong keepalives, and runtime subscription filter modification.
- **Resilient Server-Sent Events (SSE) Endpoint**: `GET /api/v1/events/stream` supporting `Last-Event-ID` cursor recovery from the persistent outbox table, live streaming, and proxy keepalive comments.
- **Observability & Health Telemetry**: Live metric reporting on active connections, outbox pending depth, and dispatcher status via `/api/v1/health/realtime`.
- **Frontend Real-Time Integration Client**: Typed TypeScript WebSocket and SSE clients in `frontend/src/services/realtime/` with automatic exponential reconnection, subscription management, and cursor replay.

All hardware standby invariants are rigorously maintained: `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `UNCOMMISSIONED`. Zero physical hardware activation is claimed.

---

## 2. Real-Time Telemetry Streaming Architecture

```mermaid
flowchart TD
    subgraph IoT_Ingestion["1. MQTT Ingestion Pipeline"]
        ESP32["Authenticated ESP32 Clients"] -->|QoS 1 Telemetry| Mosquitto["Mosquitto Broker"]
        Mosquitto -->|aiomqtt Subscriber| Pipeline["TelemetryIngestionPipeline"]
    end

    subgraph Atomic_DB["2. Atomic Database Transaction (ACID)"]
        Pipeline -->|1. Validate & Authz| TransCoord["AsyncSession.begin()"]
        TransCoord -->|2a. Update State| DomainEntities["Seats / Noise / Gates / Devices"]
        TransCoord -->|2b. Stage Event| OutboxTable["outbox_events (PENDING)"]
        TransCoord -->|3. Commit atomically| DBCommit["Database Commit"]
    end

    subgraph Outbox_Service["3. Transactional Outbox Dispatcher"]
        DBCommit -.->|Background Poll / Trigger| Dispatcher["OutboxDispatcher"]
        Dispatcher -->|Claim PENDING| OutboxTable
        Dispatcher -->|Mark PUBLISHED| OutboxTable
    end

    subgraph Memory_Hub["4. In-Memory Distribution Hub"]
        Dispatcher -->|broadcast(envelope)| Broadcaster["EventBroadcaster"]
        Broadcaster -->|Filter & Enqueue| ClientQueues["Bounded Client Queues (maxsize=256)"]
    end

    subgraph Streaming_Protocols["5. Real-Time Client Delivery"]
        ClientQueues -->|JSON frames| WebSocketRoute["WebSocket /api/v1/ws"]
        ClientQueues -->|text/event-stream| SSERoute["SSE /api/v1/events/stream"]
        SSERoute -.->|Catch-Up Replay| OutboxTable
    end

    subgraph Frontend["6. Web Clients"]
        WebSocketRoute --> FrontendWS["SilentraWebSocketClient"]
        SSERoute --> FrontendSSE["SilentraSseClient"]
    end
```

---

## 3. Transactional Outbox Pattern & Model Specification

To guarantee that events are published if and only if the corresponding database transaction commits, the event record (`OutboxEvent`) is staged in the database within `TelemetryIngestionPipeline._dispatch_domain_action()`:

```python
# app/models/outbox.py
class OutboxEvent(Base):
    __tablename__ = "outbox_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    event_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    schema_version: Mapped[str] = mapped_column(String(32), default="1.0.0", nullable=False)
    entity_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    publication_status: Mapped[str] = mapped_column(String(32), default="PENDING", index=True, nullable=False)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_retries: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    payload: Mapped[Dict[str, Any]] = mapped_column(JSON, nullable=False)
    correlation_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    data_origin: Mapped[str] = mapped_column(String(32), default="DEMO", nullable=False)
```

### Invariant & Integrity Properties:
1. **Rollback Safety**: If any database integrity constraint, constraint check, or domain validation fails during message ingestion, the entire transaction (including the `OutboxEvent`) is rolled back. No phantom events can ever be published.
2. **Replay Persistence**: Published events remain in the `outbox_events` table with status `PUBLISHED`, enabling SSE clients reconnecting after network drops to replay missed events using the standard `Last-Event-ID` cursor.
3. **Poison Pill Isolation**: If an outbox event repeatedly fails dispatch (e.g. malformed downstream handler), the dispatcher increments `retry_count` and marks the event `ABANDONED` once `retry_count >= max_retries`, unblocking subsequent events.

---

## 4. Canonical Event Contracts

Canonical versioned event schemas are implemented in `app/schemas/realtime_events.py` and mirrored in `frontend/src/services/realtime/types.ts`:

| Domain | Event Type | Entity Type | Data Origin | Description |
|---|---|---|---|---|
| **Occupancy** | `seat.occupancy.changed` | `seat` | `HARDWARE`/`DEMO` | Individual desk microswitch occupancy change |
| **Occupancy** | `seat.occupancy.snapshot` | `floor`/`zone` | `DERIVED` | Complete spatial occupancy state synchronization |
| **Device** | `device.availability.changed` | `device` | `HARDWARE` | Device online/offline LWT transition |
| **Device** | `device.heartbeat.received` | `device` | `HARDWARE` | Periodic health, RSSI, heap, and uptime telemetry |
| **Device** | `device.status.changed` | `device` | `HARDWARE` | Operational degradation or hardware fault diagnosis |
| **Gate** | `gate.passage.recorded` | `gate` | `HARDWARE` | Optical breakbeam ingress/egress directional event |
| **Gate** | `gate.headcount.updated` | `floor` | `DERIVED` | Net floor occupancy recalculated from gate events |
| **Acoustic** | `acoustic.sample.received` | `zone` | `HARDWARE` (Uncalibrated) | Raw amplitude & peak decibel microphone sample |
| **Acoustic** | `acoustic.zone.alert.changed` | `zone` | `ESTIMATED`/`DEMO` | Zone threshold breach or recovery event |
| **Alert** | `alert.created` | `alert` | `DERIVED` | Noise violation or system threshold alarm created |
| **Alert** | `alert.updated` | `alert` | `DERIVED` | Alert severity escalation or status transition |
| **Alert** | `alert.acknowledged` | `alert` | `MANUAL` | Operator lifecycle acknowledgement event |
| **Alert** | `alert.resolved` | `alert` | `MANUAL`/`DERIVED` | Noise breach recovery or operator resolution |
| **Facility** | `floor.status.updated` | `floor` | `DERIVED` | Aggregate floor capacity and occupancy rate |
| **Facility** | `zone.status.updated` | `zone` | `DERIVED` | Aggregate zone occupancy and acoustic alert status |

---

## 5. Streaming Endpoints & Protocol Specifications

### 5.1 Authenticated WebSocket Endpoint
- **Paths**: `/api/v1/ws` and `/ws`
- **Authentication**: Token passed via query string `?token=<token>` or HTTP `Authorization: Bearer <token>` handshake header. Rejection yields WebSocket close code `4001 (Unauthorized)`.
- **Client Handshake Acknowledgement**:
  ```json
  {
    "type": "connected",
    "client_id": "c1f7a048-5246-4dc4-839f-26ecb001b91e",
    "operator": "Librarian [Authenticated Context]",
    "server_time": "2026-11-24T12:00:00+00:00"
  }
  ```
- **Subscription Protocol**:
  - Subscribe: `{"action": "subscribe", "filters": {"floor_id": "floor-1", "event_types": ["seat.occupancy.changed"]}}`
  - Unsubscribe: `{"action": "unsubscribe"}`
  - Ping / Pong: Client sends `{"action": "ping"}` -> Server responds `{"type": "pong", "timestamp": "..."}`

### 5.2 Server-Sent Events (SSE) Stream
- **Path**: `GET /api/v1/events/stream`
- **Headers**:
  - `Content-Type: text/event-stream`
  - `Cache-Control: no-cache`
  - `Connection: keep-alive`
  - `X-Accel-Buffering: no`
- **Cursor Recovery**: Accepts `Last-Event-ID` request header (or `?last_event_id=...` query param). Queries `outbox_events` table for published events since that cursor and replays them prior to entering the live stream.
- **Heartbeat Comments**: Emits `: ping\n\n` comments every 15 seconds of inactivity to keep intermediate reverse proxies and firewalls alive.

---

## 6. Observability & Health Integration

`GET /api/v1/health/realtime` exposes live streaming telemetry:
```json
{
  "status": "healthy",
  "broadcaster": {
    "total_clients": 4,
    "websocket_connections": 3,
    "sse_connections": 1,
    "events_broadcast": 1842,
    "events_dropped_backpressure": 0
  },
  "dispatcher": {
    "is_running": true,
    "events_dispatched": 1842,
    "events_failed": 0,
    "batches_processed": 94,
    "last_dispatch_at": "2026-11-24T12:05:30.123456+00:00"
  },
  "outbox_pending": 0
}
```

---

## 7. Verification & Test Execution Summary

The real-time streaming implementation has undergone complete verification:

### 7.1 Backend Test Results (`pytest backend/tests`)
- **Total Test Cases**: 124 passed (100%)
- **Real-Time Test Suite** (`backend/tests/test_realtime_streaming.py`):
  1. `test_outbox_transaction_atomicity` — PASSED (Seat mutation + OutboxEvent commit atomically)
  2. `test_outbox_no_phantom_events_on_rejection` — PASSED (Quarantined/rejected telemetry commits no outbox record)
  3. `test_outbox_dispatcher_publishing` — PASSED (Pending records claimed, dispatched, status updated to PUBLISHED)
  4. `test_outbox_dispatcher_retry_and_abandonment` — PASSED (Broadcast errors increment retry_count, transition to ABANDONED at limit)
  5. `test_broadcaster_bounded_queue_backpressure` — PASSED (Full client queue drops oldest message without blocking)
  6. `test_broadcaster_subscription_filtering` — PASSED (Client filters strictly isolate floor/event types)
  7. `test_websocket_authentication_rejected` — PASSED (Invalid token closes socket with code 4001)
  8. `test_websocket_protocol_and_ping_pong` — PASSED (Handshake connected ACK, ping/pong, subscribe ACK)
  9. `test_sse_endpoint_authentication_and_stream` — PASSED (Token required, returns text/event-stream)
  10. `test_sse_replay_last_event_id` — PASSED (Replays missed outbox events from Last-Event-ID cursor)
  11. `test_realtime_health_probe` — PASSED (Health endpoint returns live connection and outbox metrics)
  12. `test_prototype_device_remains_offline` — PASSED (Seeded prototype remains strictly OFFLINE)

### 7.2 Frontend Test Results (`npm test`)
- **Total Test Cases**: 107 passed across 12 suites (100%)
- **Real-Time Client Suite** (`frontend/src/services/realtime/tests/realtimeClient.test.ts`):
  1. `Envelope deserialization and canonical contract validation` — PASSED
  2. `Device telemetry event structure and heartbeat contract` — PASSED
  3. `Subscription filters creation and serialization` — PASSED
  4. `WebSocket client instance initialization and initial status` — PASSED
  5. `SSE client cursor tracking and URL formation` — PASSED
  6. `Prototype device remains strictly offline and uncommissioned in telemetry contracts` — PASSED

### 7.3 Frontend Production Build (`npm run build`)
- Production build bundled cleanly via Vite in **7.40s** with 0 errors.
