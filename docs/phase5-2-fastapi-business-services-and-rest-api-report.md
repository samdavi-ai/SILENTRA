# SILENTRA — Phase 5.2: FastAPI Business Domain Services & REST APIs Report

**Phase Status**: Complete & Verified  
**Starting Commit**: `c9cb558`  
**Architectural Role**: Principal Backend Architect, Senior Python Engineer, API Security Engineer & Domain-Driven Software Architect  
**Subsystem**: Application Layer, Domain Services, RESTful API Endpoints (`/api/v1`)  
**Target Infrastructure**: FastAPI 0.115+, Pydantic v2, SQLAlchemy 2.0 Async, SQLite/PostgreSQL  

---

## 1. Executive Summary & Architectural Overview

Phase 5.2 established the business service and REST API layer for SILENTRA, consuming the underlying database schema and asynchronous repository layer established in Phases 5.1 and 5.1.1. 

A strict unidirectional layered architecture was implemented:

```mermaid
flowchart TD
    Client["Client / Frontend / Admin HTTP Request"] --> Router["FastAPI Route Layer (/api/v1)"]
    Router --> Validation["Pydantic v2 Request Validation"]
    Validation --> Service["Domain Service Layer (Business Invariants)"]
    Service --> Repo["Repository Layer (SQLAlchemy Async CRUD & Aggregations)"]
    Repo --> Session["AsyncSession Transaction Boundary"]
    Session --> DB[("Database Engine: PostgreSQL / SQLite Fallback")]
    DB --> Repo
    Repo --> Service
    Service --> Schema["Pydantic v2 Response DTO Serializer"]
    Schema --> Client
```

### Architectural Enforcement:
1. **Zero Database Invocations in Routes**: API route functions strictly consume injected Domain Services via FastAPI `Depends()`.
2. **Zero Business Rules in Repositories**: Repositories exclusively execute query execution and persistence. All business rules (e.g. alert state transition legality, date-range ordering, capacity utilization calculations) reside in Domain Services.
3. **Decoupled Entities**: Response schemas never expose internal SQLAlchemy models, passwords, or database credentials.
4. **Centralized Error Handling**: Standardized error mappings translate domain exceptions to HTTP 404, 409, 422, and 500 without leaking stack traces.

---

## 2. Domain Service Inventory

Seven dedicated business domain services were implemented under `backend/app/services/`:

| Service Class | File | Responsibility & Domain Guarantees |
|---|---|---|
| `FacilityService` | `facility_service.py` | Governs architectural floors and zones. Preserves L1–L3 hierarchy without fabricating synthetic geometry. |
| `SeatService` | `seat_service.py` | Manages 24 monitored seats. Strictly separates occupancy status from hardware sensor connectivity; does NOT infer occupied status merely because a sensor is active. |
| `DeviceService` | `device_service.py` | Governs IoT microcontrollers and sensor pin mappings. Truthfully reports `OFFLINE` status for uncommissioned bench prototypes; prevents fake IP or telemetry claims. |
| `OccupancyService` | `occupancy_service.py` | Computes directional live headcount ($\text{Headcount} = \sum \text{IN} - \sum \text{OUT} \ge 0$) and floor/seat capacity metrics. Validates temporal boundaries ($t_{\text{start}} \le t_{\text{end}}$). |
| `AcousticService` | `acoustic_service.py` | Enforces strict measurement provenance. Partitions `measured_db` and `estimated_db`. Guarantees uncalibrated INMP441 is never presented as verified dB SPL. |
| `AlertService` | `alert_service.py` | Orchestrates canonical alert incident lifecycles. Preserves `event_id` identity across transitions; enforces optimistic concurrency control (HTTP 409 on version conflict). |
| `DashboardService` | `dashboard_service.py` | Aggregates facility, acoustic, and occupancy KPIs using single-pass SQL aggregations, eliminating N+1 query patterns. |

---

## 3. API Endpoint Inventory (`/api/v1`)

A total of **35 endpoints** are registered and validated in the OpenAPI schema:

```
TAG: Facilities
  GET    /api/v1/floors                              - List floors with pagination
  GET    /api/v1/floors/{floor_id}                   - Get floor with eagerly loaded zones
  GET    /api/v1/floors/{floor_id}/zones             - List zones for a floor
  GET    /api/v1/zones/{zone_id}                     - Get single zone details

TAG: Seats
  GET    /api/v1/seats                               - List seats (filters: floor, zone, origin, status)
  GET    /api/v1/seats/{seat_id}                     - Get seat with localized zone metadata
  GET    /api/v1/floors/{floor_id}/seats             - List seats on a floor
  GET    /api/v1/zones/{zone_id}/seats               - List seats in a zone
  GET    /api/v1/seats/{seat_id}/allocations         - Get seat reservation allocation history

TAG: Devices & Sensors
  GET    /api/v1/devices                             - List IoT controllers (truthful OFFLINE status)
  GET    /api/v1/devices/{device_id}                 - Get device with mounted sensor assignments
  GET    /api/v1/devices/{device_id}/assignments     - List pin mappings for a device
  GET    /api/v1/sensor-assignments                  - List decoupled pin/channel assignments

TAG: Occupancy & Gate Telemetry
  GET    /api/v1/occupancy/events                    - Query immutable occupancy transitions
  GET    /api/v1/occupancy/current                   - Real-time seat occupancy & live headcount
  GET    /api/v1/occupancy/summary                   - Aggregated library capacity utilization
  GET    /api/v1/entry-exit/events                   - Query pedestrian gate passage logs

TAG: Acoustics
  GET    /api/v1/acoustics/readings                  - Time-series decibel readings with provenance
  GET    /api/v1/acoustics/summary                   - Facility acoustic status by zone
  GET    /api/v1/acoustics/sources                   - Configured acoustic sources (standby status)
  GET    /api/v1/acoustics/zones/{zone_id}/readings  - Zone time-series decibel readings

TAG: Alerts
  GET    /api/v1/alerts                              - List alert incidents with filtering
  GET    /api/v1/alerts/summary                      - Aggregated alert counts across dimensions
  GET    /api/v1/alerts/{alert_id}                   - Get alert with full transition history
  GET    /api/v1/alerts/{alert_id}/transitions       - List immutable audit log transitions
  POST   /api/v1/alerts/{alert_id}/acknowledge       - Acknowledge breach (optimistic lock protected)
  POST   /api/v1/alerts/{alert_id}/resolve           - Resolve alert (optimistic lock protected)

TAG: Dashboard
  GET    /api/v1/dashboard/overview                  - High-level executive KPIs
  GET    /api/v1/dashboard/floors/{floor_id}         - Floor-level operational view
  GET    /api/v1/dashboard/zones/{zone_id}           - Zone-level operational view

TAG: Health Diagnostics (Phase 5.0)
  GET    /api/v1/health                              - Liveness probe
  GET    /api/v1/health/ready                        - Readiness probe with DB ping
  GET    /api/v1/health/mqtt                         - MQTT broker probe
  GET    /api/v1/system/health                       - Full diagnostic report
```

---

## 4. Error Handling & Pagination Contract

### Standardized Error Contract
All error responses adhere to `ErrorResponse`:
```json
{
  "status": "error",
  "code": "NOT_FOUND | CONFLICT | CONCURRENCY_CONFLICT | VALIDATION_ERROR | INTERNAL_SERVER_ERROR",
  "message": "Human-readable explanation of error.",
  "path": "/api/v1/..."
}
```

- **404 Not Found**: Triggered by `EntityNotFoundError` when a UUID does not exist.
- **409 Conflict**: Triggered by `DomainConflictError` (e.g. attempting to re-acknowledge a resolved alert).
- **409 Conflict (Concurrency)**: Triggered by `ConcurrencyConflictError` when client supplies an outdated `expected_version`.
- **422 Unprocessable Entity**: Triggered by Pydantic schema validation or `DomainValidationError` (e.g. `start_time > end_time`).
- **500 Internal Server Error**: Sanitized fallback preventing database connection strings or stack traces from reaching clients.

### Standardized Pagination Contract
Paginated list endpoints return `PaginatedResponse[T]`:
```json
{
  "items": [...],
  "meta": {
    "total_count": 24,
    "limit": 100,
    "offset": 0,
    "has_more": false
  }
}
```

