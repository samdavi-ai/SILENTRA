# SILENTRA — Phase 4.3.0: Acoustic Alert Domain & Persistence Architecture Report

**Project**: SILENTRA — Smart Library Intelligence & Monitoring System  
**Phase**: 4.3.0 — Acoustic Alert Domain Model, Lifecycle State Machine & Persistence Architecture  
**Date**: November 22, 2026  
**Status**: APPROVED & VERIFIED  

---

## 1. Executive Summary

Phase 4.3.0 establishes the canonical domain model, deterministic lifecycle state machine, auditable transition log, and decoupled persistence architecture for acoustic monitoring events within SILENTRA.

Prior to Phase 4.3.0, the acoustic alert evaluator operated as an ephemeral in-memory hysteresis check with basic active/resolved status flags. Phase 4.3.0 elevates this to an enterprise-grade monitoring domain:
1. **Canonical Domain Model**: Fully represents the lifecycle of an acoustic event with strongly typed enums, explicit metric units (dB SPL / ISO 8601 UTC / ms), provenance metadata, cumulative exceedance and recovery durations, peak observed decibels, and monotonic event versions.
2. **Deterministic Lifecycle State Machine**: Explicitly formalizes transitions across seven states (`NORMAL`, `WARNING`, `CRITICAL`, `ACKNOWLEDGED`, `ESCALATED`, `DE_ESCALATED`, and `RESOLVED`) with dual-threshold hysteresis deadbands to completely suppress alert chattering and flapping.
3. **Immutable Audit Trail & Provenance**: Every state transition generates an immutable `AcousticAlertTransition` record capturing the triggering reading, observed dB, threshold dB, previous status, new status, timestamp, sequence number, and data origin (`HARDWARE`, `DEMO`, or `ESTIMATED`).
4. **Decoupled Persistence Architecture**: Introduces the `AlertRepository` interface and an isolated `InMemoryAlertRepository` development adapter that supports optimistic concurrency, duplicate reading suppression, multi-parameter querying, and retention pruning without prematurely coupling to FastAPI, MQTT, or PostgreSQL.
5. **Rigorous Verification**: 15 deterministic unit tests covering the entire alert domain, 64/64 total project unit tests passing across 8 suites, 11/11 Phase 3 regression checks passing, and production build verification (`tsc -b && vite build`).

---

## 2. Canonical Alert Domain Model

The canonical domain model separates the **Alert Entity** (`AcousticAlert`), the **Zone Evaluation State** (`ZoneAlertState`), and the **Immutable Audit Records** (`AcousticAlertTransition`).

### 2.1 Entity: `AcousticAlert`

```typescript
export interface AcousticAlert {
  alertId: string;                        // Unique identity of the alert record (e.g. alert-zone-1a-1763805600000)
  eventId: string;                        // Stable identity maintained across escalation, de-escalation, and recovery
  floorId: string;                        // Architectural floor boundary (e.g. 'floor-1')
  zoneId: string;                         // Unique zone identifier (e.g. 'zone-1a')
  zoneCode: string;                       // Human-readable zone code (e.g. 'ZN-01A')
  alertLevel: AlertLevel;                 // Backward compatibility ('WARNING' | 'CRITICAL')
  alertSeverity: AlertSeverity;           // 'WARNING' | 'CRITICAL'
  lifecycleStatus: AlertLifecycleStatus;  // 'NORMAL' | 'WARNING' | 'CRITICAL' | 'ACKNOWLEDGED' | 'ESCALATED' | 'DE_ESCALATED' | 'RESOLVED'
  thresholdDb: number;                    // Active decibel threshold (dB)
  triggerThresholdDb: number;             // Trigger threshold at which violation activates (dB)
  recoveryThresholdDb: number;            // Recovery threshold below which violation resolves/de-escalates (dB)
  observedDb: number;                     // Most recently observed sound pressure level (dB SPL or estimated dB)
  maxObservedDb: number;                  // Maximum acoustic level recorded during event lifecycle (dB)
  startTimestamp: string;                 // ISO 8601 UTC timestamp of exceedance onset
  lastUpdateTimestamp: string;            // ISO 8601 UTC timestamp of latest telemetry update
  durationMs: number;                     // Total active event duration in milliseconds
  cumulativeExceedanceDurationMs: number; // Total sustained exceedance duration in milliseconds
  recoveryDurationMs: number;             // Current continuous recovery duration in milliseconds
  dataOrigin: AcousticDataOrigin;         // 'HARDWARE' | 'DEMO' | 'ESTIMATED'
  isVerifiedSpl: boolean;                 // Strictly false for uncalibrated hardware, demo, and estimated
  calibrationStatus: CalibrationStatus;   // 'UNCALIBRATED' | 'FACTORY' | 'FIELD_CALIBRATED' | 'SYNTHETIC' | 'DERIVED'
  measurementProvenance: AcousticMeasurementProvenance; // Structured provenance details
  sourceIds: string[];                    // Emitter or sensor source IDs (e.g. ['src-hw-mic-01'])
  acknowledgementStatus: AlertAcknowledgementStatus; // 'UNACKNOWLEDGED' | 'ACKNOWLEDGED' | 'RESOLVED'
  acknowledgedAt?: string;                // ISO 8601 UTC timestamp of acknowledgement
  acknowledgedBy?: string;                // Operator or system identity acknowledging the alert
  resolvedAt?: string;                    // ISO 8601 UTC timestamp of resolution
  version: number;                        // Monotonically increasing version counter for optimistic concurrency
  sequenceNumber: number;                 // Monotonically increasing transition sequence counter
  notes?: string;                         // Operational or audit qualification notes
}
```

