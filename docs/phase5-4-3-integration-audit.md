# SILENTRA — Phase 5.4.3: End-to-End System Integration & Cross-Domain Acceptance Audit

## Executive Summary

Phase 5.4.3 validates SILENTRA as a single, unified, coherent software platform.
This audit examines existing integration coverage across the complete software journey:
`MQTT Telemetry` $\to$ `Ingestion Pipeline` $\to$ `Authentication & ACLs` $\to$ `Schema Validation & Deduplication` $\to$ `Domain Repositories & PostgreSQL` $\to$ `Transactional Outbox` $\to$ `Real-Time Broadcaster` $\to$ `WebSocket & SSE Streaming` $\to$ `Frontend Event Processing` $\to$ `Zustand Reactive Stores` $\to$ `2D CAD / 3D Digital Twin / Acoustic Field / Headcount / Alerts`.

Baseline commit: `b819a16` (`feat(realtime): harden delivery recovery and multi-instance readiness`).

---

## 1. Existing Integration Coverage

| Subsystem | Existing Test Suites | Coverage Assessment |
| :--- | :--- | :--- |
| **MQTT Ingestion & ACLs** | `backend/tests/test_mqtt_ingestion.py`, `test_device_provisioning_and_acl.py` | **STRONG (VERIFIED PASS)**. Validates topic structure, credential verification, JSON schemas, durable idempotency, quarantine handling, delayed ACK. |
| **Ingestion Performance & Stress** | `backend/tests/test_mqtt_performance_and_stress.py`, `test_mqtt_reliability_and_runtime.py` | **STRONG (VERIFIED PASS)**. Latency profiling (p50/p95), sequential and concurrent load bursts, wire-level TCP mock broker. |
| **Database & Outbox Persistence** | `backend/tests/test_models_and_schema.py`, `test_repositories.py`, `test_alembic_migrations.py` | **STRONG (VERIFIED PASS)**. Validates atomic persistence, composite indices, foreign keys, Alembic migration `e5d3c8a91b24`. |
| **Outbox Hardening & Delivery** | `backend/tests/test_realtime_reliability.py`, `test_realtime_streaming.py` | **STRONG (VERIFIED PASS)**. Atomic claiming (`CLAIMED`), backoff with jitter (`next_retry_at`), poison-pill quarantine (`ABANDONED`), claim timeout reclamation, purpose-bound tickets. |
| **Acoustic Intelligence & Heatmaps** | `frontend/src/features/noise-monitoring/tests/*.test.ts` (11 suites) | **STRONG (VERIFIED PASS)**. Inverse-square law attenuation, energetic log-sum-exp, Jordan curve point-in-polygon, hysteresis, provenance isolation (DEMO vs ESTIMATED vs HARDWARE). |
| **Frontend Streaming & Stores** | `frontend/src/services/realtime/tests/*.test.ts` (3 suites) | **STRONG (VERIFIED PASS)**. WebSocket client, SSE client, `RealtimeEventProcessor` LRU deduplication, stale snapshot protection, `RESYNCHRONIZING` transition. |

---

## 2. Missing End-to-End Coverage (Gaps to Address)

| ID | Description | Severity | Target Phase Action |
| :--- | :--- | :--- | :--- |
| **GAP-01** | **Multi-Hop End-to-End Tracing**: Telemetry ingestion currently verifies DB + Outbox in backend tests, and separately verifies Outbox $\to$ Broadcaster $\to$ WS/SSE, and separately verifies Event $\to$ Store in frontend tests. A single unified test trace covering Ingestion $\to$ DB $\to$ Outbox $\to$ WS $\to$ Store is missing. | High | Implement Scenario B (Seat Occupancy Journey) & Scenario C (Gate Passage) end-to-end trace test. |
| **GAP-02** | **Cross-Domain Invariant Suite**: 15 explicit domain invariants (e.g. occupancy vs connectivity separation, hardware uncommissioned standby, uncalibrated mic non-SPL, stable alert identity) are tested across fragmented files. | Medium | Consolidate into dedicated automated invariant verification suites in both backend and frontend. |
| **GAP-03** | **Failure Cascade & Disconnection Matrix**: Scenario G failure cases (browser disconnect during burst, backpressure overflow followed by snapshot recovery, expired cursor) need dedicated multi-hop failure simulation. | High | Implement Scenario G simulation in backend and frontend integration suites. |
| **GAP-04** | **Visual Screen Acceptance Evidence**: UI screens have unit tests, but lack recorded visual verification evidence / screenshots of the integrated screens. | Medium | Capture application state screenshots under `docs/evidence/phase5-4-3/`. |

---

## 3. Cross-Domain Dependencies

1. **Seat Identity Invariance**: The seat identifier `FL01-ZNA-S001` must remain identical across:
   - Database primary key (`seats.id` and `seats.seat_code`).
   - MQTT topic (`silentra/devices/+/telemetry/occupancy`).
   - Outbox event envelope (`entity_id`, `payload.seat_code`).
   - Frontend Zustand store (`seat.seatCode`, `seat.id`).
   - 2D CAD canvas SVG coordinates (`data-seat-code="FL01-ZNA-S001"`).
   - 3D Digital Twin Three.js mesh name (`seat_FL01-ZNA-S001`).
2. **Authoritative Headcount**: Gate entry/exit telemetry modifies backend headcount; frontend derives headcount strictly from backend events or snapshots, never locally fabricated.
3. **Acoustic Provenance**: Raw INMP441 microphone amplitude is NOT calibrated dB SPL. Estimated values remain tagged `ESTIMATED`; simulated demo values remain `DEMO`.
4. **Hardware Standby Boundary**: `ESP32-DEV-PROTOTYPE-01` must remain strictly `OFFLINE` and `UNCOMMISSIONED`. Synthetic telemetry must use `ESP32-STREAM-TEST` or `ESP32-DEMO-TEST`.

---

## 4. Environment Limitations

| Dependency | Status | Operational Impact | Mitigation & Classification |
| :--- | :--- | :--- | :--- |
| **Physical ESP32 Prototype** | **UNAVAILABLE / OFFLINE** | Hardware commissioning not physically possible. | Prototype strictly `OFFLINE` in DB. Tests use synthetic identities (`ESP32-STREAM-TEST`, `ESP32-DEMO-TEST`). |
| **Docker / Local PostgreSQL** | **UNAVAILABLE** | Multi-replica clustering cannot be spun up locally. | SQLite in-memory engine with `foreign_keys=ON` and strict typing used for local tests. |
| **Local Mosquitto Daemon** | **UNAVAILABLE** | Live port 1883 daemon not running. | `WireMockBroker` (real TCP socket level) and `InMemoryBroadcastTransport` provide deterministic testing. Real Mosquitto verified in Phase 5.3.3.1; multi-instance classified as `BLOCKED BY ENVIRONMENT`. |

---

## 5. Reusable Test Utilities

- `backend/tests/wire_mock_broker.py`: In-process MQTT 3.1.1 broker over real local TCP sockets with authentication, subscriptions, QoS 1 PUBACK capture, and disconnections.
- `backend/tests/load_generator.py`: `TelemetryLoadGenerator` generating realistic occupancy, headcount, acoustic, and heartbeat MQTT payloads.
- `frontend/src/services/realtime/testHarness.ts`: Deterministic event factory (`createSyntheticSeatOccupancyEvent`, `createSyntheticGatePassageEvent`, `createSyntheticHeadcountEvent`, etc.) with sequence numbering and reset capabilities.
- `frontend/src/data/mockData.ts`: Baseline floors, zones, seats, devices, activities, and KPIs for store resets.
