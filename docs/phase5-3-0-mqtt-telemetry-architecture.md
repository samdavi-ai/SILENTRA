# SILENTRA — PHASE 5.3.0: MQTT SUBSCRIBER ARCHITECTURE & MESSAGE CONTRACTS

**Project**: SILENTRA — Smart Library Intelligence & Monitoring System  
**Role**: Principal IoT Architect, MQTT Protocol Engineer & Backend Systems Designer  
**Starting Commit**: `2626e51` ("audit(api): complete Phase 5.2.1 API security, authorization & contract audit")  
**Execution Phase**: Phase 5.3.0 (Architecture and Message Contracts Only — Design Baseline)  
**Execution Date**: November 2026  

---

## 1. EXECUTIVE OVERVIEW & ARCHITECTURAL OBJECTIVE

Phase 5.3.0 establishes the canonical communication architecture, topic taxonomy, versioned JSON message contracts, and security boundaries connecting physical ESP32 microcontrollers to the SILENTRA backend.

This document serves as the formal specification for subsequent implementation phases:
- **Phase 5.3.1**: Device Provisioning, Authentication & Mosquitto ACL Configuration.
- **Phase 5.3.2**: Async MQTT Subscriber Daemon & Ingestion Engine.
- **Phase 5.3.3**: Telemetry Persistence, Deduplication & Real-Time Domain Integration.

### Strict Execution Boundary (Phase 5.3.0)
This phase is **architecture, contracts, and schema design only**.
- Zero MQTT subscriber code is implemented.
- Zero telemetry is ingested or persisted to PostgreSQL.
- Zero ESP32 firmware is flashed or altered.
- The prototype device `ESP32-DEV-PROTOTYPE-01` remains strictly **OFFLINE** and **UNCOMMISSIONED**.
- No runtime Mosquitto configuration is altered.

---

## 2. END-TO-END TELEMETRY INGESTION PIPELINE

The ingestion pipeline enforces strict separation between network transport, message validation, device authorization, business processing, and persistence.

```mermaid
flowchart TD
    subgraph Edge ["Physical IoT Edge"]
        ESP["ESP32 Microcontroller<br/>(Sensors: KW11-3Z, IR Beam, INMP441)"]
    end

    subgraph Transport ["Broker & Transport Layer"]
        TLS["mTLS 1.3 / TLS TCP<br/>Port 8883 / 1883"]
        Mosquitto["Eclipse Mosquitto Broker<br/>- Client Cert / Token Auth<br/>- Topic ACL Enforcement<br/>- LWT Availability State"]
    end

    subgraph Subscriber ["Backend MQTT Subscriber Daemon"]
        Conn["Transport Connection Manager<br/>(Auto-reconnect, Jittered Backoff)"]
        Parser["Message Parser & Wire Framing<br/>(UTF-8 Decode, Syntax Check)"]
        SchemaVal["Schema Contract Validator<br/>(JSON Schema Draft 2020-12)"]
        Authz["Device & Pin Authorization<br/>(Check Device & SensorAssignment DB)"]
        Dedup["Idempotency & Sequence Filter<br/>(Deduplication Cache, Sliding Window)"]
    end

    subgraph Domain ["Business Domain & Services"]
        OccService["OccupancyService<br/>(Seat Transition, Net Headcount)"]
        AcService["AcousticService<br/>(Calibrated vs Uncalibrated SPL)"]
        DevService["DeviceService<br/>(Heartbeat, Health, Uptime)"]
    end

    subgraph Persistence ["Persistence Layer"]
        PG[("PostgreSQL Database<br/>(Transactional Savepoints)")]
    end

    ESP -->|Authenticated Connect| TLS
    TLS --> Mosquitto
    Mosquitto -->|QoS 0/1 Dispatch| Conn
    Conn --> Parser
    Parser -->|Valid JSON| SchemaVal
    Parser -.->|Invalid Syntax| DLQ["Dead-Letter Quarantine"]
    SchemaVal -->|Matches Contract| Authz
    SchemaVal -.->|Schema Mismatch| DLQ
    Authz -->|Authorized| Dedup
    Authz -.->|Unknown / Spoofed| SecAlert["Security Rejection Log"]
    Dedup -->|Unique & In-Sequence| OccService
    Dedup -->|Unique & In-Sequence| AcService
    Dedup -->|Unique & In-Sequence| DevService
    Dedup -.->|Duplicate Message| AckDrop["Idempotent ACK & Drop"]
    OccService --> PG
    AcService --> PG
    DevService --> PG
```