### 2.2 Entity: `AcousticAlertTransition`

```typescript
export interface AcousticAlertTransition {
  transitionId: string;                   // Unique transition identifier (e.g. tr-alert-01-esc-2)
  alertId: string;                        // Associated alert identifier
  eventId: string;                        // Associated stable event identifier
  floorId: string;                        // Architectural floor boundary
  zoneId: string;                         // Unique zone identifier
  zoneCode: string;                       // Human-readable zone code
  previousStatus: AlertLifecycleStatus;   // Status prior to transition
  newStatus: AlertLifecycleStatus;        // Status resulting from transition
  previousSeverity?: AlertSeverity;       // Severity prior to transition
  newSeverity: AlertSeverity;             // Severity resulting from transition
  triggeringReadingId: string | null;     // ID of sensor reading that triggered transition (null for manual actions)
  observedDb: number;                     // Sound pressure level at time of transition
  thresholdDb: number;                    // Relevant threshold applied
  transitionTimestamp: string;            // ISO 8601 UTC timestamp
  transitionTimestampMs: number;          // Epoch milliseconds for exact ordering
  dataOrigin: AcousticDataOrigin;         // Provenance tag
  reason: string;                         // Operational justification or state machine note
  sequenceNumber: number;                 // Ordinal index within event lifecycle
  version: number;                        // Entity version resulting from transition
}
```

---

## 3. Lifecycle State Machine & Transition Rules

### 3.1 State Machine Architecture

The acoustic violation lifecycle is deterministic, finite, and hysteresis-governed:

```mermaid
stateDiagram-v2
    [*] --> NORMAL
    
    NORMAL --> WARNING : Exceeds warningTrigger for exceedanceDuration
    NORMAL --> CRITICAL : Exceeds criticalTrigger for exceedanceDuration
    
    WARNING --> WARNING : Fluctuates in Warning Deadband (warnRecovery < dB < critTrigger)
    WARNING --> ESCALATED : Exceeds criticalTrigger for exceedanceDuration
    WARNING --> ACKNOWLEDGED : Operator Acknowledges
    WARNING --> RESOLVED : Below warnRecovery for recoveryDuration
    
    CRITICAL --> CRITICAL : Fluctuates in Critical Deadband (critRecovery < dB)
    CRITICAL --> DE_ESCALATED : Below critRecovery for recoveryDuration
    CRITICAL --> ACKNOWLEDGED : Operator Acknowledges
    CRITICAL --> RESOLVED : Below warnRecovery for recoveryDuration
    
    ESCALATED --> CRITICAL : Ongoing Critical Monitoring
    ESCALATED --> DE_ESCALATED : Below critRecovery for recoveryDuration
    ESCALATED --> ACKNOWLEDGED : Operator Acknowledges
    ESCALATED --> RESOLVED : Below warnRecovery for recoveryDuration

    DE_ESCALATED --> WARNING : Ongoing Warning Monitoring
    DE_ESCALATED --> ESCALATED : Exceeds criticalTrigger for exceedanceDuration
    DE_ESCALATED --> ACKNOWLEDGED : Operator Acknowledges
    DE_ESCALATED --> RESOLVED : Below warnRecovery for recoveryDuration

    ACKNOWLEDGED --> ESCALATED : Exceeds criticalTrigger for exceedanceDuration
    ACKNOWLEDGED --> DE_ESCALATED : Below critRecovery for recoveryDuration
    ACKNOWLEDGED --> RESOLVED : Below warnRecovery for recoveryDuration
    
    RESOLVED --> [*]
```

