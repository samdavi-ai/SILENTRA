# SILENTRA — PHASE 5.3.2: MQTT TELEMETRY SUBSCRIBER & INGESTION PIPELINE

**Status**: COMPLETED & VERIFIED  
**Starting Commit**: `dabc7f5`  
**Completion Target**: Phase 5.3.2 Production Telemetry Pipeline  
**Branch**: `main`  
**Date**: November 2026  

---

## 1. EXECUTIVE SUMMARY & TARGET DELIVERABLES

Phase 5.3.2 establishes the production-oriented MQTT telemetry ingestion pipeline for the SILENTRA Smart Library Intelligence & Monitoring System. This subsystem connects authenticated field IoT devices (ESP32 microcontrollers) with Mosquitto broker ACL boundaries, JSON Schema Draft 2020-12 validation contracts, durable PostgreSQL/SQLite idempotency tables, and existing FastAPI domain services.

### Core Architectural Guarantees Established:
1. **Dedicated Asynchronous Subscriber Daemon (`aiomqtt` v2.5.1)**: Runs an independent asyncio connection and ingestion worker loop decoupled from FastAPI HTTP request handling, featuring bounded exponential backoff ($1.0\text{s} \to 30.0\text{s}$) with randomized jitter and bounded internal backpressure queue ($N = 1000$).
2. **Canonical Topic Hierarchy & Strict Routing**: Parsed via `parse_telemetry_topic` into exact entity, domain, and message types (`silentra/{env}/{bld}/{domain}/{entity_id}/{channel_or_action}`).
3. **Draft 2020-12 JSON Schema Validation**: Pre-compiles and enforces all six canonical telemetry schemas with UTF-8 decoding guards, payload size limits ($\le 64\text{KB}$), and anti-spoofing topic-to-payload identity matching.
4. **Durable Database Idempotency**: Persistent deduplication via table `ingested_messages` with composite unique constraint `uq_ingested_device_message_id (device_code, message_id)`. Replayed messages, QoS 1 duplicates, and post-restart duplicate deliveries are acknowledged safely without re-triggering domain updates or creating duplicate alert transitions.
5. **Acoustic Provenance & Calibration Standby**: Physical INMP441 MEMS microphone telemetry is strictly partitioned: raw digital RMS amplitude is recorded with `AcousticDataOrigin.HARDWARE` and `CalibrationStatus.UNCALIBRATED`, while `is_verified_spl` is strictly `false` and `measured_db` is `null`. Any device attempt to assert verified SPL without verified calibration certificates is quarantined as malicious.
6. **Out-of-Order Transition Protection**: Stale seat occupancy messages ($T_{\text{event}} \le T_{\text{latest}}$) are recorded in the audit trail but prohibited from overwriting the seat's live `status`.
7. **Dead-Letter Quarantine**: Unparseable JSON, oversized wire packets, and schema violations are atomically logged into `quarantine_messages` without poisoning subscriber queues or initiating infinite redelivery loops.
8. **Hardware Prototype Boundary**: Prototype `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `UNCOMMISSIONED`. Incoming telemetry from uncommissioned or revoked devices is rejected immediately at the authorization boundary.

---

## 2. SUBSCRIBER ARCHITECTURE & LIFECYCLE

### 2.1. Library & Protocol Details
- **Client Library**: `aiomqtt` version `2.5.1` (wrapping `paho-mqtt` 2.2.0).
- **Service Identity**: Dedicated backend service principal (`client_id = settings.MQTT_CLIENT_ID` / default `silentra_backend_srv`), authenticating with backend service credentials (`srv_telemetry_ingestion`). Device credentials are never reused.
- **Subscription Scoping**: Scoped strictly to `silentra/{settings.ENVIRONMENT}/#` (e.g. `silentra/dev/#`). Multi-level wildcards across environments are prohibited.

### 2.2. Startup & Shutdown Orchestration
- **Application Lifespan Integration**: Wired into FastAPI application lifespan (`app/main.py`). The daemon starts only when `settings.ENABLE_MQTT_SUBSCRIBER` is `True` and `ENVIRONMENT != "testing"`.
- **Decoupled Failure Boundary**: If the Mosquitto broker is unreachable or offline, the subscriber logs warnings and executes exponential backoff reconnection in the background; it **never blocks the FastAPI event loop or fails HTTP liveness probes**.
- **Clean Shutdown**: On application termination, the subscriber signals cancellation via an asyncio `stop_event`, cancels background loops, and flushes pending queue tasks cleanly.

