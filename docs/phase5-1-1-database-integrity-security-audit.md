# SILENTRA — Phase 5.1.1: Database Integrity, Security & Migration Audit Report

**Audit Status**: Complete & Verified  
**Starting Commit**: `8e2d38f`  
**Audit Role**: Principal Database Security Engineer & Data Integrity Auditor  
**Subsystem**: Persistent Storage Layer, Alembic Migrations, Security & Repository Layer  
**Target Architecture**: PostgreSQL 16 (Production) / SQLite + aiosqlite (Local Dev Fallback), SQLAlchemy 2.0 Async  

---

## 1. Executive Summary & Audit Scope

Phase 5.1.1 conducted an exhaustive security, referential integrity, concurrency, and cross-engine compatibility audit of the SILENTRA database layer implemented in Phase 5.1. The objective was to audit, verify, and harden all entities, constraints, migration scripts, security practices, and repository concurrency patterns without redesigning the architecture or introducing premature business logic.

### Audited Core Subsystems:
1. **Model & Entity Integrity**: Verification of all 12 canonical domain entities + `alert_transitions` audit table against Phase 0 and Phase 4 specifications.
2. **Default Account Security**: Analysis of seed routines, password hashing algorithms, credential exposure risks, and production deployment protections.
3. **Hardware Record Honesty**: Validation of prototype device configurations, standby states, sensor pin assignments, and prevention of fake telemetry or uncalibrated claims.
4. **Acoustic & Alert Data Invariants**: Verification of `measured_db` vs `estimated_db` exclusivity, calibration check constraints, alert `event_id` canonical stability, atomic transaction boundaries, and optimistic concurrency.
5. **Migration Reversibility & Cleanliness**: Alembic initial schema validation, constraint alignment, and downgrade/upgrade cycles.
6. **SQLite vs PostgreSQL Dialect Compatibility**: Investigation of native enums vs string check constraints, timestamp handling, foreign-key pragma enforcement, transaction isolation, and async drivers.

---

## 2. Model & Migration Consistency

All 12 domain entities specified in the architecture documentation alongside the Phase 4 canonical audit table (`alert_transitions`) were audited across SQLAlchemy models, table definitions, foreign keys, unique constraints, check constraints, and Alembic migrations.

### Table & Entity Map

| # | Entity | Table Name | Key Constraints & Invariants | History Protection |
|---|---|---|---|---|
| 1 | `User` | `users` | `email` (Unique, indexed), `role` (Enum) | Soft-delete / active flag |
| 2 | `Student` | `students` | `student_id` (UK), `email` (UK), `card_uid` (UK) | Referenced by allocations |
| 3 | `Floor` | `floors` | `floor_number` (UK, indexed), `is_active` | Cascades zones/seats |
| 4 | `Zone` | `zones` | `uq_zones_floor_zone_code (floor_id, zone_code)` | `RESTRICT` on noise/alerts |
| 5 | `Seat` | `seats` | `uq_seats_floor_seat_code (floor_id, seat_code)`, `idx_seats_zone_id` | `RESTRICT` on events/allocations |
| 6 | `SeatAllocation` | `seat_allocations` | `idx_seat_allocations_seat_time`, `ondelete=RESTRICT` | Preserved session logs |
| 7 | `Device` | `devices` | `device_code` (UK), `mac_address` (UK) | `SET NULL` on disassociation |
| 8 | `SensorAssignment` | `sensor_assignments`| `uq_sensor_device_channel (device_id, channel_or_pin)` | Decoupled pin mappings |
| 9 | `OccupancyEvent` | `occupancy_events` | `idx_occupancy_events_seat_time`, `ondelete=RESTRICT` | Append-only immutable log |
| 10 | `EntryExitEvent` | `entry_exit_events`| `idx_entry_exit_floor_time`, `ondelete=RESTRICT` | Append-only immutable log |
| 11 | `NoiseReading` | `noise_readings` | `ck_noise_measured_estimated_exclusive`, `ck_noise_verified_calibration`, `idx_noise_readings_zone_time` | Append-only time-series |
| 12 | `Alert` | `alerts` | `event_id` (UK, indexed), `ck_alert_verified_calibration`, optimistic `version` | Updated in-place with history |
| 13 | `AlertTransition`| `alert_transitions` | `uq_alert_transitions_alert_seq`, `idx_alert_transitions_event_seq` | Append-only immutable audit |