### 3.2 Transition Precedence & Hysteresis Rules

| Current State | Triggering Condition | Required Sustained Duration | Resulting State | Canonical Identity Preserved? |
| :--- | :--- | :--- | :--- | :---: |
| **NORMAL** | $\text{dB} \ge \text{criticalTrigger}$ | $\ge \text{requiredExceedanceMs}$ | **CRITICAL** | Yes (New Event Initialized) |
| **NORMAL** | $\text{dB} \ge \text{warningTrigger}$ | $\ge \text{requiredExceedanceMs}$ | **WARNING** | Yes (New Event Initialized) |
| **NORMAL** | $\text{dB} < \text{warningTrigger}$ | N/A | **NORMAL** | N/A (Exceedance timer reset) |
| **WARNING** | $\text{dB} \ge \text{criticalTrigger}$ | $\ge \text{requiredExceedanceMs}$ | **ESCALATED** | Yes (Same `alertId` & `eventId`) |
| **WARNING** | $\text{warnRecovery} < \text{dB} < \text{critTrigger}$ | N/A | **WARNING** | Yes (Deadband; updates peak/duration) |
| **WARNING** | $\text{dB} \le \text{warnRecovery}$ | $\ge \text{requiredRecoveryMs}$ | **RESOLVED** | Yes (Archived to history; zone $\to$ NORMAL) |
| **CRITICAL** | $\text{dB} \le \text{warnRecovery}$ | $\ge \text{requiredRecoveryMs}$ | **RESOLVED** | Yes (Direct full recovery) |
| **CRITICAL** | $\text{warnRecovery} < \text{dB} \le \text{critRecovery}$ | $\ge \text{requiredRecoveryMs}$ | **DE_ESCALATED** | Yes (Same `alertId` & `eventId`) |
| **CRITICAL** | $\text{dB} > \text{critRecovery}$ | N/A | **CRITICAL** | Yes (Deadband; updates peak/duration) |
| **ANY ACTIVE** | Operator calls `acknowledgeAlert` | Instantaneous | **ACKNOWLEDGED** | Yes (Monitoring & recovery timers continue) |
| **RESOLVED** | Subsequent $\text{dB} \ge \text{warningTrigger}$ | $\ge \text{requiredExceedanceMs}$ | **WARNING** | **No (Brand new `alertId` & `eventId`)** |

---

## 4. Event Identity & Immutability Strategy

1. **Stable Event Identity (`eventId`)**:
   - Formatted deterministically as `evt-<zoneId>-<exceedanceStartTimestampMs>`.
   - Maintained across all lifecycle transitions (escalations, de-escalations, deadband variations, acknowledgements, and final resolution).
   - Guarantees that facility operators can query the entire trajectory of an acoustic incident from start to resolution using a single event key.
2. **Immutable Audit Record Principle**:
   - Resolved alerts are immutable. When an alert enters `RESOLVED`, its final duration, peak decibels, resolution timestamp, and transition records are permanently sealed.
   - Any subsequent noise violation in the same zone creates a brand new `AcousticAlert` and a brand new `eventId`. Under no circumstances can a new violation overwrite or resurrect a resolved historical event.
3. **Monotonic Sequences**:
   - Each alert maintains an integer `sequenceNumber` (starts at 1 on creation, increments on each state transition).
   - Transitions are ordered monotonically by `sequenceNumber` and `transitionTimestampMs`.