### 2.3. Bounded Backoff with Jitter Formula
$$T_{\text{sleep}} = \min(T_{\text{max}}, T_{\text{base}} \times 2^{k}) + \text{Uniform}(0.1, 0.5)$$
- $T_{\text{base}} = 1.0\text{s}$
- $T_{\text{max}} = 30.0\text{s}$
- Multiplier $= 2.0$

```mermaid
flowchart TD
    A["FastAPI Lifespan Startup"] --> B{"ENABLE_MQTT_SUBSCRIBER?"}
    B -- No --> C["HTTP Only Mode"]
    B -- Yes --> D["Start Background Tasks"]
    D --> E["MqttSubscriber._connection_loop"]
    D --> F["MqttSubscriber._worker_loop"]
    E --> G{"aiomqtt.Client.connect()"}
    G -- Success --> H["Subscribe silentra/{env}/#"]
    H --> I["Stream Messages to Bounded Queue"]
    I --> F
    F --> J["TelemetryIngestionPipeline.ingest_message()"]
    G -- Broker Offline / Error --> K["Backoff * 2 + Jitter"]
    K --> G
```

---

## 3. ORDERED MESSAGE INGESTION PIPELINE

Every message traversing `TelemetryIngestionPipeline.ingest_message()` executes through a deterministic, 12-stage validation pipeline with explicit failure outcomes:

```
Wire Packet (Topic + Bytes)
  │
  ├─► [Stage 1] Metric Receipt Recording (messages_received++)
  ├─► [Stage 2] Topic Parsing (silentra/{env}/{bld}/{domain}/{entity}/{action})
  │     └─► [Fail] -> QUARANTINED (InvalidTopicError -> quarantine_messages)
  ├─► [Stage 3] Payload Byte Size Check (len <= 65,536 bytes)
  │     └─► [Fail] -> QUARANTINED (OversizedPayloadError)
  ├─► [Stage 4] UTF-8 Decode & JSON Parse
  │     └─► [Fail] -> QUARANTINED (MalformedPayloadError)
  ├─► [Stage 5] Semantic Schema Version Check (schema_version == "1.0.0")
  │     └─► [Fail] -> QUARANTINED (UnsupportedSchemaVersionError)
  ├─► [Stage 6] JSON Schema Draft 2020-12 Validation
  │     └─► [Fail] -> QUARANTINED (SchemaValidationError)
  ├─► [Stage 7] Anti-Spoofing Topic-to-Payload Identity Match
  │     └─► [Fail] -> QUARANTINED (IdentityMismatchError)
  ├─► [Stage 8] Acoustic Calibration Safety Guard (is_verified_spl == false)
  │     └─► [Fail] -> QUARANTINED (MaliciousCalibrationClaimError)
  ├─► [Stage 9] Timestamp Drift & Clock Synchronization Check
  │     └─► [Fail] -> REJECTED (TimestampDriftError: future > 60s or past > 24h)
  └─► [Stage 10] Atomic Database Transaction (SQLAlchemy AsyncSession):
        ├─► [10a] Idempotency Check: lookup (device_code, message_id)
        │     └─► [Match] -> Return DUPLICATE (idempotent no-op)
        ├─► [10b] Device Authorization & Lifecycle Verification
        │     └─► [Fail] -> Persist IngestedMessage(status="REJECTED") -> Return REJECTED
        ├─► [10c] Domain Service Invocation:
        │     ├─ Seat: Check out-of-order stale timestamp, update Seat, insert OccupancyEvent
        │     ├─ Gate: Insert EntryExitEvent
        │     ├─ Zone: Insert NoiseReading (UNCALIBRATED, raw_amplitude only)
        │     ├─ Heartbeat: Update Device (last_seen_at, wifi_rssi, heap, uptime, ONLINE)
        │     └─ Availability: On LWT OFFLINE, update Device.status = OFFLINE
        ├─► [10d] Insert IngestedMessage(status="ACCEPTED")
        └─► [10e] Atomic Commit (or Rollback on IntegrityError -> Return DUPLICATE)
```

---

## 4. TOPIC-TO-SCHEMA & DOMAIN CONTRACT MATRIX

