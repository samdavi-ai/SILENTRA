# SILENTRA — Phase 5.4.2: Real-Time Delivery Reliability, Recovery & Multi-Instance Readiness Report

## Executive Summary

Phase 5.4.2 hardens SILENTRA's real-time telemetry delivery architecture against network disconnects, dropped/missed events, duplicate transmissions, slow-client queue saturation, backend worker process restarts, and multi-instance concurrency.

Following a recovery-first inspection documented in `docs/phase5-4-2-realtime-reliability-audit.md`, this phase implemented targeted architectural hardening across the transactional outbox, in-memory broadcaster, WebSocket and SSE endpoints, authentication tickets, frontend connection manager, and reactive state stores.

All enhancements preserve existing domain contracts and application UI while establishing honest delivery semantics, atomic claiming, bounded exponential backoff, poison-pill abandonment, purpose-bound tickets, and multi-domain state reconciliation.

---

## 1. Explicit Delivery Guarantee Matrix

SILENTRA provides honest, well-defined delivery guarantees across its telemetry dissemination pipeline.

| Pipeline Boundary | Guarantee | Mechanism | Honest Semantics & Limits |
| :--- | :--- | :--- | :--- |
| **Ingestion to Outbox** | **Transactional Persistence** | SQLAlchemy atomic transaction (`outbox_events` table) | Event is guaranteed to be stored if and only if domain mutation commits. Survives backend crashes. |
| **Outbox to Broadcast** | **At-Least-Once Publication** | 2-Phase atomic claiming (`CLAIMED` status, `SKIP LOCKED` / serialized claim, status settlement) | Events will be published at least once. Re-deliveries may occur if worker crashes before settlement. |
| **`PUBLISHED` Status** | **Handoff to Transport** | Outbox event status updated to `PUBLISHED` upon delivery to broadcaster/transport | **Crucial semantic distinction:** `PUBLISHED` indicates that the event has been successfully handed to the distribution layer. It does **NOT** guarantee that every connected browser client has received or processed it. |
| **Broadcast to Clients** | **Best-Effort Live Delivery** | Bounded client queues (`asyncio.Queue(maxsize=256)`) with sliding buffer | Fast clients receive 100% of live events. Extremely slow clients drop oldest events; backpressure triggers `control.resync_required`. |
| **SSE Catch-Up Replay** | **Bounded Replay Window** | `Last-Event-ID` outbox cursor replay (up to 100 events) | Eliminates replay gaps via pre-registration before historical query. Unknown/expired cursors emit `silentra.resync_required`. |
| **Client Ingestion** | **Idempotent Processing** | Bounded LRU event ID cache (`lastEventIds` in `RealtimeEventProcessor`) | Duplicate transmissions resulting from at-least-once outbox retries or reconnections are detected and discarded. |
| **State Application** | **Timestamp Monotonicity** | Timestamp & version checks in Zustand store actions | Out-of-order events with older `occurred_at` or `timestamp` cannot overwrite newer live state. |
| **Recovery from Drops** | **Explicit Reconciliation** | Multi-domain REST snapshot synchronization (`catchUpSynchronization`) | Triggered on reconnect or upon receiving `control.resync_required`. Merges `/api/v1/seats` and `/api/v1/occupancy/headcount` with timestamp protection. |

---

## 2. Hardened Architecture & Key Implementations