---

## 5. Persistence Architecture & Repository Abstraction

### 5.1 Repository Interface (`AlertRepository`)

The `AlertRepository` interface defines clean transactional boundaries decoupled from specific storage engines:

```typescript
export interface AlertRepository {
  createAlert(alert: AcousticAlert): Promise<AcousticAlert>;
  updateAlert(alert: AcousticAlert): Promise<AcousticAlert>;
  recordTransition(transition: AcousticAlertTransition): Promise<AcousticAlertTransition>;
  acknowledgeAlert(alertId: string, acknowledgedBy?: string, notes?: string, timestampMs?: number): Promise<AcousticAlert | null>;
  resolveAlert(alertId: string, reason?: string, timestampMs?: number): Promise<AcousticAlert | null>;
  getAlertById(alertId: string): Promise<AcousticAlert | null>;
  getAlertByEventId(eventId: string): Promise<AcousticAlert | null>;
  getActiveAlerts(filter?: AlertFilter): Promise<AcousticAlert[]>;
  getHistoricalAlerts(filter?: AlertFilter): Promise<AcousticAlert[]>;
  getTransitionsForAlert(alertId: string): Promise<AcousticAlertTransition[]>;
  getAllTransitions(filter?: AlertFilter): Promise<AcousticAlertTransition[]>;
  applyRetentionPolicy(policy?: Partial<AlertRetentionPolicy>, currentTimestampMs?: number): Promise<{ purgedAlertsCount: number; purgedTransitionsCount: number }>;
}
```

### 5.2 Development Adapter (`InMemoryAlertRepository`)

- **Role**: High-performance, isolated in-memory adapter designed for local testing, frontend evaluation, and offline operation.
- **Partitioning**: Strictly maintains active alerts in a `Map<string, AcousticAlert>` and historical resolved alerts in a separate array `AcousticAlert[]`.
- **Concurrency Protection**: Throws `AlertConcurrencyConflictError` if an update is attempted with a version number less than or equal to the stored version.
- **Idempotency**: Prevents duplicate transition records by hashing `alertId + '#' + sequenceNumber`.
- **Query Filtering**: Implements in-memory filtering by `floorId`, `zoneId`, `severity`, `status`, `acknowledgementStatus`, `dataOrigin`, date range, pagination `limit`, and `offset`.

---

## 6. Concurrency, Deduplication & Data Provenance

### 6.1 Duplicate Sensor Reading Suppression
Network retries, MQTT re-deliveries, or rapid UI polling can deliver identical readings within the same time window.
- The engine maintains a rolling cache of evaluated reading keys: `${readingId}@${currentTimestampMs}`.
- If an exact duplicate reading is submitted, the engine immediately returns the current `activeAlert` without advancing duration timers or emitting redundant transition records.

### 6.2 Out-of-Order Timestamp Handling
- Real-time IoT streams may occasionally deliver out-of-order packets due to network jitter.
- If an incoming reading has `currentTimestampMs < state.lastEvaluationTimestampMs`, the engine rejects state mutation to prevent regressing duration timers or corrupting hysteresis deadbands.

### 6.3 Strict Data Provenance Enforcement
- **`HARDWARE`**:
  - May only claim `isVerifiedSpl: true` if accompanied by formal calibration metadata (`FIELD_CALIBRATED` or `FACTORY`).
  - An uncalibrated sensor (such as the INMP441 on ESP32 DevKit V1) has `isVerifiedSpl === false`. If evaluated, its alert record explicitly carries `isVerifiedSpl: false` and is tagged with `notes: "... [UNCALIBRATED_HARDWARE_ALERT]"`.
- **`DEMO`**:
  - Strictly carries `dataOrigin: 'DEMO'`, `calibrationStatus: 'SYNTHETIC'`, and `isVerifiedSpl: false`.
- **`ESTIMATED`**:
  - Strictly carries `dataOrigin: 'ESTIMATED'`, `calibrationStatus: 'DERIVED'`, and `isVerifiedSpl: false`.

---

## 7. Retention & Archival Policy

The alert domain defines configurable retention policies via `AlertRetentionPolicy`:

| Setting | Default Value | Description |
| :--- | :--- | :--- |
| `maxResolvedAlertsAgeDays` | 30 Days | Retention window for resolved historical alerts before archival/purging |
| `maxHistoricalAlertsCount` | 1,000 Records | Maximum historical alerts held in working buffer before pruning oldest |
| `maxTransitionsPerAlert` | 100 Records | Maximum audit transitions tracked per event |
| `autoPurgeResolved` | `false` | When true, automatically prunes during evaluation; default requires explicit administrative purge |

> [!IMPORTANT]
> **Active Alert Protection Rule**: Unresolved active alerts (`lifecycleStatus !== 'RESOLVED'`) are **never** purged by retention policies, regardless of age or count. Only resolved historical events are eligible for pruning.

---

## 8. Verification & Test Suite Results

### 8.1 Unit Tests (8 Suites, 64 Tests Passed)

A comprehensive deterministic test suite was added in [alertDomainAndPersistence.test.ts](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/tests/alertDomainAndPersistence.test.ts) exercising all 15 required domain scenarios:

```bash
> silentra-frontend@0.1.0 test
> tsx --test src/features/noise-monitoring/tests/*.test.ts

▶ Acoustic Alert Evaluation Engine with Hysteresis
  ✔ 1. Warning and Critical threshold crossings after required exceedance duration (5.21ms)
  ✔ 2. Hysteresis Deadband: fluctuations around warning threshold maintain alert without chattering (0.84ms)
  ✔ 3. Hysteresis Deadband: fluctuations around critical threshold maintain Critical state without flapping (0.86ms)
  ✔ 4. Full recovery below warning recovery threshold resolves ONLY after required recovery duration (0.94ms)
  ✔ 5. De-escalation from Critical to Warning below critical recovery threshold after recovery duration (0.90ms)
  ✔ 6. Acknowledged alert status is preserved until fully recovered (0.84ms)
  ✔ 7. Data origin preservation: HARDWARE, DEMO, and ESTIMATED alerts retain provenance (0.59ms)
✔ Acoustic Alert Evaluation Engine with Hysteresis (12.35ms)

▶ Phase 4.3.0 — Acoustic Alert Domain & Persistence Architecture
  ✔ 1. Alert creation with canonical domain fields (2.74ms)
  ✔ 2. Stable event identity across transitions and updates (0.39ms)
  ✔ 3. Warning-to-critical escalation preserves event identity and records transition (0.41ms)
  ✔ 4. Critical-to-warning de-escalation preserves event identity and records transition (0.40ms)
  ✔ 5. Acknowledgement preserves monitoring and updates lifecycle status (1.30ms)
  ✔ 6. Acknowledged alert recovery adheres to hysteresis and resolves (1.10ms)
  ✔ 7. Resolution archives alert and records final event details (0.79ms)
  ✔ 8. New event after resolution creates a brand new eventId and alertId (0.60ms)
  ✔ 9. Transition history records full audit trail deterministically (0.62ms)
  ✔ 10. Duplicate reading suppression prevents redundant processing (0.25ms)
  ✔ 11. Out-of-order reading handling rejects regressive timestamps (0.16ms)
  ✔ 12. Data provenance preservation: uncalibrated hardware cannot claim verified SPL (0.34ms)
  ✔ 13. Repository create, update, and retrieve operations (0.43ms)
  ✔ 14. Active versus historical filtering with multi-parameter criteria (0.56ms)
  ✔ 15. Concurrent state-update conflict handling rejects stale version (0.74ms)
✔ Phase 4.3.0 — Acoustic Alert Domain & Persistence Architecture (12.48ms)

▶ Acoustic Mathematics & Stability Engine (7 tests passed)
▶ 2D Acoustic Heatmap Generator (9 tests passed)
▶ Phase 4.2.1 — 3D Acoustic Heatmap Performance & Rendering Integrity (5 tests passed)
▶ Spatial Acoustic Propagation & Geometry Engine (7 tests passed)
▶ Acoustic Provenance & Calibration Integrity (7 tests passed)
▶ Phase 4.2 — Shared Acoustic Field & 3D Digital Twin Contract (7 tests passed)

ℹ tests 64
ℹ suites 8
ℹ pass 64
ℹ fail 0
ℹ duration_ms 1485.59
```

