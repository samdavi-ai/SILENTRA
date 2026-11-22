# SILENTRA — PHASE 5.1: DATABASE SCHEMA, ALEMBIC MIGRATIONS & REPOSITORY REPORT

## EXECUTIVE SUMMARY

Phase 5.1 implements the canonical persistent database layer for SILENTRA. Built upon the approved Phase 5.0 and Phase 5.0.1 foundation, this phase delivers:
1. Complete SQLAlchemy 2.0 declarative models for all 12 established domain entities plus alert transitions.
2. Initial Alembic database migration (`2510ad68b81f_initial_schema.py`) with verified reversible upgrade and downgrade cycles.
3. An asynchronous repository architecture providing clean abstractions, optimistic concurrency version control, and specialized query methods without N+1 query patterns.
4. Deterministic, idempotent development seed strategy establishing the canonical multi-floor facility (3 floors, 3 zones, 1 prototype device, 24 seats with 2 hardware and 22 DEMO seats).
5. Comprehensive test suite with 25/25 backend tests passing, 101/101 frontend acoustic tests passing, clean frontend production build, and 11/11 Phase 3 digital twin validation criteria passing.

---

## 1. PRE-EXECUTION AUDIT & REPOSITORY BASELINE

- **Baseline Commit**: `7a79292` ("audit(infra): complete Phase 5.0.1 infrastructure configuration audit")
- **Active Branch**: `main`
- **Source of Truth**: Aligned directly with `docs/database-schema.md`, `docs/architecture.md`, `frontend/src/types/acoustic.ts`, and Phase 4 alert domain specifications.
- **Strict Boundary**: No business REST endpoints, real-time WebSockets, or frontend migrations were implemented in this phase.

---

## 2. ENTITY-RELATIONSHIP DIAGRAM

```mermaid
erDiagram
    USERS ||--o{ ALERTS : acknowledges
    STUDENTS ||--o{ SEAT_ALLOCATIONS : books
    STUDENTS ||--o{ OCCUPANCY_EVENTS : logs

    FLOORS ||--|{ ZONES : contains
    FLOORS ||--o{ DEVICES : hosts
    FLOORS ||--o{ ENTRY_EXIT_EVENTS : records
    FLOORS ||--o{ ALERTS : targets

    ZONES ||--|{ SEATS : contains
    ZONES ||--o{ NOISE_READINGS : gathers
    ZONES ||--o{ ALERTS : triggers

    DEVICES ||--|{ SENSOR_ASSIGNMENTS : mounts
    DEVICES ||--o{ NOISE_READINGS : measures
    DEVICES ||--o{ ALERTS : reports

    SEATS ||--o{ SENSOR_ASSIGNMENTS : monitored_by
    SEATS ||--o{ SEAT_ALLOCATIONS : assigned_to
    SEATS ||--o{ OCCUPANCY_EVENTS : logs
    SEATS ||--o{ ALERTS : triggers

    ALERTS ||--|{ ALERT_TRANSITIONS : audits
```

---

## 3. CANONICAL DATABASE TABLE INVENTORY

| # | Table Name | Model Class | Primary Key | Description |
|---|---|---|---|---|
| 1 | `users` | `User` | `UUID` | Staff librarians and operators with role-based access (`ADMIN`, `LIBRARIAN`, `VIEWER`). |
| 2 | `students` | `Student` | `UUID` | Library patrons, cardholders (`card_uid`), institutional IDs, and departments. |
| 3 | `floors` | `Floor` | `UUID` | Architectural floor levels containing dimensions (`36m x 24m`) and CAD geometry. |
| 4 | `zones` | `Zone` | `UUID` | Library sub-regions with acoustic thresholds (`QUIET`, `GENERAL`, `COLLABORATIVE`, `SILENT`). |
| 5 | `seats` | `Seat` | `UUID` | Monitored seating units with metric $(x, y)$ coordinates, hardware flags, and origins. |
| 6 | `devices` | `Device` | `UUID` | Physical microcontrollers (e.g. ESP32 DevKit V1), MAC, IP, and heartbeat telemetry. |
| 7 | `sensor_assignments` | `SensorAssignment` | `UUID` | Decoupled pin/channel mapping layer connecting hardware to seats, zones, or gates. |
| 8 | `occupancy_events` | `OccupancyEvent` | `UUID` | Immutable time-series audit log of seat transitions with provenance tagging. |
| 9 | `entry_exit_events` | `EntryExitEvent` | `UUID` | Immutable time-series pedestrian gate passages for live headcount (`SUM(IN) - SUM(OUT)`). |
| 10 | `noise_readings` | `NoiseReading` | `UUID` | Time-series acoustic data with mutually exclusive measured vs estimated decibels. |
| 11 | `alerts` | `Alert` | `UUID` | Canonical alert incidents with stable `event_id` and optimistic concurrency versioning. |
| 12 | `alert_transitions` | `AlertTransition` | `UUID` | Immutable append-only audit trail recording every alert lifecycle state change. |
| 13 | `seat_allocations` | `SeatAllocation` | `UUID` | Patron seat reservations and check-in sessions to detect desk hoarding. |