```
                                      +------------------------------------+
                                      |    PostgreSQL / SQLite Outbox      |
                                      |         outbox_events              |
                                      +------------------------------------+
                                                         |
                              Phase 1: Atomic Claim      |  Phase 3: Settle Status
                              (SKIP LOCKED / Lock)       |  (PUBLISHED / FAILED / ABANDONED)
                                                         v
                                              +---------------------+
                                              |   OutboxDispatcher  |
                                              | (instance: worker-1)|
                                              +---------------------+
                                                         |
                                            Phase 2: Broadcast (Non-locking)
                                                         |
                               +-------------------------+-------------------------+
                               |                                                   |
                               v                                                   v
                     +-------------------+                               +--------------------+
                     |  EventBroadcaster |                               | BroadcastTransport |
                     |   (Local Node)    |                               |  (Mqtt / InMemory) |
                     +-------------------+                               +--------------------+
                               |                                                   |
                +--------------+--------------+                     Topic: silentra/internal/
                |                             |                     realtime/broadcast
                v                             v                                    |
       +-----------------+           +-----------------+                           v
       | WebSocket Client|           |    SSE Client   |                 +--------------------+
       |  (Bounded Queue)|           |  (Pre-reg Queue)|                 | Remote Worker Node |
       +-----------------+           +-----------------+                 +--------------------+
                |                             |                                    |
     control.resync_required        silentra.resync_required             Local Clients Fanout
                |                             |
                +--------------+--------------+
                               v
                     +--------------------+
                     |  RealtimeManager   |
                     | (Frontend Resync)  |
                     +--------------------+
                               |
                   GET /api/v1/seats (Snapshot)
                   GET /api/v1/occupancy/headcount
                               |
                Timestamp Monotonicity Check
                               v
                     +--------------------+
                     |   useLibraryStore  |
                     |  (Digital Twin UI) |
                     +--------------------+
```

### 2.1 Transactional Outbox Hardening (`outbox_dispatcher.py` & Alembic Migration `e5d3c8a91b24`)
- **Schema Migration**: Added columns `claimed_at` (DateTime), `claimed_by` (String), `next_retry_at` (DateTime), and composite index `idx_outbox_claim_dispatch` on `(publication_status, next_retry_at, retry_count)`.
- **Worker Instance Identity**: Each dispatcher generates a unique observable identifier (e.g. `dispatcher-3a9f02b1`).
- **2-Phase Atomic Claiming**:
  - Phase 1: Atomically claims pending or retry-eligible failed events (`next_retry_at <= now`). In PostgreSQL, uses `with_for_update(skip_locked=True)` to prevent deadlocks and row contention between concurrent workers. In SQLite, utilizes dialect-aware serialized locking.
  - Phase 2: Dispatches claimed events to the broadcaster and transport without holding any database transaction or locks.
  - Phase 3: Settles publication status:
    - On success: transitions to `PUBLISHED`, records `published_at`, clears `next_retry_at`.
    - On failure: increments `retry_count`, computes exponential backoff with random jitter:
      $$\text{delay} = \min(60.0, 1.0 \times 2^{(\text{retry}-1)}) + \text{jitter}(0.1, 0.5)$$
      Sets `next_retry_at`.
    - On exceeding `max_retries`: transitions to `ABANDONED` (poison-pill quarantine).
- **Claim Timeout Recovery**: `recover_stale_claims()` inspects events in `CLAIMED` status older than `claim_timeout_seconds` (default: 60s) from deceased worker instances and transitions them to `FAILED` with backoff.
- **Sensitive Data Redaction**: `sanitize_error()` scrubs Bearer tokens, passwords, API keys, and ticket query parameters before persisting error logs.

### 2.2 Shared Broadcast Transport & Multi-Instance Readiness (`transport.py`)
- **Transport Abstraction**: Implemented abstract `BroadcastTransport` interface with methods `start()`, `stop()`, `broadcast()`, `set_listener()`, and `get_health()`.
- **In-Memory Adapter**: `InMemoryBroadcastTransport` provides lightweight loopback delivery for single-instance, test, and standalone developer deployments.
- **Shared MQTT Adapter**: `MqttBroadcastTransport` enables multi-instance event dissemination via Mosquitto on the strictly isolated internal topic:
  `silentra/internal/realtime/broadcast`
  - **Topic Isolation**: Strictly separated from the device telemetry hierarchy (`silentra/devices/#`).
  - **Deduplication / Echo Prevention**: Wraps messages with `source_instance`. When a message arrives from the broker originating from the local instance ID, it is dropped to prevent redundant double-delivery.
  - **Multi-Instance Verification Status**:
    > [!IMPORTANT]
    > **BLOCKED BY ENVIRONMENT**: A live multi-instance clustered environment (e.g. multi-replica Kubernetes cluster or multi-node container farm) was not provisioned in the local development environment. Contract compliance and adapter behavioral isolation were verified deterministically in `test_realtime_reliability.py`.