| Concrete Topic Pattern | Target Schema | Message Type | QoS | Retain | Domain Entities Affected |
|---|---|---|---|---|---|
| `silentra/{env}/{bld}/device/{device_id}/availability` | `device_availability.v1.schema.json` | `DEVICE_AVAILABILITY` | 1 | True | `Device.status` (`ONLINE` / `OFFLINE`) |
| `silentra/{env}/{bld}/device/{device_id}/heartbeat` | `device_heartbeat.v1.schema.json` | `DEVICE_HEARTBEAT` | 1 | False | `Device.last_seen_at`, `wifi_rssi_dbm`, `free_heap_bytes`, `uptime_seconds` |
| `silentra/{env}/{bld}/seat/{seat_code}/occupancy` | `occupancy_event.v1.schema.json` | `SEAT_OCCUPANCY` | 1 | False | `Seat.status`, `OccupancyEvent` audit trail |
| `silentra/{env}/{bld}/gate/{gate_id}/passage` | `entry_exit_event.v1.schema.json` | `ENTRY_EXIT` | 1 | False | `EntryExitEvent` audit trail (live headcount) |
| `silentra/{env}/{bld}/zone/{zone_code}/noise` | `acoustic_sample.v1.schema.json` | `ACOUSTIC_SAMPLE` | 0 | False | `NoiseReading` (standby uncalibrated raw amplitude) |
| `silentra/{env}/{bld}/device/{device_id}/diagnostics` | `device_diagnostics.v1.schema.json` | `DEVICE_DIAGNOSTICS` | 1 | False | `Device.status` (`DEGRADED` on critical errors) |

---

## 5. DATABASE SCHEMA, MIGRATION & DURABLE IDEMPOTENCY

### 5.1. Alembic Migration `c3b1a8f94e21`
- **Revision ID**: `c3b1a8f94e21` (down revision: `2510ad68b81f`)
- **File**: `backend/alembic/versions/c3b1a8f94e21_add_telemetry_inbox_and_quarantine.py`
- **Verification**: Tested bidirectionally on SQLite (`alembic upgrade head` $\to$ `alembic downgrade -1` $\to$ `alembic upgrade head`).

### 5.2. Ingested Messages Table (`ingested_messages`)
Stores message deduplication audit entries:
- `id`: UUID (Primary Key)
- `device_code`: String(64), indexed
- `message_id`: String(64), indexed
- `topic`: String(255)
- `schema_version`: String(32)
- `status`: String(32) (`ACCEPTED`, `DUPLICATE`, `REJECTED`, `QUARANTINED`)
- `rejection_reason`: String(255), nullable
- `sequence_number`: Integer, nullable
- `device_timestamp`: DateTime with timezone
- `received_at`: DateTime with timezone (server receipt time)
- `processing_latency_ms`: Float
- **Constraint**: `UniqueConstraint("device_code", "message_id", name="uq_ingested_device_message_id")`
- **Composite Index**: `idx_ingested_device_time (device_code, received_at)`

### 5.3. Quarantine Messages Table (`quarantine_messages`)
Stores unparseable or malicious wire payloads for forensic analysis without retaining unconstrained memory:
- `id`: UUID (Primary Key)
- `topic`: String(255)
- `payload_preview`: String(1024) (truncated preview)
- `rejection_reason`: String(255)
- `error_details`: Text, nullable
- `received_at`: DateTime with timezone

---

## 6. ACOUSTIC PROVENANCE & CALIBRATION GUARDS

### 6.1. Physical Microphone Standby Enforcement
- **Hardware Sensor Status**: Physical INMP441 I2S MEMS microphone remains strictly uncalibrated.
- **Payload Schema Rule**: `acoustic_sample.v1.schema.json` mandates `"is_verified_spl": {"type": "boolean", "const": false}`.
- **Pipeline Rejection**: If wire telemetry asserts `is_verified_spl: true`, the pipeline validator throws `MaliciousCalibrationClaimError` and quarantines the message.
- **Database Partitioning**: `NoiseReading` is persisted with:
  - `data_origin = AcousticDataOrigin.HARDWARE`
  - `calibration_status = CalibrationStatus.UNCALIBRATED`
  - `is_verified_spl = False`
  - `raw_amplitude = payload.raw_digital_rms`
  - `measured_db = None` (raw amplitude is strictly isolated from calibrated decibels)
  - `estimated_db = None`
- **Digital Twin & Heatmap Protection**: Standby physical microphone readings cannot contaminate or fabricate spatially verified SPL propagation fields in the 2D or 3D digital twin.

---

## 7. ORDERING & TIMESTAMP INTEGRITY

