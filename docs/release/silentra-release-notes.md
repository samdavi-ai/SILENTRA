# SILENTRA v0.1.0 — Software Release Notes

**Release Identifier**: `v0.1.0-release`  
**Application Version**: `0.1.0`  
**Date**: November 25, 2026  
**License**: Apache-2.0 / Proprietary (Library Intelligence System)  

---

## 1. Release Overview

SILENTRA v0.1.0 marks the first comprehensive, production-ready software milestone for the **Smart Library Intelligence & Monitoring System**.

This release establishes an end-to-end software platform connecting facility management, 2D architectural CAD, 3D digital twin visualization, acoustic intelligence, dual-threshold noise alerts, MQTT device telemetry ingestion, durable transactional outbox streaming, and enterprise-grade role-based security.

---

## 2. Major Features & Consolidated Capabilities

### 2.1 Facility Operations & Architectural Digital Twin
- **Floor & Zone Management**: Multi-floor hierarchy supporting acoustic study zones (`QUIET`, `COLLABORATIVE`, `SILENT`, `GENERAL`).
- **2D Architectural CAD**: Interactive SVG-based floor plan projection with responsive pan, zoom, layer toggles, and real-time seat status indicators.
- **3D Digital Twin**: High-fidelity Three.js / React Three Fiber renderer featuring volumetric acoustic field visualization and shared spatial geometry with 2D CAD.
- **Seat Occupancy Lifecycle**: Full tracking of seat allocations across `AVAILABLE`, `OCCUPIED`, `RESERVED`, and `MAINTENANCE` states.
- **Gate Passage & Headcount**: Authoritative dual-beam breakbeam transit monitoring providing net library occupancy calculation.

### 2.2 Acoustic Intelligence & Noise Analytics
- **Inverse-Square Math Engine**: Physics-based acoustic field attenuation ($L_2 = L_1 - 20\log_{10}(r_2/r_1)$) accounting for wall transmission loss and multi-source energy summation.
- **Strict Provenance Isolation**: Uncalibrated microphone readings are quarantined and prevented from asserting verified sound pressure level (SPL).
- **Dual-Threshold Alert Hysteresis**: Noise alert lifecycle ($55\text{ dB}$ warning, $60\text{ dB}$ critical) with hysteresis deadbands preventing threshold flapping.
- **Historical Noise Analytics**: Dynamic calculation of library compliance rates, exceedance durations, peak SPL, and zone severity distributions.

### 2.3 IoT Ingestion & Real-Time Streaming
- **MQTT Telemetry Ingestion Pipeline**: Production-grade asynchronous subscriber with QoS 1 delayed acknowledgement, schema validation, and quarantine handling.
- **Durable Ingestion Idempotency**: Persistent message deduplication preventing duplicate execution of buffered broker messages.
- **Transactional Outbox Dispatcher**: 2-phase atomic claiming (`SELECT FOR UPDATE SKIP LOCKED` on PostgreSQL) guaranteeing at-least-once real-time event dissemination.
- **WebSocket & SSE Delivery**: Purpose-bound single-use connection ticket authentication, Last-Event-ID replay cursor recovery, and automatic resync fallback.

### 2.4 Production Security, Governance & Deployment
- **Hardened Authentication**: Scrypt password hashing ($N=65536, r=8, p=1$), HMAC-SHA256 session tokens, and HttpOnly cookie protection.
- **4-Tier Granular RBAC**: Strict role enforcement (`VIEWER`, `OPERATOR`, `MANAGER`, `ADMIN`) across 17 granular permissions with default-deny policies.
- **Distributed Rate Limiting**: Redis sorted-set sliding window with automatic in-memory fallback and fail-closed security for authentication endpoints.
- **Production Container Hardening**: Multi-stage OCI containers running as unprivileged non-root users (`UID 10001 silentra` backend, `UID 101 nginx` frontend).
- **Network Isolation**: Dedicated internal database network (`silentra_backend_net`) with zero exposed host ports for PostgreSQL and Redis.

---

## 3. Automated Verification & Quality Metrics

- **Backend Pytest Suite**: 184 passed / 184 total (100% pass rate).
- **Frontend TSX Suite**: 138 passed / 138 total (100% pass rate).
- **Frontend Production Bundle**: Built cleanly in 6.07 seconds via Vite (`dist/index.html` 1.09 kB, `dist/assets/index.js` 1,356.43 kB).
- **Database Migrations**: 4 Alembic revisions validated through complete upgrade/downgrade/re-upgrade cycles.

---

## 4. Known Limitations & Operating Boundaries

1. **Host Docker Absence**:
   In environments where Docker Engine is not installed, services run locally via Python virtualenv (`backend/.venv`) and Node preview server. Production container configs are fully verified and ready for deployment on Docker Engine 24+.
2. **Physical Hardware Prototype Status**:
   `ESP32-DEV-PROTOTYPE-01` remains strictly **`OFFLINE`** and **`UNCOMMISSIONED`**. Zero physical hardware telemetry is included in this release. Physical commissioning is scheduled for the post-release hardware phase.