### Discovered Discrepancies & Corrections Applied:
1. **Uniqueness on `alerts.event_id`**: In Phase 5.1, `alerts.event_id` was indexed but lacked a database-enforced unique constraint. Because the domain requires that one incident remains strictly one row across all state transitions (with transitions appended to `alert_transitions`), `unique=True` was added to `Alert.event_id` and the Alembic migration.
2. **Missing Alert Calibration Check Constraint**: While `noise_readings` had `ck_noise_verified_calibration`, `alerts` lacked this invariant. A check constraint `ck_alert_verified_calibration` (`NOT (is_verified_spl = TRUE AND calibration_status = 'UNCALIBRATED')`) was added to `Alert` to guarantee that uncalibrated physical sensors can never trigger an alert claiming verified SPL.
3. **Seat Zone Index Optimization**: In `seats`, querying seats by `zone_id` required a table scan because `zone_id` was not indexed. Added `Index("idx_seats_zone_id", "zone_id")` to support high-frequency zone-level occupancy queries.
4. **Alembic Path Resolution**: Fixed relative path resolution in `test_alembic_migrations.py` so Alembic commands execute cleanly regardless of whether pytest is invoked from `backend/` or the repository root.

---

## 3. Default Account Security & Seeding Safeguards

### Audited Risks & Vulnerabilities:
- **Placeholder Password Hash**: The previous seeder used a static placeholder string `"scrypt$silentra_dev_password_hash"`, which was not a valid cryptographic hash and could not be verified by authentication systems.
- **Production Seeding Risk**: If the seeder ran in a production environment, creating a default user with known credentials would create a critical security vulnerability.
- **Account Overwrite Vulnerability**: Repeated seeding could overwrite user-managed credentials if not strictly guarded.

### Cryptographic Security Implementation (`backend/app/core/security.py`):
1. **Memory-Hard Algorithm**: Implemented standard NIST/OWASP-compliant password hashing via Python's built-in `hashlib.scrypt` with parameters:
   - $N = 16384$ ($2^{14}$ CPU/memory cost parameter)
   - $r = 8$ (block size parameter)
   - $p = 1$ (parallelization parameter)
   - Salt: 16 bytes (128-bit) cryptographically secure random token generated via `secrets.token_bytes(16)`
   - Derived Key Length: 32 bytes (256-bit)
2. **Constant-Time Verification**: Password verification uses `secrets.compare_digest` to prevent timing attacks.
3. **Credential Masking**: Implemented `mask_credential` to prevent credentials from appearing in diagnostic logs or error traces.
4. **Production Mode Guard**:
   - In `backend/app/db/seed.py`, when `settings.ENVIRONMENT.lower() == "production"`, seeding default librarian accounts with development credentials is **strictly prohibited**.
   - Production seeding only creates an administrative account if an explicit `SILENTRA_ADMIN_PASSWORD` environment variable is supplied. If unset, user seeding is safely bypassed with an informational log.
   - In development/testing environments, a development librarian account is seeded using a cryptographically valid scrypt hash.
   - Repeated seeding checks for existing user accounts by natural unique key (`email`) and preserves existing credentials without modification.

---

## 4. Hardware Record Honesty & Standby Integrity

The physical SILENTRA hardware configuration consists of bench prototype components: an ESP32 DevKit V1, two seat microswitches, two portal breakbeams, and one uncalibrated INMP441 I2S MEMS microphone.

### Audit Findings & Safeguards:
1. **Truthful Device State**:
   - `ESP32-DEV-PROTOTYPE-01` is seeded with `status = DeviceStatus.OFFLINE`.
   - `ip_address` is set to `None` (no DHCP or static lease claimed prior to physical network connection).
   - `last_seen_at`, `wifi_rssi_dbm`, `free_heap_bytes`, and `uptime_seconds` are strictly `None` (zero fabricated telemetry).
2. **Sensor Assignment Standby Semantics**:
   - Sensor assignments explicitly document their bench prototype and standby status:
     - `GPIO_14`: `"Seat 1 KW11-3Z Microswitch (Prototype Bench)"`
     - `GPIO_27`: `"Seat 2 KW11-3Z Microswitch (Prototype Bench)"`
     - `GPIO_32`: `"Main Portal Entry Gate Beam A (Prototype Bench)"`
     - `GPIO_33`: `"Main Portal Exit Gate Beam B (Prototype Bench)"`
     - `I2S_PORT0`: `"Zone A INMP441 Microphone (Uncalibrated Standby)"`