### Pipeline Responsibility Boundaries:
1. **Broker Connection**: Manages TCP/TLS socket lifecycle, keepalive pings, and clean vs persistent sessions. Operates as an independent background daemon outside FastAPI HTTP request lifecycles.
2. **Device Authentication**: Authenticates client certificates (mTLS) or unique device tokens at the broker boundary. TCP connectivity is **never** accepted as proof of identity.
3. **Message Parsing**: Validates framing and UTF-8 encoding. Malformed JSON is quarantined immediately without crashing the daemon.
4. **Schema Validation**: Validates payloads against Draft 2020-12 JSON Schemas. Enforces required fields, UUID formats, timestamp standards, and allowed ranges.
5. **Device Authorization**: Validates that the publishing device is provisioned and active, and that the physical sensor (GPIO/I2S) is mapped to the target seat, zone, or gate in the database `sensor_assignments` table.
6. **Deduplication & Monotonicity**: Discards duplicate `message_id`s within a 10-minute sliding cache window. Verifies `sequence_number` monotonicity.
7. **Domain Processing**: Maps hardware events to domain models. Enforces provenance rules (hardware ingestion strictly assigns `data_origin = HARDWARE`).
8. **Persistence**: Transactional savepoint writes via SQLAlchemy repositories.

---

## 3. CANONICAL TOPIC HIERARCHY

All SILENTRA MQTT topics adhere to a strict hierarchical structure:
```
silentra/{env}/{building_id}/{domain}/{entity_id}/{channel_or_action}
```
- `{env}`: Environment identifier (`dev`, `staging`, `prod`).
- `{building_id}`: Facility code (e.g. `main-lib`).
- `{domain}`: Operational domain (`device`, `seat`, `gate`, `zone`).

### Topic Inventory Table

| Topic Pattern | Publisher | Subscriber | QoS | Retain | Payload Contract | Expected Frequency | Validation Rule |
|---|---|---|---|---|---|---|---|
| `silentra/{env}/{bld}/device/{device_id}/availability` | ESP32 / Broker LWT | Backend Subscriber | 1 | **True** | `device_availability.v1.json` | On connect (`ONLINE`) / On drop (`OFFLINE`) | Payload `device_id` must match topic and client auth. |
| `silentra/{env}/{bld}/device/{device_id}/heartbeat` | ESP32 | Backend Subscriber | 1 | False | `device_heartbeat.v1.json` | Periodic (every 60s) | `sequence_number >= 1`, valid heap/uptime. |
| `silentra/{env}/{bld}/seat/{seat_code}/occupancy` | ESP32 | Backend Subscriber | 1 | **False** | `occupancy_event.v1.json` | Event-driven (debounce $\ge 1500\text{ms}$) | Publishing device must own assigned pin for `seat_code`. Transient transition event (NEVER retained). |
| `silentra/{env}/{bld}/gate/{gate_id}/passage` | ESP32 | Backend Subscriber | 1 | False | `entry_exit_event.v1.json` | Event-driven (pedestrian transit) | Publishing device must own assigned IR beams. |
| `silentra/{env}/{bld}/zone/{zone_id}/noise` | ESP32 | Backend Subscriber | **0** | False | `acoustic_sample.v1.json` | Periodic (every 2.0s window) | `is_verified_spl` must be `false` from device. |
| `silentra/{env}/{bld}/device/{device_id}/diagnostics` | ESP32 | Backend Subscriber | 1 | False | `device_diagnostics.v1.json` | Asynchronous (errors, reboots) | Standardized error code pattern `ERR_[A-Z0-9_]+`. |
| `silentra/{env}/{bld}/device/{device_id}/cmd/display` | Backend | Target ESP32 only | 1 | False | `actuator_command_display.v1.json` | Asynchronous (occupancy / alert update) | Target device must be online and active. |
| `silentra/{env}/{bld}/device/{device_id}/cmd/buzzer` | Backend | Target ESP32 only | 1 | False | `actuator_command_buzzer.v1.json` | Asynchronous (noise breach notification) | Frequency clamped between 1000 and 5000 Hz. |
| `silentra/{env}/{bld}/device/{device_id}/ack/{cmd}` | ESP32 | Backend | 1 | False | Acknowledgment receipt | Asynchronous (command ack) | `command_id` must match pending command. |