---

## 4. DATA PROVENANCE & ACOUSTIC INTEGRITY RULES

1. **Measured vs. Estimated Exclusivity**:
   - `noise_readings.measured_db` is populated **only** for direct physical sensor measurements.
   - `noise_readings.estimated_db` is populated **only** for spatial acoustic propagation models.
   - Enforced by database check constraint:
     `CHECK (NOT (measured_db IS NOT NULL AND estimated_db IS NOT NULL))`
2. **Uncalibrated Sensor Protection**:
   - Physical microphones (e.g., INMP441) remain `UNCALIBRATED` until formal calibration is performed.
   - An uncalibrated sensor can **never** claim verified sound pressure level status (`is_verified_spl = TRUE`).
   - Enforced by database check constraint:
     `CHECK (NOT (is_verified_spl = TRUE AND calibration_status = 'UNCALIBRATED'))`
3. **Telemetry Origin Isolation**:
   - All events and measurements carry immutable `data_origin` (`HARDWARE`, `DEMO`, or `ESTIMATED`).
   - Synthetic demo simulator outputs are strictly tagged as `DEMO` and cannot overwrite hardware records.

---

## 5. ALERT PERSISTENCE & CONCURRENCY DESIGN

- **Stable Canonical Event Identity**:
  - `alerts.event_id`: A persistent business identifier (e.g. `EVT-ZN-01A-20261122-001`) that remains identical throughout warning, critical escalation, de-escalation, acknowledgement, and resolution.
  - One incident remains a single row in `alerts`, eliminating fragmented duplicates.
- **Append-Only Transition History**:
  - Every transition generates an immutable record in `alert_transitions` recording `previous_status`, `new_status`, `new_severity`, `sequence_number`, `observed_db`, and timestamp.
  - Linked to `alerts.id` with `ondelete="CASCADE"`.
- **Optimistic Concurrency Control**:
  - `alerts.version`: Monotonically incremented on each update.
  - `AlertRepository.update_with_optimistic_lock()` verifies the incoming version matches the database version, raising `AlertConcurrencyConflictError` on stale writes.

---

## 6. ALEMBIC MIGRATION ARCHITECTURE

- **Migration File**: `backend/alembic/versions/2510ad68b81f_initial_schema.py`
- **Reversible Cycles**:
  - `alembic upgrade head`: Creates all 13 tables, composite indexes, foreign keys, and check constraints.
  - `alembic downgrade base`: Cleanly drops all tables in reverse dependency order without leaving orphaned constraints.
- **Dual-Engine Compatibility**:
  - In `backend/alembic/env.py`, the migration engine detects whether a custom URL was provided or dynamically applies `settings.effective_db_url`.
  - Works with asynchronous PostgreSQL (`postgresql+asyncpg`) in Docker and local SQLite (`sqlite+aiosqlite`) on restricted host environments.

---

## 7. REPOSITORY LAYER ARCHITECTURE

All repository classes inherit from `BaseRepository[ModelType]` in `backend/app/repositories/`:

1. **`UserRepository` & `StudentRepository`**:
   - `get_by_email()`, `get_active_users()`, `get_by_student_id()`, `get_by_card_uid()`.
2. **`FloorRepository` & `ZoneRepository`**:
   - `get_by_floor_number()`, `get_with_zones()` (uses `selectinload` to prevent N+1 queries), `get_by_code()`, `list_by_floor()`.
3. **`SeatRepository` & `SeatAllocationRepository`**:
   - `get_by_code()`, `list_by_zone()`, `list_by_floor()`, `get_hardware_monitored_seats()`, `get_active_allocation()`.
4. **`DeviceRepository` & `SensorAssignmentRepository`**:
   - `get_by_code()`, `get_by_mac()`, `record_heartbeat()` (atomic update of IP, RSSI, heap, uptime, and last seen timestamp), `get_assignment_for_seat()`.
5. **`OccupancyEventRepository` & `EntryExitEventRepository`**:
   - `get_latest_by_seat()`, `list_history_for_seat()`, `get_live_headcount()` (SQL aggregation: `SUM(IN) - SUM(OUT)`).
6. **`NoiseReadingRepository`**:
   - `get_latest_by_zone()`, `list_by_window()` with temporal filtering.
7. **`AlertRepository` & `AlertTransitionRepository`**:
   - `get_by_event_id()`, `get_active_alerts()`, `get_historical_alerts()`, `update_with_optimistic_lock()`, `acknowledge_alert()`, `resolve_alert()`, `list_by_alert()`.