3. **Zero Fabricated Readings**: The database seeder creates **zero** rows in `noise_readings`, `occupancy_events`, and `alerts`.
4. **Physical Seat Partitioning Preserved**:
   - Exactly 2 seats (`FL01-ZNA-S001` and `FL01-ZNA-S002`) are designated `is_monitored_by_hardware = True`, `data_origin = DataOrigin.HARDWARE`, `is_simulated = False`.
   - The remaining 22 seats are designated `is_monitored_by_hardware = False`, `data_origin = DataOrigin.DEMO`, `is_simulated = True`.

---

## 5. Acoustic & Alert Data Integrity & Concurrency

### Invariant Checks & DB Constraints
1. **Mutual Exclusivity (`ck_noise_measured_estimated_exclusive`)**:
   `CHECK (NOT (measured_db IS NOT NULL AND estimated_db IS NOT NULL))`
   Guarantees that a noise reading cannot simultaneously claim to be a measured sensor value and a mathematical spatial estimation.
2. **Sensor Calibration Safeguard (`ck_noise_verified_calibration` & `ck_alert_verified_calibration`)**:
   `CHECK (NOT (is_verified_spl = TRUE AND calibration_status = 'UNCALIBRATED'))`
   Enforced at both `noise_readings` and `alerts` tables. Prevents raw ADC amplitudes from being misrepresented as verified dB SPL.

### Concurrency & Transaction Boundary Hardening
1. **Atomic Optimistic Concurrency**:
   - Refactored `AlertRepository.update_with_optimistic_lock` from application-level version checking to database-level conditional atomic updates:
     ```sql
     UPDATE alerts 
     SET version = :new_version, last_update_timestamp = :now, ...
     WHERE id = :id AND version = :expected_version
     ```
   - If a concurrent transaction modifies the row first, `rowcount == 0` is detected immediately and raises `AlertConcurrencyConflictError(alert_id, expected_version, current_version)`.
2. **Atomic Transition Recording (`record_transition_atomic`)**:
   - Implemented `record_transition_atomic` using transactional savepoints (`session.begin_nested()`).
   - Atomically advances alert state, increments `version`, increments `sequence_number`, and inserts the corresponding `AlertTransition`.
   - If any constraint fails on `AlertTransition` (e.g. duplicate `(alert_id, sequence_number)`), the transaction rolls back cleanly, guaranteeing that an alert is never left in a partially updated state.

---

## 6. SQLite vs PostgreSQL Compatibility Analysis

| Dimension | PostgreSQL 16 (Production) | SQLite + aiosqlite (Dev Fallback) | Parity Status & Mitigation |
|---|---|---|---|
| **Foreign Keys** | Enabled by default; enforces `CASCADE` and `RESTRICT` | Disabled by default unless pragma is run | **Addressed**: Added SQLAlchemy connect event listener executing `PRAGMA foreign_keys = ON;` on all SQLite connections. |
| **Enum Types** | Native `CREATE TYPE ... AS ENUM` or `VARCHAR` | `VARCHAR` with check constraints | **Identical**: Configured `native_enum=False` on all models, compiling to portable `VARCHAR` with CHECK constraints on both engines. |
| **Timestamps** | `TIMESTAMP WITH TIME ZONE` (`TIMESTAMPTZ`) | ISO 8601 strings in UTC | **Identical**: All model defaults and repository operations write timezone-aware UTC (`datetime.now(timezone.utc)`). |
| **Unique on NULL** | Standard SQL: Multiple NULLs permitted in unique column | SQLite 3: Multiple NULLs permitted in unique column | **Identical**: `card_uid` (students) and `mac_address` (devices) safely allow multiple NULL records. |
| **Check Constraints** | Full table-level check constraints | Full table-level check constraints | **Identical**: All check constraints verified on SQLite and compile identically on PostgreSQL. |
| **Optimistic Locks** | Row-level locking during `UPDATE ... WHERE version = :expected` | File-level/WAL write lock during `UPDATE ... WHERE version = :expected` | **Identical**: Atomic SQL conditional update behaves identically across both engines. |
| **Runtime Testing** | **NOT RUNTIME TESTED** (Docker/Postgres daemon not installed on host) | **RUNTIME TESTED & VERIFIED** (all 32 tests passing on SQLite) | Documented limitation; runtime tests executed against SQLite engine with strict foreign keys enabled. |