### Subscription Policy
- **Backend Subscriber Subscription**: Scoped strictly to `silentra/{env}/{building_id}/#`.
- **Wildcard Minimization**: The subscriber never uses multi-level `#` across environments (e.g. `silentra/#` is strictly prohibited to prevent cross-environment contamination).
- **Client Topic ACLs**: A device authenticated as `ESP32-DEV-PROTOTYPE-01` can **only** write to its own device topics and the specific seat, gate, and zone topics mapped in `sensor_assignments`. It cannot publish to another device's topic.

---

## 4. MESSAGE CONTRACTS & SCHEMAS

All payloads are UTF-8 encoded JSON complying with **JSON Schema Draft 2020-12**. Schemas are located in `docs/mqtt/schemas/`.

### 4.1. Common Envelope Properties
Every message contract mandates the following invariant fields:
- `schema_version`: Semantic schema version string (`"1.0.0"`).
- `message_id`: UUID v4 string for globally unique message deduplication.
- `device_id`: Canonical alphanumeric device identifier matching database `device_code`.
- `timestamp`: ISO 8601 UTC timestamp string (`YYYY-MM-DDTHH:MM:SS.sssZ`).
- `data_origin`: Fixed string enum `"HARDWARE"`.

---

### 4.2. Contract Definitions & Representative Examples