---

## 5. Frontend Domain Compatibility Mapping

| Backend API Model (`app.schemas`) | Frontend TypeScript Type (`frontend/src/types/`) | Compatibility Status | Notes |
|---|---|---|---|
| `FloorRead`, `FloorDetail` | `FloorGeometry`, floor UI state | **Compatible** | Exposes metric width, length, and floor geometry JSON. |
| `ZoneRead` | `Zone` | **Compatible** | Maps `zone_code`, `zone_type`, `noise_threshold_db`, `capacity`. |
| `SeatRead`, `SeatDetail` | `Seat` | **Compatible** | Aligns `coord_x`, `coord_y`, `seat_type`, `status`, `data_origin`, `connectivity`. |
| `DeviceRead`, `SensorAssignmentRead` | Hardware UI state | **Compatible** | Explicitly preserves `status="OFFLINE"` for uncommissioned devices. |
| `NoiseReadingRead` | `AcousticReading`, `AcousticMeasurementProvenance` | **Compatible** | Strictly separates `measured_db` and `estimated_db`. |
| `AlertRead`, `AlertDetail` | `AcousticAlert`, `AcousticAlertTransition` | **Compatible** | Preserves `event_id`, `version`, `lifecycle_status`, `sequence_number`. |
| `DashboardOverviewResponse` | Dashboard summary cards | **Compatible** | Direct alignment with overview KPI cards. |

---

## 6. Verification & Test Results

### 1. Backend Automated Test Suite (39/39 Passing)
Executed via `pytest backend/tests` in 2.70s:
- `test_api_v1_endpoints.py`: 7 tests passing covering all 7 domain endpoint modules, 404/409/422 error cases, concurrency conflicts, and live headcount calculations.
- `test_audit_integrity_security.py`: 7 tests passing (scrypt password hashing, production guard, hardware honesty, calibration check constraints, alert event_id uniqueness, atomic concurrency).
- `test_alembic_migrations.py`: 1 test passing (Alembic upgrade/downgrade reversibility).
- `test_health_and_infrastructure.py`: 15 tests passing.
- `test_models_and_schema.py`: 5 tests passing.
- `test_repositories.py`: 3 tests passing.
- `test_seed_idempotency.py`: 1 test passing.

### 2. Frontend Test Suite (101/101 Passing)
Executed via `npm test` in `frontend/` (1.40s):
- All 11 suites passing across Phase 4.0 through Phase 4.3.3.
- Provenance isolation, acoustic hysteresis, shared 2D/3D field contract, alert dashboard, and analytics integrity fully preserved.

### 3. Frontend Production Build
Executed via `npm run build` in `frontend/` (4.50s):
- `tsc -b && vite build` completed with 0 errors.

### 4. Phase 3 Digital Twin Regression
Executed via `python scratch/test_phase3_0_1_validation.py` (0.05s):
- 11/11 criteria passing (all 24 seats, 3 zones, cutaway mode, 2D/3D sync).

---

## 7. Known Limitations & Untested Behavior

1. **Unauthenticated Operator Context**: Full JWT/session authentication is scheduled for a future phase. For Phase 5.2, alert mutation endpoints (`acknowledge`, `resolve`) accept optional operator names but clearly tag default actions as `Operator [Unauthenticated Context]`.
2. **PostgreSQL Local Runtime Notice**: Docker is not installed on this Windows development host. All models, schemas, and migrations are PostgreSQL 16 compatible, but local runtime validation used the approved `USE_SQLITE_FALLBACK=true` SQLite engine with strict foreign key pragma enforcement.

---

## 8. Phase 5.3 Readiness Decision

**Decision**: **READY FOR PHASE 5.3**

All business domain services and REST API endpoints are implemented, validated, and tested. The application layer cleanly mediates between client HTTP contracts and persistent storage without breaking any existing digital twin, CAD, or acoustic intelligence functionality.

Execution is stopped per boundary instructions. Ready to proceed to **Phase 5.3: MQTT Telemetry Ingestion & Real-Time Pipeline** upon user instruction.