### 2.3 Bounded Queue Backpressure & Slow-Client Protection (`broadcaster.py`, `websocket.py`)
- **Queue Overflow Tracking**: `ClientSubscription` tracks `has_overflowed`, `messages_dropped`, and `resync_notified`.
- **Buffer Sliding**: When a client's queue reaches `queue_maxsize` (256), the oldest message is dropped and the new event is queued.
- **Control Signal Injection**: When a client overflows, the WebSocket writer loop injects a `control.resync_required` frame:
  ```json
  {
    "event_type": "control.resync_required",
    "entity_type": "control",
    "entity_id": "<client_id>",
    "payload": {
      "reason": "QUEUE_OVERFLOW_BACKPRESSURE",
      "dropped_count": 1,
      "action": "RESYNC_RECOMMENDED"
    },
    "data_origin": "DERIVED"
  }
  ```
- **Active Overflow Metrics**: Broadcaster exposes `active_overflow_clients` in health metrics.

### 2.4 Race-Free SSE Replay & Cursor Handling (`sse.py`)
- **Pre-Registration Handshake**: The SSE generator pre-registers the client queue *before* executing the historical outbox replay query. This eliminates the race condition where live events dispatched during the replay query are lost.
- **Replay Deduplication**: Replayed event IDs are tracked in a set and suppressed from the live queue stream.
- **Unknown / Expired Cursor Signaling**: When a client supplies an invalid or expired `Last-Event-ID`, the server emits:
  ```
  event: silentra.resync_required
  data: {"reason": "CURSOR_EXPIRED_OR_UNKNOWN", "requested_cursor": "..."}
  ```
  The frontend `SilentraSseClient` catches this event and prompts `RealtimeManager` to execute a full REST snapshot catchup.

### 2.5 Multi-Domain State Reconciliation (`realtimeManager.ts`, `useLibraryStore.ts`)
- **Connection Status Expansion**: Added `RESYNCHRONIZING` status to `RealtimeConnectionStatus`.
- **Multi-Domain Recovery**: Upon reconnect or upon receiving a resync signal, `RealtimeManager.catchUpSynchronization()` sets the streaming status to `RESYNCHRONIZING` and queries:
  1. `/api/v1/seats` (Full seat snapshot)
  2. `/api/v1/occupancy/headcount` (Facility headcount)
- **Stale Snapshot Overwrite Prevention**: In `useLibraryStore.applySeatOccupancySnapshot()`, snapshot items are compared against `seat.lastStatusChange`:
  ```typescript
  if (snapItem.last_updated && seat.lastStatusChange) {
    const snapTime = new Date(snapItem.last_updated).getTime();
    const currentSeatTime = new Date(seat.lastStatusChange).getTime();
    if (!isNaN(snapTime) && !isNaN(currentSeatTime) && snapTime <= currentSeatTime) {
      return seat; // Preserve newer live telemetry!
    }
  }
  ```
- **Degraded Status on Failure**: If snapshot synchronization fails, status transitions to `DEGRADED`. On success, it transitions to `CONNECTED`.

### 2.6 Authentication & Ticket Purpose Binding (`deps_auth.py`, `auth.py`)
- **Purpose Binding**: `create_websocket_ticket(operator, ttl_seconds=60, purpose="ws" | "sse" | "any")` binds the ticket.
- **Purpose Verification**: `consume_websocket_ticket(ticket, expected_purpose="ws")` rejects mismatched tickets (e.g., an SSE connection attempting to use a WS ticket).
- **Single-Use Burn-on-Read**: Consuming a ticket immediately removes it from the registry.
- **Ticket Redaction**: Raw tickets in logging are sanitized using `redact_ticket()`.