### 8.2 Phase 3 Regression Audit (11/11 Verified)

```bash
=== PHASE 3.0.1 VALIDATION RESULTS ===
[1_all_24_chairs_render]: True
[2_furniture_aligned_count_31]: True
[3_all_three_zones_positioned]: True
[4_hardware_integrity_guard_active]: True
[5_demo_simulation_toggle_available]: True
[6_seat_selection_and_inspector]: True
[7_camera_controls_active]: True
[8_cutaway_mode_functional]: True
[9_2d_3d_sync_functional]: True
[10_no_typescript_errors]: True
[11_production_build_succeeds]: True

ALL CRITERIA PASSED: True
```

### 8.3 Production Build Verification
`npm run build` compiled without TypeScript or Vite errors (`tsc -b && vite build`), emitting clean bundles.

---

## 9. Inventory of Modified & Created Files

| File Path | Action | Description |
| :--- | :---: | :--- |
| `frontend/src/types/acoustic.ts` | Modified | Added `AlertLifecycleStatus`, `AlertSeverity`, `AcousticMeasurementProvenance`, canonical `AcousticAlert`, `AcousticAlertTransition`, `AlertFilter`, and `AlertRetentionPolicy`. |
| `frontend/src/features/noise-monitoring/domain/alertRepository.ts` | Created | Defined `AlertRepository` interface, `AlertConcurrencyConflictError`, and `DEFAULT_ALERT_RETENTION_POLICY`. |
| `frontend/src/features/noise-monitoring/domain/inMemoryAlertRepository.ts` | Created | Implemented `InMemoryAlertRepository` development adapter with optimistic concurrency, deduplication, filtering, and retention pruning. |
| `frontend/src/features/noise-monitoring/engine/acousticAlertEngine.ts` | Modified | Updated alert engine to canonical domain, lifecycle transitions, reading deduplication, out-of-order protection, and optional repository synchronization. |
| `frontend/src/features/noise-monitoring/tests/alertDomainAndPersistence.test.ts` | Created | Added 15 comprehensive unit tests verifying the alert domain, lifecycle, concurrency, provenance, and persistence. |
| `docs/phase4-3-0-alert-domain-persistence-architecture.md` | Created | Formal architecture and completion report. |

---

## 10. Remaining Limitations & Future Backend Integration

1. **In-Memory Volatility**:
   - The `InMemoryAlertRepository` is an ephemeral development adapter. Browser reloads reset working memory. Durable persistence requires the planned PostgreSQL backend.
2. **PostgreSQL / FastAPI Handoff**:
   - The backend schema in `docs/database-schema.md` already defines the `ALERTS` table. For Phase 4.4 / Backend Integration, a matching `ALERT_TRANSITIONS` table will be introduced to store append-only transitions:
     ```sql
     CREATE TABLE alert_transitions (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         alert_id UUID NOT NULL REFERENCES alerts(id),
         event_id VARCHAR(128) NOT NULL,
         previous_status VARCHAR(32) NOT NULL,
         new_status VARCHAR(32) NOT NULL,
         observed_db FLOAT NOT NULL,
         threshold_db FLOAT NOT NULL,
         transition_timestamp TIMESTAMPTZ NOT NULL,
         data_origin VARCHAR(32) NOT NULL,
         reason TEXT,
         sequence_number INTEGER NOT NULL,
         version INTEGER NOT NULL
     );
     ```
   - A `PostgreSqlAlertRepository` implementing the exact same `AlertRepository` interface will drop in seamlessly.
3. **Strict Boundary Compliance**:
   - In accordance with Phase 4.3.0 constraints, no alert dashboards, email/SMS notification workers, FastAPI endpoints, or MQTT integrations were created.

---

## 11. Conclusion & Phase Sign-Off

Phase 4.3.0 establishes an uncompromised, mathematically rigorous, and auditable alert domain for SILENTRA. The lifecycle state machine eliminates chattering, preserves canonical event identities, and provides deterministic persistence abstractions ready for production.

**Phase 4.3.0 is complete and approved.**