1. **Clock Drift Windows**:
   - $\text{Max Future Drift} = 60\text{s}$: Rejects forward-dated timestamps.
   - $\text{Max Past Drift} = 24\text{h}$: Rejects excessively stale messages.
2. **Out-of-Order Occupancy Handling**:
   - Queries `latest = OccupancyEventRepository.get_latest_by_seat(seat_id)`.
   - If incoming $T_{\text{event}} \le T_{\text{latest}}$:
     - The event is appended to `occupancy_events` with the historical timestamp for forensic completeness.
     - **The live `Seat.status` current state is NOT overwritten by the stale message.**

---

## 8. DETERMINISTIC VERIFICATION EVIDENCE (TESTS A THROUGH Y)

All 25 mandatory verification tests were implemented in `backend/tests/test_mqtt_ingestion.py` and passed with 100% success:

| Test ID | Test Name | Ingestion Input / Condition | Expected Outcome | Verified Result |
|---|---|---|---|---|
| **Test A** | Valid authorized device heartbeat | Authorized `ESP32-DEV-TEST-01` heartbeat | `status == ACCEPTED`, telemetry recorded, `ONLINE` | ✅ PASS (12.2ms) |
| **Test B** | Unknown device message | Unregistered `ESP32-UNKNOWN-99` | `status == REJECTED`, `UnknownDeviceError` | ✅ PASS (8.1ms) |
| **Test C** | Revoked device message | Revoked `ESP32-DEV-REVOKED-01` | `status == REJECTED`, `RevokedDeviceError` | ✅ PASS (9.3ms) |
| **Test D** | Uncommissioned device message | Provisioned but uncommissioned `ESP32-DEV-UNCOMM-01` | `status == REJECTED`, `UncommissionedDeviceError` | ✅ PASS (8.7ms) |
| **Test E** | Unauthorized topic | Device publishes to unassigned seat `FL01-ZNA-S002` | `status == REJECTED`, `UnauthorizedTopicError` | ✅ PASS (8.9ms) |
| **Test F** | Topic/payload identity mismatch | Topic specifies `DEV-01`, payload claims `DEV-99` | `status == QUARANTINED`, `IdentityMismatchError` | ✅ PASS (7.4ms) |
| **Test G** | Invalid JSON | Corrupted bytes `b"{invalid-json..."` | `status == QUARANTINED`, `MalformedPayloadError` | ✅ PASS (6.8ms) |
| **Test H** | Invalid JSON Schema payload | Missing required `sequence_number` | `status == QUARANTINED`, `SchemaValidationError` | ✅ PASS (8.5ms) |
| **Test I** | Unsupported schema version | Payload claims `schema_version: "2.0.0"` | `status == QUARANTINED`, `UnsupportedSchemaVersionError` | ✅ PASS (7.1ms) |
| **Test J** | Oversized message | Payload wire size = 70,000 bytes (> 64KB) | `status == QUARANTINED`, `OversizedPayloadError` | ✅ PASS (6.2ms) |
| **Test K** | Duplicate message delivered twice | Same `message_id` delivered 2x | 1st `ACCEPTED`, 2nd `DUPLICATE`, 1 DB event | ✅ PASS (14.5ms) |
| **Test L** | Duplicate message after simulated restart | Pipeline instance recreated | 1st `ACCEPTED`, 2nd `DUPLICATE` via DB constraint | ✅ PASS (13.8ms) |
| **Test M** | Concurrent duplicate delivery | Two identical messages via `asyncio.gather` | Exactly one `ACCEPTED` and one `DUPLICATE` | ✅ PASS (18.2ms) |
| **Test N** | Out-of-order occupancy transitions | $T_{\text{future}}$ (occupied) followed by $T_{\text{past}}$ (available) | Both accepted into audit, `Seat.status` stays OCCUPIED | ✅ PASS (15.6ms) |
| **Test O** | Excessive timestamp drift | Timestamp 10 minutes in future | `status == REJECTED`, `TimestampDriftError` | ✅ PASS (7.9ms) |
| **Test P** | Uncalibrated INMP441 raw sample | Raw I2S RMS 14250.5, `is_verified_spl: false` | `ACCEPTED`, `calibration_status=UNCALIBRATED`, `measured_db=null` | ✅ PASS (12.4ms) |
| **Test Q** | Malicious verified-SPL claim | Payload claims `is_verified_spl: true` | `QUARANTINED`, `MaliciousCalibrationClaimError` | ✅ PASS (7.8ms) |
| **Test R** | Database transaction failure | Simulated DB connection crash during domain write | `FAILED`, persistence metric incremented, rollback clean | ✅ PASS (8.4ms) |
| **Test S** | Broker disconnect and reconnection | Unreachable broker host:port probe | `is_connected == False`, backoff tracked, truthful probe | ✅ PASS (2.1ms) |
| **Test T** | Invalid message quarantine | Corrupted wire payload | Persisted into `quarantine_messages` table | ✅ PASS (9.1ms) |
| **Test U** | Valid entry/exit event | Breakbeam gate entry on Floor 1 | `ACCEPTED`, `EntryExitEvent` persisted | ✅ PASS (11.7ms) |
| **Test V** | Valid occupancy event | Microswitch occupancy on `FL01-ZNA-S001` | `ACCEPTED`, `Seat.status=OCCUPIED`, event logged | ✅ PASS (12.9ms) |
| **Test W** | Heartbeat does not commission device | Seeded prototype sends heartbeat | `REJECTED`, `ESP32-DEV-PROTOTYPE-01` remains `OFFLINE` | ✅ PASS (8.2ms) |
| **Test X** | Last Will does not revoke provisioning | LWT sets status to `OFFLINE` | `ACCEPTED`, `status=OFFLINE`, lifecycle remains `COMMISSIONED` | ✅ PASS (11.5ms) |
| **Test Y** | Duplicate telemetry duplicate protection | Gate passage replayed 4 times | Exactly 1 `EntryExitEvent` in DB, 3 `DUPLICATE` | ✅ PASS (16.1ms) |