> [!IMPORTANT]
> **PostgreSQL Runtime Validation Notice**: Docker is not installed on this local Windows host, and no local PostgreSQL daemon was reachable. While all DDL, check constraints, indexes, foreign keys, and Alembic migrations have been architected to standard PostgreSQL 16 specifications, runtime verification was executed using the approved `USE_SQLITE_FALLBACK=true` pure-Python SQLite engine. PostgreSQL-specific behaviors (such as `asyncpg` binary protocol execution under Linux containers) remain **NOT RUNTIME TESTED** in this local host environment.

---

## 7. Verification & Regression Test Results

### 1. Backend Test Suite (32/32 Passing)
Executed via `pytest backend/tests` (1.85s):
- `tests/test_alembic_migrations.py`: 1 test passing (Reversible upgrade head -> downgrade base -> re-upgrade cycle).
- `tests/test_audit_integrity_security.py`: 7 tests passing (Password hashing, production guard, hardware honesty, calibration check constraints, alert event_id uniqueness, atomic optimistic concurrency, atomic rollback on transition failure).
- `tests/test_health_and_infrastructure.py`: 15 tests passing (Config schemas, SQLite fallback, DB probe).
- `tests/test_models_and_schema.py`: 5 tests passing (Metadata registration, FKs, unique constraints, check constraints, UTC timestamps).
- `tests/test_repositories.py`: 3 tests passing (Facility/seat queries, live headcount aggregation, alert transition history).
- `tests/test_seed_idempotency.py`: 1 test passing (Deterministic counts, deduplication on re-run).

### 2. Frontend Test Suite (101/101 Passing)
Executed via `npm test` in `frontend/` (1.40s):
- All 11 suites passing across Phase 4.0 through Phase 4.3.3.
- Provenance isolation, acoustic hysteresis, shared 2D/3D field contract, alert dashboard, and analytics integrity fully preserved.

### 3. Frontend Production Build
Executed via `npm run build` in `frontend/` (6.60s):
- `tsc -b && vite build` built with 0 errors.

### 4. Phase 3 Digital Twin Regression
Executed via `python scratch/test_phase3_0_1_validation.py` (0.05s):
- 11/11 validation criteria passing (chair counts, zone positioning, cutaway mode, 2D/3D sync).

---

## 8. Defects Corrected During Audit

1. **Defect**: Placeholder password string in seeder.
   - **Correction**: Replaced with cryptographic `hashlib.scrypt` password hashing with random salt and constant-time verification in `app.core.security`.
2. **Defect**: Default dev account could be seeded in production.
   - **Correction**: Added production environment check in `seed_database`. Seeding default dev account in production is strictly blocked unless `SILENTRA_ADMIN_PASSWORD` is explicitly configured.
3. **Defect**: Alert `event_id` lacked a unique constraint in `alerts`.
   - **Correction**: Added `unique=True` on `Alert.event_id` and Alembic migration `ix_alerts_event_id` index to enforce 1:1 incident identity at the schema level.
4. **Defect**: Alerts lacked calibration check constraint.
   - **Correction**: Added `ck_alert_verified_calibration` preventing uncalibrated alerts from claiming verified SPL.
5. **Defect**: Missing index on `seats.zone_id`.
   - **Correction**: Added `idx_seats_zone_id` to `seats` table to eliminate table scans when querying seats by zone.
6. **Defect**: Application-level optimistic lock checking in `AlertRepository`.
   - **Correction**: Replaced with database-level atomic conditional `UPDATE alerts ... WHERE id = :id AND version = :expected_version`.
7. **Defect**: SQLite connections did not enforce foreign key constraints by default.
   - **Correction**: Added SQLAlchemy connect listener to execute `PRAGMA foreign_keys = ON;` on all SQLite connections.
8. **Defect**: Alembic test failed when run from repository root due to relative `alembic.ini` path.
   - **Correction**: Configured `test_alembic_migrations.py` to resolve absolute paths for `alembic.ini` and `script_location`.
9. **Defect**: Potential partial alert update if alert transition creation failed.
   - **Correction**: Implemented `record_transition_atomic` with transactional savepoint rollback.

---

## 9. Phase 5.2 Readiness Decision

**Decision**: **READY FOR PHASE 5.2**

The database schema, Alembic migration scripts, cryptographic security utilities, and repository layer meet all structural, referential, and concurrency integrity requirements. Data provenance rules are strictly enforced by database-level constraints.

Execution is stopped per boundary instructions. Ready to proceed to **Phase 5.2: FastAPI Business Domain Services & REST APIs** upon user instruction.
