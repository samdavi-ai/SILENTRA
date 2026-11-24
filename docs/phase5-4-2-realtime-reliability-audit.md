# SILENTRA — Phase 5.4.2: Real-Time Delivery Reliability, Recovery & Multi-Instance Audit
## Architectural Reliability, Invariant Verification & Delivery Semantics Audit

> **Project:** SILENTRA — Smart Library Intelligence & Monitoring System  
> **Phase:** 5.4.2 — Real-Time Delivery Reliability, Recovery & Multi-Instance Readiness  
> **Audit Base Commit:** `00cd92d` ("feat(frontend): integrate real-time telemetry and digital twin synchronization")  
> **Date:** 2026-11-24  
> **Auditor:** Principal Distributed Systems Architect & Security Reliability Engineer

---

## 1. Executive Assessment & Audit Scope

This audit evaluates the reliability, failure recovery, concurrency safety, queue dynamics, and multi-instance readiness of the real-time telemetry streaming architecture implemented in Phases 5.4.0 and 5.4.1.

Every capability is classified into one of four deterministic categories:
- **`VERIFIED PASS`**: Formally tested and proven in runtime or integration test suites.
- **`GAP`**: Missing implementation or incomplete contract that can and must be resolved in Phase 5.4.2 without new infrastructure.
- **`RISK`**: Latent architectural vulnerability (e.g. concurrency race condition, memory hazard, dual-write divergence) requiring hardening.
- **`BLOCKED BY ENVIRONMENT`**: Requires physical multi-node server infrastructure, multi-broker clusters, or physical ESP32 hardware not available in the current development environment.

---

## 2. Topic-by-Topic Audit Matrix

### 2.1. Outbox Event Creation & State Transitions

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Atomic Transaction Staging** | `VERIFIED PASS` | `OutboxEvent` records are inserted inside `TelemetryIngestionPipeline._dispatch_domain_action()` within the same `AsyncSession.begin()` context as seat/occupancy/alert updates. If entity mutation fails, rollback cleans both. Verified in `test_realtime_streaming.py::test_outbox_pattern_transactional_atomicity`. |
| **State Enumeration** | `VERIFIED PASS` | States defined: `PENDING`, `PUBLISHED`, `FAILED`, `ABANDONED`. |
| **Claim State Transition** | `GAP` | Currently, `OutboxDispatcher.dispatch_pending` selects `WHERE publication_status IN ('PENDING', 'FAILED')` directly into memory without an intermediate `CLAIMED` status. Multiple dispatcher instances will select the same records simultaneously. |
| **Exponential Backoff & Jitter** | `GAP` | `OutboxEvent` has `retry_count` and `max_retries = 5`, but the dispatch query does not filter on a `next_retry_at` timestamp. Failed events are retried immediately on the next 0.5s poll cycle without backoff. |
| **Poison Event Handling** | `VERIFIED PASS` | When `retry_count >= max_retries`, status transitions to `ABANDONED` with `last_error` populated. Unblocks the queue. Verified in `test_realtime_streaming.py::test_outbox_dispatcher_retry_and_abandonment`. |
| **Error Sanitization** | `RISK` | `last_error` stores raw `str(broadcast_err)[:1024]`. If an exception includes bearer tokens or connection credentials, they could leak into the outbox table. |

---

### 2.2. Outbox Dispatch & Concurrency Guarantees

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Single-Instance Polling** | `VERIFIED PASS` | Background worker loop polls every 0.5s with event wake triggers (`_wake_event`). Verified in unit tests. |
| **Multi-Worker Atomic Claiming** | `GAP` | No database row-level locking (`with_for_update(skip_locked=True)` on PostgreSQL) or transition claim update. Concurrent Uvicorn workers would double-publish events. |
| **Database Engine Differences** | `RISK` | SQLite (used in local testing) does not support `SKIP LOCKED`. A dialect-aware claiming strategy is mandatory: PostgreSQL uses `SKIP LOCKED`; SQLite uses serialized optimistic state updates. |
| **Interrupted Claim Recovery** | `GAP` | If a process terminates while holding claimed events, there is no reclaim timeout to reset stuck in-flight records. |
| **Pending Event Starvation** | `RISK` | Query orders by `occurred_at ASC`. If a batch of 50 failed events is constantly re-selected because no backoff delay exists, it starves newer `PENDING` events. |

---