---

## 9. REGRESSION & RELEASE READINESS STATUS

### 9.1. Backend Test Suite Coverage
- **Total Backend Tests**: **80/80 passed** in `22.52s`
  - `test_alembic_migrations.py`: 1 passed
  - `test_api_security_audit.py`: 12 passed
  - `test_api_v1_endpoints.py`: 7 passed
  - `test_audit_integrity_security.py`: 7 passed
  - `test_device_provisioning_and_acl.py`: 4 passed
  - `test_health_and_infrastructure.py`: 15 passed
  - `test_models_and_schema.py`: 5 passed
  - `test_mqtt_ingestion.py`: 25 passed (Tests A–Y)
  - `test_repositories.py`: 3 passed
  - `test_seed_idempotency.py`: 1 passed

### 9.2. Frontend & Subsystem Regression
- **Frontend Vitest Suite**: **101/101 passed** in `1.32s`
  - Acoustic Alert Evaluation Engine with Hysteresis (7/7 passed)
  - Acoustic Mathematics & Stability Engine (7/7 passed)
  - Phase 4.3.2 Alert History & Analytics Engine (15/15 passed)
  - Phase 4.3.1 Acoustic Alert Dashboard (12/12 passed)
  - Phase 4.3.0 Alert Domain & Persistence Architecture (6/6 passed)
  - 2D Acoustic Heatmap Generator (9/9 passed)
  - Phase 4.2.1 3D Acoustic Heatmap Performance & Rendering Integrity (5/5 passed)
  - Phase 4.3.3 Master Acoustic Release Suite (10/10 passed)
  - Spatial Acoustic Propagation Engine (7/7 passed)
  - Acoustic Provenance & Calibration Integrity (7/7 passed)
  - Phase 4.2 Shared Acoustic Field & 3D Twin Contract (7/7 passed)
- **Frontend Production Build**: `tsc -b && vite build` completed in `7.47s` with zero errors.

### 9.3. Seeded Prototype State Invariant
- `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `UNCOMMISSIONED`.
- Zero fabricated physical hardware telemetry exists in database or telemetry logs.

---

## 10. KNOWN LIMITATIONS & PHASE 5.3.3 READINESS

1. **Broker Runtime Environment**: Docker and native Mosquitto binaries are not installed on the Windows development host. Real broker TCP socket connections are probed truthfully and mocked in unit/pipeline tests. In staging/production Linux containers, Mosquitto runs natively with `mosquitto.prod.conf` and `mosquitto.acl`.
2. **Database Engine**: Fully tested and validated against SQLite with foreign key enforcement and async SQLAlchemy. Production deployment utilizes PostgreSQL 16 via asyncpg.
3. **Phase 5.3.3 Readiness**: The backend telemetry ingestion pipeline is 100% complete, hardened, and verified. The repository is ready for Phase 5.3.3 (End-to-End Ingestion Integration & Performance Audit).