---

## 8. DETERMINISTIC SEED DATA STRATEGY

Implemented in `backend/app/db/seed.py`:
- **Idempotency**: Queries records by natural unique keys (`email`, `floor_number`, `(floor_id, zone_code)`, `(floor_id, seat_code)`, `device_code`, `(device_id, channel_or_pin)`). Re-running `seed_database()` produces 0 duplicate records.
- **Canonical Setup**:
  - Floors 1, 2, and 3 (36m x 24m, capacities 150, 100, 80).
  - Floor 1 Zones: `ZN-01A` (Quiet, 55 dB), `ZN-01B` (General, 65 dB), `ZN-01C` (Collaborative, 70 dB).
  - Prototype Device: `ESP32-DEV-PROTOTYPE-01`.
  - 24 Floor 1 Seats:
    - 2 Hardware-monitored seats: `FL01-ZNA-S001` (GPIO 14) and `FL01-ZNA-S002` (GPIO 27), tagged `HARDWARE`, `is_simulated=False`.
    - 22 DEMO seats: `FL01-ZNA-S003` to `FL01-ZNA-S024`, tagged `DEMO`, `is_simulated=True`.
  - Sensor Assignments: 2 microswitches, 2 break-beam gate channels, 1 I2S microphone.
  - Staff Account: `librarian@silentra.local` (`LIBRARIAN`).

---

## 9. AUTOMATED VERIFICATION RESULTS

### 1. Backend Pytest Suite
```
============================= test session starts =============================
platform win32 -- Python 3.14.5, pytest-9.2.0, pluggy-1.7.0
rootdir: backend, configfile: pytest.ini
collected 25 items

tests/test_alembic_migrations.py::test_alembic_upgrade_downgrade_cycle PASSED [  4%]
tests/test_health_and_infrastructure.py::test_root_endpoint PASSED       [  8%]
tests/test_health_and_infrastructure.py::test_application_health_endpoint PASSED [ 12%]
tests/test_health_and_infrastructure.py::test_legacy_system_health_endpoint PASSED [ 16%]
tests/test_health_and_infrastructure.py::test_db_readiness_probe_success PASSED [ 20%]
tests/test_health_and_infrastructure.py::test_db_readiness_probe_failure PASSED [ 24%]
tests/test_health_and_infrastructure.py::test_mqtt_probe_success PASSED  [ 28%]
tests/test_health_and_infrastructure.py::test_mqtt_probe_failure PASSED  [ 32%]
tests/test_health_and_infrastructure.py::test_truthful_decoupled_reporting PASSED [ 36%]
tests/test_health_and_infrastructure.py::test_direct_database_probe_with_sqlite PASSED [ 40%]
tests/test_health_and_infrastructure.py::test_direct_mqtt_probe_with_local_socket PASSED [ 44%]
tests/test_health_and_infrastructure.py::test_direct_mqtt_probe_unreachable PASSED [ 48%]
tests/test_health_and_infrastructure.py::test_settings_cors_and_fallback_configuration PASSED [ 52%]
tests/test_health_and_infrastructure.py::test_cors_headers_handling PASSED [ 56%]
tests/test_health_and_infrastructure.py::test_global_exception_handler PASSED [ 60%]
tests/test_health_and_infrastructure.py::test_settings_secret_masking PASSED [ 64%]
tests/test_models_and_schema.py::test_model_metadata_registration PASSED [ 68%]
tests/test_models_and_schema.py::test_foreign_key_and_unique_constraints PASSED [ 72%]
tests/test_models_and_schema.py::test_acoustic_measured_vs_estimated_exclusivity PASSED [ 76%]
tests/test_models_and_schema.py::test_uncalibrated_sensor_cannot_claim_verified_spl PASSED [ 80%]
tests/test_models_and_schema.py::test_timestamp_handling_and_utc_preservation PASSED [ 84%]
tests/test_repositories.py::test_facility_and_seat_repositories PASSED   [ 88%]
tests/test_repositories.py::test_live_headcount_computation PASSED       [ 92%]
tests/test_repositories.py::test_alert_lifecycle_event_stability_and_concurrency PASSED [ 96%]
tests/test_seed_idempotency.py::test_seed_database_idempotency_and_seat_partitioning PASSED [100%]

============================= 25 passed in 1.30s ==============================
```
**Result: 25/25 tests PASSED (100%).**

### 2. Frontend Acoustic Subsystem Suite
- Executed `npm test` in `frontend/`.
- **Result: 101/101 tests PASSED across all 11 test suites in 1.35s.**

### 3. Frontend Production Build
- Executed `npm run build` (`tsc -b && vite build`) in `frontend/`.
- Transformed 2161 modules.
- **Result: SUCCESS (0 TypeScript errors, production bundle built in 4.38s).**