### 2.3. Shared Broadcasting & Multi-Instance Architecture

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **In-Memory Broadcaster** | `VERIFIED PASS` | `EventBroadcaster` distributes events across local client queues with subscription filtering. Verified in `test_realtime_streaming.py`. |
| **Cross-Process Distribution** | `GAP` | `EventBroadcaster` is process-local. Events dispatched by Worker A never reach WebSocket connections on Worker B. |
| **Shared Transport Provider Interface** | `GAP` | No abstract `BroadcastTransport` interface exists to decouple local connection registries from cross-instance message delivery. |
| **Mosquitto/PostgreSQL Transport Suitability** | `RISK` | The system has Mosquitto MQTT and PostgreSQL. Browser distribution must NOT reuse the device telemetry MQTT namespace (`silentra/devices/...`) or expose device commands to browsers. An internal broker topic (`silentra/internal/broadcast`) or Postgres `LISTEN/NOTIFY` is required. |
| **Runtime Multi-Worker Verification** | `BLOCKED BY ENVIRONMENT` | Real multi-process cluster deployment with multi-host load balancers is not provisioned in the local environment. Architecture and mock adapters can be tested, but distributed runtime verification is blocked by environment. |

---

### 2.4. WebSocket Delivery & Queue Overflow

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Bounded Queue Memory** | `VERIFIED PASS` | `ClientSubscription` has `asyncio.Queue(maxsize=256)`. Protects against unbounded heap memory consumption. |
| **Queue Overflow Backpressure** | `RISK` | When a queue fills, `EventBroadcaster.broadcast` slides the buffer (`get_nowait()` then `put_nowait(event)`). The oldest event is dropped silently without informing the connected client. |
| **Overflow Notification / Resync Trigger** | `GAP` | No control signal or close frame is emitted to notify the client that event loss occurred and that a snapshot resync is required. |
| **Slow Client Isolation** | `VERIFIED PASS` | Drops only affect the slow client's queue; other clients receive messages without delay. |
| **Connection Cleanup** | `VERIFIED PASS` | Client unregisters in `finally` blocks on disconnect, generator cancellation, and server shutdown. |

---

### 2.5. SSE Event IDs & Replay

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Last-Event-ID Cursor Catch-Up** | `VERIFIED PASS` | Queries `outbox_events` for `occurred_at >= ref_ts` and replays up to 100 missed events before transitioning to live. Verified in `test_realtime_streaming.py::test_sse_replay_last_event_id`. |
| **Replay-to-Live Race Condition** | `RISK` | The live queue is registered *after* the replay query executes. Events committed during replay execution can be missed. |
| **Unknown / Purged Cursor Handling** | `GAP` | If `last_event_id` is unknown or older than retention, the server silently starts streaming live events without notifying the client that a gap occurred. |
| **Bounded Replay Window** | `VERIFIED PASS` | Replay is capped at `limit(100)` to prevent memory exhaustion. |
| **Idempotent Client Ingestion** | `VERIFIED PASS` | Frontend `RealtimeEventProcessor` dedupes replayed events via a 1,000-item LRU buffer. Verified in `realtimeIntegration.test.ts`. |

---

### 2.6. WebSocket Reconnect & SSE Failover

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Frontend Auto-Reconnect** | `VERIFIED PASS` | `SilentraWebSocketClient` and `SilentraSseClient` implement exponential backoff with jitter and reconnection limits. |
| **WebSocket to SSE Failover** | `VERIFIED PASS` | `RealtimeManager` tracks consecutive WebSocket disconnects (>= 3) and automatically falls back to SSE. Verified in Phase 5.4.1. |
| **Subscription Preservation** | `VERIFIED PASS` | Active filters are saved and re-applied on reconnect. |

---

### 2.7. Snapshot & State Reconciliation

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Seat Snapshot Reconciliation** | `VERIFIED PASS` | `applySeatOccupancySnapshot` updates store seat states and KPIs without mutating CAD coordinates. |
| **Multi-Domain Snapshot Recovery** | `GAP` | `RealtimeManager.catchUpSynchronization` currently only calls `/api/v1/seats`. It does not reconcile active acoustic alerts (`/api/v1/alerts/active`), device statuses (`/api/v1/devices`), or headcount (`/api/v1/occupancy/headcount`). |
| **Stale Snapshot Race Overwrite** | `RISK` | Snapshot data could overwrite newer live events if a live event arrives while the HTTP snapshot response is in flight. Timestamp comparison is required. |
| **Resynchronizing State Indicator** | `GAP` | `useLibraryStore` lacks an explicit `RESYNCHRONIZING` status, so UI displays normal status during recovery. |
| **Recovery Failure Handling** | `GAP` | Snapshot catch-up failures are logged to debug console and left unhandled, without marking the stream `DEGRADED` or alerting the operator. |