### 2.7 Enhanced Observability (`health.py`)
- Endpoint `/api/v1/health/realtime` exposes low-cardinality operational telemetry:
  ```json
  {
    "status": "healthy",
    "instance_id": "dispatcher-9a8f102c",
    "broadcaster": {
      "total_clients": 2,
      "websocket_connections": 1,
      "sse_connections": 1,
      "events_broadcast": 1420,
      "events_dropped_backpressure": 0,
      "active_overflow_clients": 0,
      "transport": {
        "transport_type": "in_memory",
        "connected": true,
        "messages_sent": 1420,
        "messages_received": 0
      }
    },
    "dispatcher": {
      "instance_id": "dispatcher-9a8f102c",
      "is_running": true,
      "events_dispatched": 1420,
      "events_failed": 2,
      "events_abandoned": 0,
      "batches_processed": 142,
      "stale_claims_recovered": 0,
      "last_dispatch_at": "2026-11-24T13:10:00.000Z"
    },
    "outbox": {
      "pending": 0,
      "claimed": 0,
      "failed": 0,
      "abandoned": 0,
      "published": 1420,
      "oldest_pending_age_seconds": null
    },
    "outbox_pending": 0
  }
  ```

---

## 3. Comprehensive Verification Results

### 3.1 Backend Test Suite (Pytest)
Executed across 136 test cases with 100% pass rate:
- `backend/tests/test_realtime_reliability.py`: **11 passed**
  - Atomic claiming prevents duplicate dispatch between concurrent workers.
  - Exponential backoff delays retries with `next_retry_at`.
  - Poison-pill quarantine transitions to `ABANDONED`.
  - Claim timeout reclamation reclaims orphaned `CLAIMED` records.
  - Error sanitization redacts Bearer tokens, tickets, and passwords.
  - WebSocket backpressure queue overflow slides buffer without data corruption.
  - SSE replay with unknown cursor emits `silentra.resync_required`.
  - Ticket purpose binding ('ws' vs 'sse') and burn-on-read single-use enforcement.
  - InMemoryBroadcastTransport contract verification.
  - MqttBroadcastTransport topic isolation (`silentra/internal/realtime/broadcast`).
  - Enhanced `/api/v1/health/realtime` diagnostic probe.
- `backend/tests/test_realtime_streaming.py`: **13 passed**
- `backend/tests/test_mqtt_performance_and_stress.py`: **19 passed**
- All other existing domain, security, and repository suites: **93 passed**
- **Total Backend Tests: 136 passed, 0 failed.**

### 3.2 Frontend Test Suite (Node.js Test Runner)
Executed across 14 test suites and 120 tests with 100% pass rate:
- `frontend/src/services/realtime/tests/realtimeReliability.test.ts`: **4 passed**
  - Stale snapshot protection prevents overwrite of newer live occupancy.
  - Newer snapshot updates seat state correctly.
  - `RESYNCHRONIZING` status transition during catch-up and restoration to `CONNECTED`.
  - `control.resync_required` event processing triggers state resync.
- All 116 existing noise monitoring, acoustic math, spatial, and streaming tests: **116 passed**
- **Total Frontend Tests: 120 passed, 0 failed.**

### 3.3 Production Bundle Build
- `npm run build --prefix frontend` (TypeScript compilation + Vite build) succeeded cleanly in 14.47s with zero errors.

---

## 4. Prototype Hardware Invariance Confirmation

In strict compliance with project constraints:
- **Physical Prototype Hardware State**: `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `UNCOMMISSIONED`.
- **Zero Telemetry Fabrication**: No simulated or mock data was represented as physical hardware telemetry.
- **Namespace Separation**: Shared internal broadcast topic `silentra/internal/realtime/broadcast` is strictly isolated from hardware MQTT device topics (`silentra/devices/+/#`).