### 4. Phase 3 Digital Twin Validation
- Executed `python scratch/test_phase3_0_1_validation.py`.
- **Result: ALL CRITERIA PASSED: True (11/11 criteria).**

---

## 10. POSTGRESQL VS SQLITE COMPATIBILITY & LIMITATIONS

| Feature | PostgreSQL 16 (Container) | SQLite 3 (aiosqlite Local Fallback) |
|---|---|---|
| UUID Primary Keys | Native `UUID` type | Hex/UUID string representation via `sa.Uuid` |
| JSON Storage | Native binary `JSONB` / `JSON` | Native text `JSON` with JSON functions |
| Enums | Stored as `VARCHAR` with Check Constraints (`native_enum=False`) | Stored as `VARCHAR` with Check Constraints (`native_enum=False`) |
| Check Constraints | Enforced strictly at engine level | Enforced strictly in SQLite 3.38+ |
| Host C-Extension DLLs | `asyncpg` operates natively in Linux container | `asyncpg` C-extensions blocked by Windows AppLocker policy; SQLite fallback avoids DLLs entirely |

---

## 11. INVENTORY OF MODIFIED & CREATED FILES

| File | Status | Description |
|---|---|---|
| `backend/app/schemas/enums.py` | Created | Domain enums (`DataOrigin`, `UserRole`, `SeatStatus`, `AlertSeverity`, etc.) |
| `backend/app/models/user.py` | Created | `User` and `Student` SQLAlchemy 2.0 models |
| `backend/app/models/facility.py` | Created | `Floor` and `Zone` SQLAlchemy 2.0 models |
| `backend/app/models/seat.py` | Created | `Seat` and `SeatAllocation` SQLAlchemy 2.0 models |
| `backend/app/models/device.py` | Created | `Device` and `SensorAssignment` SQLAlchemy 2.0 models |
| `backend/app/models/event.py` | Created | `OccupancyEvent` and `EntryExitEvent` models |
| `backend/app/models/acoustic.py` | Created | `NoiseReading` model with check constraints |
| `backend/app/models/alert.py` | Created | `Alert` and `AlertTransition` models |
| `backend/app/models/__init__.py` | Created | Complete model exports and metadata registration |
| `backend/app/repositories/base.py` | Created | `BaseRepository[T]` generic async CRUD layer |
| `backend/app/repositories/user_repository.py` | Created | `UserRepository` and `StudentRepository` |
| `backend/app/repositories/facility_repository.py` | Created | `FloorRepository` and `ZoneRepository` |
| `backend/app/repositories/seat_repository.py` | Created | `SeatRepository` and `SeatAllocationRepository` |
| `backend/app/repositories/device_repository.py` | Created | `DeviceRepository` and `SensorAssignmentRepository` |
| `backend/app/repositories/event_repository.py` | Created | `OccupancyEventRepository` and `EntryExitEventRepository` |
| `backend/app/repositories/noise_repository.py` | Created | `NoiseReadingRepository` |
| `backend/app/repositories/alert_repository.py` | Created | `AlertRepository` and `AlertTransitionRepository` with optimistic locking |
| `backend/app/repositories/__init__.py` | Created | Central repository exports |
| `backend/app/db/seed.py` | Created | Idempotent canonical facility database seeder |
| `backend/alembic/env.py` | Modified | Dynamically imports models and applies effective DB URL |
| `backend/alembic.ini` | Modified | Adjusted timezone handling for cross-platform compatibility |
| `backend/alembic/versions/2510ad68b81f_initial_schema.py` | Created | Initial schema migration with reversible upgrade and downgrade |
| `backend/tests/test_models_and_schema.py` | Created | Automated schema, constraint, and provenance tests |
| `backend/tests/test_repositories.py` | Created | Automated repository CRUD and concurrency tests |
| `backend/tests/test_seed_idempotency.py` | Created | Automated seed idempotency and seat tagging tests |
| `backend/tests/test_alembic_migrations.py` | Created | Automated Alembic upgrade/downgrade cycle tests |
| `docs/phase5-1-database-schema-and-repository-report.md` | Created | Full Phase 5.1 architectural documentation |

---

## 12. PHASE 5.2 READINESS DECISION

- **Phase 5.1 Status**: **COMPLETE & VERIFIED**.
- **Phase 5.2 Pre-requisite Check**:
  - All 12 domain entities and transitions are modeled and migrated.
  - Repositories provide clean, transactional, async CRUD interfaces.
  - Provenance and acoustic constraints are enforced at the database level.
  - All 25 backend tests, 101 frontend tests, and digital twin validations pass without defect.
- **Decision**: **APPROVED AND READY FOR PHASE 5.2 (FastAPI Business Domain Services & REST APIs)** upon user instruction.