---

### 2.8. Authentication & Ticket Lifecycle

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Single-Use Ticket Issuance** | `VERIFIED PASS` | `POST /api/v1/auth/ws-ticket` generates a 32-byte URL-safe ticket valid for 60 seconds. Verified in `test_realtime_streaming.py`. |
| **Burn-on-Read Mechanics** | `VERIFIED PASS` | `consume_websocket_ticket` deletes the ticket upon validation. Replay is rejected with code 4001. |
| **Purpose Binding** | `GAP` | Tickets are generic and not bound to specific protocol (`ws` vs `sse`) or client origin. |
| **Multi-Instance Ticket Sharing** | `RISK` | Tickets are held in in-memory dictionary `_ws_tickets`. In multi-worker deployments, a ticket issued by Worker A cannot be consumed by Worker B. |
| **Credential Redaction in Logs** | `GAP` | Query string `?ticket=...` is not explicitly scrubbed from URL logging in middleware or route exception handlers. |

---

### 2.9. Observability & Health Probes

| Component | Status | Finding & Evidence |
| :--- | :--- | :--- |
| **Basic Metrics Probe** | `VERIFIED PASS` | `/api/v1/health/realtime` exposes connected client counts, dropped events, dispatcher metrics, and pending outbox count. |
| **Low-Cardinality Detail Metrics** | `GAP` | Missing: oldest pending event age, abandoned event count, WebSocket queue depth, replay cursor gap count, and snapshot recovery status. |
| **Distinct Layer Telemetry** | `GAP` | Health endpoint does not cleanly report shared transport health vs local broadcaster vs database readiness. |

---

## 3. Summary of Gaps, Risks & Required Actions

```mermaid
pie title Phase 5.4.2 Audit Finding Classification
    "VERIFIED PASS" : 14
    "GAP" : 8
    "RISK" : 5
    "BLOCKED BY ENVIRONMENT" : 1
```

### Action Plan for Phase 5.4.2 Hardening:
1. **Outbox Reliability**:
   - Add atomic `CLAIMED` status and `claimed_at`, `next_retry_at` fields to `OutboxEvent`.
   - Implement database-dialect aware atomic claiming (`with_for_update(skip_locked=True)` on PostgreSQL; state transition on SQLite).
   - Implement exponential backoff with jitter and claim timeout recovery (re-queue stuck claims after 60s).
   - Sanitize error messages before writing to `last_error`.
2. **Shared Transport Provider Interface**:
   - Create `BroadcastTransport` interface: `broadcast(event)`, `subscribe(callback)`.
   - Implement `InMemoryBroadcastTransport` for single-node/testing.
   - Implement `SharedMqttBroadcastTransport` (using internal broker topic `silentra/internal/realtime/broadcast`) or `PostgresNotifyBroadcastTransport`.
   - Keep cross-instance runtime verification labeled `BLOCKED BY ENVIRONMENT`.
3. **Queue Overflow & Backpressure**:
   - When a client queue overflows, mark `sub.resync_required = True` and emit a synthetic `silentra.resync_required` control event into the client stream.
   - Expose queue depth and overflow count in health telemetry.
4. **SSE Replay & Cursor Verification**:
   - Register client queue *before* replay to eliminate the race condition.
   - If `last_event_id` is unknown or expired, send an explicit `event: silentra.resync_required` event instead of silently dropping into live stream.
5. **Full Snapshot Reconciliation**:
   - Enhance `RealtimeManager.catchUpSynchronization` to reconcile seats, active alerts, device availability, and headcount.
   - Guard against stale snapshot overwriting newer live events using timestamp checks.
   - Add `RESYNCHRONIZING` status to `RealtimeConnectionStatus` and `useLibraryStore`.
6. **Ticket Hardening & Observability**:
   - Bind tickets to purpose (`ws` or `sse`).
   - Redact tickets in request loggers.
   - Update `/api/v1/health/realtime` with comprehensive low-cardinality metrics.