#### 1. Device Availability (LWT & Connect)
- **Schema**: [`device_availability.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/device_availability.v1.schema.json)
- **Purpose**: Establishes whether the hardware controller is reachable. Used as the MQTT Last Will and Testament (LWT) payload registered on broker connect.
- **Example (LWT Disconnection)**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "e37bc21a-49bb-4261-9456-1d13c3b2e380",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "mac_address": "AA:BB:CC:DD:EE:01",
  "status": "OFFLINE",
  "reason": "CONNECTION_LOST",
  "timestamp": "2026-11-22T20:05:30.000Z",
  "data_origin": "HARDWARE"
}
```

#### 2. Device Heartbeat
- **Schema**: [`device_heartbeat.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/device_heartbeat.v1.schema.json)
- **Purpose**: Periodic operational health telemetry (every 60s) providing free memory, RF signal quality, CPU temperature, and per-pin diagnostic health.
- **Example**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "b18ce429-7d1a-4b92-9388-12d45a907101",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "mac_address": "AA:BB:CC:DD:EE:01",
  "sequence_number": 128,
  "firmware_version": "1.0.0-rc1",
  "uptime_seconds": 7200,
  "wifi_rssi_dbm": -62,
  "free_heap_bytes": 184320,
  "min_free_heap_ever_bytes": 142100,
  "cpu_temperature_celsius": 48.5,
  "timestamp": "2026-11-22T20:00:00.000Z",
  "data_origin": "HARDWARE",
  "sensors_healthy": {
    "GPIO_14": true,
    "GPIO_27": true,
    "GPIO_32": true,
    "GPIO_33": true,
    "I2S_PORT0": true
  }
}
```

#### 3. Seat Occupancy Event
- **Schema**: [`occupancy_event.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/occupancy_event.v1.schema.json)
- **Purpose**: Dispatched on chair occupancy change. Generated after hardware switch debounce ($\ge 1500\text{ms}$) on KW11-3Z microswitch.
- **Example**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "a9d7c814-1e5b-4822-a5e2-8924b104921f",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "seat_code": "FL01-ZNA-S001",
  "channel_or_pin": "GPIO_14",
  "sequence_number": 42,
  "is_occupied": true,
  "raw_state": 0,
  "debounce_duration_ms": 1500,
  "confidence_score": 1.0,
  "timestamp": "2026-11-22T20:01:15.250Z",
  "data_origin": "HARDWARE"
}
```

#### 4. Gate Passage Event
- **Schema**: [`entry_exit_event.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/entry_exit_event.v1.schema.json)
- **Purpose**: Directional optical gate event. Emitted when dual IR break-beam sequence confirms pedestrian transit.
- **Example**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "3c7b2a19-0f48-4e12-87a4-5690b23d91ea",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "gate_id": "FL01-GATE-MAIN",
  "floor_number": 1,
  "sequence_number": 89,
  "direction": "IN",
  "transit_duration_ms": 380,
  "beam_sequence": ["BEAM_A", "BEAM_B"],
  "confidence_score": 1.0,
  "timestamp": "2026-11-22T20:02:00.100Z",
  "data_origin": "HARDWARE"
}
```

#### 5. Acoustic Window Telemetry (INMP441 I2S)
- **Schema**: [`acoustic_sample.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/acoustic_sample.v1.schema.json)
- **Purpose**: Continuous 2.0s acoustic sampling. Segregates raw digital amplitudes from calibrated sound pressure levels.
- **Acoustic Integrity Invariant**: Edge devices **cannot** self-certify verified SPL. Devices must report `is_verified_spl = false`. Backend calibration configuration decides if `reported_db_spl` can be promoted to measured SPL.
- **Example**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "8f3b1a20-4e12-4c89-a931-1b2c3d4e5f60",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "zone_code": "ZN-01A",
  "channel_or_pin": "I2S_PORT0",
  "sequence_number": 512,
  "sample_window_ms": 2000,
  "raw_digital_rms": 1420.5,
  "raw_digital_peak": 4890.0,
  "reported_db_spl": 52.4,
  "is_device_calibrated": false,
  "calibration_profile_id": null,
  "is_verified_spl": false,
  "timestamp": "2026-11-22T20:02:02.000Z",
  "data_origin": "HARDWARE"
}
```

#### 6. Device Diagnostics
- **Schema**: [`device_diagnostics.v1.schema.json`](file:///C:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt/schemas/device_diagnostics.v1.schema.json)
- **Purpose**: Asynchronous reporting of hardware anomalies, I2S DMA buffer overruns, watchdog panics, or sensor faults.
- **Example**:
```json
{
  "schema_version": "1.0.0",
  "message_id": "7a8b9c0d-1e2f-3a4b-5c6d-7e8f9a0b1c2d",
  "device_id": "ESP32-DEV-PROTOTYPE-01",
  "sequence_number": 3,
  "error_code": "ERR_I2S_DMA_OVERFLOW",
  "severity": "WARNING",
  "component": "I2S_AUDIO",
  "diagnostic_message": "Audio DMA ring buffer 95% full during acoustic window processing.",
  "stack_watermark_bytes": 2048,
  "reset_reason": "SW_RESET",
  "timestamp": "2026-11-22T20:03:00.000Z",
  "data_origin": "HARDWARE"
}
```

---

## 5. DEVICE IDENTITY & SECURITY LIFECYCLE

### 5.1. Device Identity State Machine

```mermaid
stateDiagram-v2
    [*] --> UNPROVISIONED: Bare hardware module
    UNPROVISIONED --> PROVISIONED: Flash firmware, inject keypair
    PROVISIONED --> COMMISSIONED: Physical install & pin mapping verified in DB
    COMMISSIONED --> ACTIVE: First authenticated TLS handshake
    ACTIVE --> ACTIVE: Periodic heartbeats & telemetry
    ACTIVE --> COMMISSIONED: Offline disconnect (LWT triggered)
    ACTIVE --> REVOKED: Compromised key / decommissioned
    COMMISSIONED --> REVOKED: Hardware decommissioned
    REVOKED --> [*]: Credentials purged from ACL
```

1. **UNPROVISIONED**: Bare ESP32 module with default factory firmware; unknown to database.
2. **PROVISIONED**: Injected with unique device keypair and firmware; registered in `devices` table with `status = OFFLINE` and `is_active = False`.
3. **COMMISSIONED**: Physical installation completed on library floor. Pin mappings verified in `sensor_assignments` table. Device record set to `is_active = True` (remains `status = OFFLINE` until live connection).
4. **ACTIVE**: Authenticated TLS connection active on broker. Device publishing heartbeats and valid telemetry. `status = ONLINE`, `last_seen_at` actively refreshed.
5. **REVOKED**: Device key compromised, hardware stolen, or decommissioned. Broker ACL revokes access immediately. In-flight messages are rejected.

### 5.2. Authentication & Authorization Principles
- **No Static ID Trust**: Static device identifiers (`ESP32-DEV-PROTOTYPE-01`) are public routing identifiers, not authentication secrets.
- **Mutual TLS (mTLS) in Production**: In production, every ESP32 must authenticate via a unique X.509 client certificate signed by the SILENTRA internal CA.
- **Per-Device Broker Topic ACLs (Corrected in Phase 5.3.1)**:
  Generic substitution patterns (such as `pattern write silentra/%u/#`) are insufficient because `%u` is the authenticated username, not the device ID, and canonical entity topics (`seat/{seat_code}`, `gate/{gate_id}`) do not embed `device_id`.
  Mosquitto enforces explicit least-privilege per-device ACL rules generated from database sensor mappings (see `deploy/mosquitto/config/acl.example`):
  ```
  user dev_esp32_dev_prototype_01
  topic write silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/availability
  topic write silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/heartbeat
  topic write silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/diagnostics
  topic write silentra/+/+/seat/FL01-ZNA-S001/occupancy
  topic write silentra/+/+/seat/FL01-ZNA-S002/occupancy
  topic write silentra/+/+/gate/FL01-GATE-MAIN/passage
  topic write silentra/+/+/zone/ZN-01A/noise
  topic read silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/cmd/#
  topic write silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/ack/#
  ```
- **Anti-Spoofing Rule**: The backend subscriber verifies that the `device_id` inside the JSON payload strictly matches the authenticated MQTT client identifier `%u`. If mismatched, the message is dropped and a high-severity security alert is logged.

---

## 6. QUALITY OF SERVICE & DELIVERY SEMANTICS

| Telemetry Class | Selected QoS | Retain Policy | Delivery Rationale |
|---|---|---|---|
| **Device Availability (LWT)** | **QoS 1** | **Retained (`true`)** | Guarantees backend and dashboard immediately know if a device is online/offline upon connection. |
| **Seat Occupancy (Transition Event)** | **QoS 1** | **Not Retained (`false`)** | Historical occupancy transitions must NEVER be replayed as current state on reconnect. Retained state (if needed) is separated onto a dedicated state topic. |
| **Gate Passage** | **QoS 1** | **Not Retained (`false`)** | Transient passage events must not be re-processed on reconnection. QoS 1 ensures zero lost headcount entries. |
| **Acoustic Streaming** | **QoS 0** | **Not Retained (`false`)** | Continuous 2.0s streaming. If a sample is lost in transit, the next window arrives in 2 seconds. QoS 0 prevents broker buffer exhaustion. |
| **Acoustic Threshold Breach** | **QoS 1** | **Not Retained (`false`)** | Noise exceedances that trigger warning/critical state machines require guaranteed delivery. |
| **Device Heartbeat** | **QoS 1** | **Not Retained (`false`)** | Periodic health updates (60s). Retained heartbeats would display stale diagnostics. |
| **Actuator Commands** | **QoS 1** | **Not Retained (`false`)** | Commands must be confirmed by device; non-retained to prevent stale actuator triggering on reboot. |

### Deduplication Strategy:
- MQTT QoS 1 guarantees **at-least-once** delivery. Duplicate messages can and will occur during network reconnections.
- The subscriber maintains an in-memory sliding cache of `(device_id, message_id)` for 10 minutes.
- If a message arrives with an already processed `message_id`, the subscriber logs an idempotent skip and safely ignores the payload.

---

## 7. COMPREHENSIVE FAILURE & VALIDATION MATRIX

The subscriber daemon handles every failure mode explicitly. No message is silently dropped.

| Anomaly / Failure Mode | Ingestion Pipeline Action | Diagnostic Logging & Metrics |
|---|---|---|
| **Invalid JSON Syntax** | Reject immediately. Divert raw payload to Dead-Letter Queue (DLQ). | Warning: `JSON_SYNTAX_ERROR`, log payload snippet. Increment `mqtt_rejected_malformed_total`. |
| **Unsupported Schema Version** | Reject immediately. Divert to DLQ. | Warning: `UNSUPPORTED_SCHEMA_VERSION`, record received version. |
| **Unknown Device ID** | Reject immediately. Discard payload. | Security Alert: `UNAUTHORIZED_DEVICE_ID`, record IP and client ID. Increment `mqtt_security_violations_total`. |
| **Revoked Device** | Reject immediately. Discard payload. | Security Alert: `REVOKED_DEVICE_ATTEMPT`. |
| **Device ID $\ne$ MQTT Client ID** | Reject immediately (anti-spoofing breach). Discard payload. | High Security Alert: `DEVICE_IMPERSONATION_ATTEMPT`. |
| **Unassigned Sensor Pin** | Reject. Discard payload. | Error: `SENSOR_ASSIGNMENT_MISMATCH` (pin not mapped in database). |
| **Duplicate `message_id`** | Acknowledge MQTT and discard (idempotent no-op). | Debug: `DUPLICATE_MESSAGE_IGNORED`. Increment `mqtt_duplicate_messages_total`. |
| **Out-of-Order Sequence** | Process event, but flag anomaly if timestamp is older than last event. | Warning: `OUT_OF_ORDER_SEQUENCE` (`seq < last_seq`). |
| **Stale Timestamp (> 10m old)** | Process with delayed flag, or divert to history archive. | Notice: `STALE_TELEMETRY_RECORDED` (latency > threshold). |
| **Future Timestamp (> 60s ahead)**| Reject or clamp to server time with drift warning. | Warning: `CLOCK_DRIFT_EXCEEDED` (device clock unsynchronized). |
| **Oversized Payload (> 16 KB)** | Reject immediately before JSON parsing. | Error: `PAYLOAD_SIZE_LIMIT_EXCEEDED`. |
| **Missing Required Fields** | Reject. Divert to DLQ. | Warning: `SCHEMA_VALIDATION_ERROR` (missing required keys). |
| **Acoustic Self-Verification Claim** | Force `is_verified_spl = false`. Ingest as uncalibrated sample. | Notice: `UNAUTHORIZED_SPL_CLAIM_DOWNGRADED`. |
| **Database Unavailable** | Pause MQTT message consumption. Hold unacknowledged in broker QoS 1 buffer. | Critical: `DATABASE_UNAVAILABLE_BACKPRESSURE_ACTIVE`. |
| **Broker Disconnection** | Trigger async reconnection loop with exponential backoff & jitter. | Error: `MQTT_BROKER_DISCONNECTED`. Increment `mqtt_reconnect_attempts_total`. |

---

## 8. DOMAIN MAPPING & INTEGRITY PRESERVATION

The subscriber maps incoming hardware telemetry directly to existing Phase 5.1 database entities and Phase 5.2 domain services.

### 8.1. Seat Occupancy Mapping
- Inbound: `occupancy_event.v1.json` on `silentra/{env}/{bld}/seat/{seat_code}/occupancy`.
- Lookup: `SeatRepository.get_by_code(seat_code)` $\rightarrow$ retrieves `seat_id` and `current_status`.
- Verification: Verifies `SensorAssignment` links `payload.device_id` and `payload.channel_or_pin` to `seat_id`.
- Persistence: Inserts `OccupancyEvent`:
  - `seat_id = seat.id`
  - `previous_status = seat.status`
  - `new_status = SeatStatus.OCCUPIED if payload.is_occupied else SeatStatus.AVAILABLE`
  - `event_source = EventSource.HARDWARE`
  - `raw_reading_value = str(payload.raw_state)`
  - `confidence_score = payload.confidence_score`
  - `event_timestamp = payload.timestamp`
- Mutation: Updates `seat.status = new_status` and `seat.last_update_timestamp = payload.timestamp`.

### 8.2. Gate Passage Mapping
- Inbound: `entry_exit_event.v1.json` on `silentra/{env}/{bld}/gate/{gate_id}/passage`.
- Lookup: `FloorRepository.get_by_number(payload.floor_number)` $\rightarrow$ `floor_id`.
- Persistence: Inserts `EntryExitEvent`:
  - `floor_id = floor.id`
  - `gate_identifier = payload.gate_id`
  - `direction = GateDirection[payload.direction]`
  - `event_source = EventSource.HARDWARE`
  - `transit_duration_ms = payload.transit_duration_ms`
  - `event_timestamp = payload.timestamp`
- Consequence: Directional live headcount query `SUM(IN) - SUM(OUT)` in `OccupancyService` automatically incorporates the new passage event without altering synthetic data models.

### 8.3. Acoustic Sample Mapping
- Inbound: `acoustic_sample.v1.json` on `silentra/{env}/{bld}/zone/{zone_code}/noise`.
- Lookup: `ZoneRepository.get_by_code(zone_code)` $\rightarrow$ retrieves `zone_id`, `floor_id`, and `noise_threshold_db`.
- Decibel Calculation:
  - If `payload.reported_db_spl` is present AND `SensorAssignment` has an approved calibration profile in the backend: `measured_db = payload.reported_db_spl`, `calibration_status = CalibrationStatus.CALIBRATED`, `is_verified_spl = True`.
  - Otherwise: `measured_db = payload.reported_db_spl`, `calibration_status = CalibrationStatus.UNCALIBRATED`, `is_verified_spl = False`.
- Persistence: Inserts `NoiseReading`:
  - `floor_id = zone.floor_id`
  - `zone_id = zone.id`
  - `device_id = device.id`
  - `measured_db = measured_db`
  - `estimated_db = None` (preserves strict mutual exclusivity)
  - `is_exceeded = (measured_db >= zone.noise_threshold_db) if measured_db else False`
  - `data_origin = AcousticDataOrigin.HARDWARE`
  - `sample_window_ms = payload.sample_window_ms`
  - `reading_timestamp = payload.timestamp`
- Protection: The Phase 4 frontend acoustic simulation and 2D/3D propagation models remain completely independent and uncorrupted.

---

## 9. SUBSCRIBER LIFECYCLE & FASTAPI INTEGRATION DESIGN

The MQTT subscriber service is designed as an asynchronous, non-blocking background worker managed through FastAPI's `lifespan` hook.

### Lifecycle Phases:
1. **Application Startup (`lifespan`)**:
   - FastAPI server boots HTTP listeners.
   - Subscriber task is spawned via `asyncio.create_task(subscriber.start())`.
   - Subscriber initializes client with client ID: `settings.MQTT_CLIENT_ID` (`silentra_backend_srv`).
   - Connects to broker with TCP keepalive ($60\text{s}$) and TLS settings.
   - Subscribes to canonical pattern: `silentra/{env}/{building_id}/#`.
2. **Reconnection & Backoff**:
   - If broker connection drops, subscriber initiates reconnect loop with exponential backoff:
     $$\text{backoff} = \min(60.0, 1.0 \times 2^{\text{attempt}}) + \text{jitter}$$
   - HTTP API continues serving cached and database records normally; diagnostic probe `/api/v1/health/mqtt` reports `status = unhealthy` during outage.
3. **Graceful Shutdown**:
   - On application termination signal (`SIGINT`, `SIGTERM`), FastAPI lifespan triggers `await subscriber.stop()`.
   - Subscriber un-subscribes, flushes pending database transactions, closes MQTT network loop, and disconnects cleanly.

---

## 10. OBSERVABILITY & SECURITY MONITORING

1. **Structured Ingestion Logging**:
   - Every rejected message logs: `topic`, `message_id`, `device_id`, `rejection_reason`, and `timestamp`.
   - All logging is credential-safe: tokens, passwords, and raw acoustic audio buffers are **never** logged.
2. **Prometheus Telemetry Metrics (Phase 5.3 Implementation Target)**:
   - `silentra_mqtt_messages_received_total{domain, status}`
   - `silentra_mqtt_message_processing_seconds{domain}`
   - `silentra_mqtt_duplicate_messages_total`
   - `silentra_mqtt_reconnect_attempts_total`
   - `silentra_mqtt_security_violations_total{violation_type}`
3. **Health Reporting**:
   - Real-time probe `GET /api/v1/health/mqtt` reflects live broker connection state.

---

## 11. TESTING & VALIDATION STRATEGY

### Verification Plan for Subsequent Implementation Phases:
1. **Contract Schema Tests**: Validate that all incoming test payloads validate against `docs/mqtt/schemas/*.schema.json`.
2. **Device Spoofing Tests**: Simulate message where payload `device_id != mqtt_client_id` $\rightarrow$ verify immediate rejection.
3. **Sensor Assignment Mismatch Tests**: Simulate GPIO 14 published for an unassigned seat $\rightarrow$ verify rejection and security log.
4. **Duplicate Idempotency Tests**: Inject identical `message_id` twice within 100ms $\rightarrow$ verify second message is acknowledged and skipped without duplicate DB row.
5. **Acoustic Calibration Downgrade Tests**: Inject payload claiming `is_verified_spl = true` $\rightarrow$ verify backend sets `is_verified_spl = false`.
6. **Broker Outage Resiliency Tests**: Terminate Mosquitto container while subscriber is running $\rightarrow$ verify backoff loop; restore container and verify auto-reconnection and zero message loss for buffered QoS 1 messages.

---

## 12. OUTSTANDING DECISIONS & IMPLEMENTATION RISKS

1. **Broker Authentication Mechanism**:
   - *Option A*: Mosquitto Dynamic Security Plugin with username/password hashes and JSON-RPC admin API.
   - *Option B*: Full X.509 mutual TLS (mTLS) with client certificate verification.
   - *Recommendation*: Use Option A in local development and staging (`deploy/mosquitto/config/mosquitto.conf`), and mandate Option B (mTLS) for enterprise production deployments.
2. **Hardware Prototype Readiness**:
   - `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `UNCOMMISSIONED` in the database.
   - Physical commissioning occurs only when physical bench hardware is wired and flashed in Phase 5.3.1.

---

## 13. PHASE 5.3.1 READINESS DECISION

All contracts, schemas, topic hierarchies, and security boundaries are fully documented, structurally validated, and cataloged.

**Recommendation**: **PROCEED TO PHASE 5.3.1 (DEVICE AUTHENTICATION, MOSQUITTO ACL & PROVISIONING)** upon explicit user instruction.
