# SILENTRA — Phase 5.5: Production Security, Authentication & Authorization Audit

**Project:** SILENTRA — Smart Library Intelligence & Monitoring System  
**Phase:** Phase 5.5 — Production Security, Authentication & Authorization Hardening  
**Audit Date:** 2026-11-24  
**Starting Commit:** `062af93` (`test(integration): validate end-to-end SILENTRA system workflows`)  
**Scope:** Operator Identity & Auth, Role-Based Access Control (RBAC), Device Lifecycle Security, API Endpoint Protection, WebSocket/SSE Connection Security, Password Hashing, Rate Limiting, Audit Logging, and Secret Management.

---

## 1. Executive Summary & Audit Classification

An exhaustive audit of the SILENTRA codebase was performed across backend APIs, domain services, database schemas, cryptographic utilities, MQTT broker configurations, and real-time streaming boundaries.

### Summary of Classifications

| Classification | Count | Description |
| :--- | :---: | :--- |
| **PASS** | 14 | Directly verified, production-grade controls meeting or exceeding baseline standards. |
| **GAP** | 7 | Required capability missing or partially implemented. |
| **VULNERABILITY** | 3 | Direct security defect requiring immediate structural remediation. |
| **RISK** | 5 | Architectural or configuration hazard requiring proactive hardening. |
| **BLOCKED BY ENVIRONMENT** | 2 | Native broker and database services requiring external host runtime. |

---

## 2. Detailed Findings by Security Dimension

### Dimension 1: Operator Authentication & Session Lifecycle
- **VULNERABILITY [VULN-01]: Token Authentication Bypass & Lack of Verification**
  - *Location:* `backend/app/api/deps_auth.py:64-87`
  - *Detail:* In the current `authenticate_token(token)` implementation, any non-empty string (excluding `"invalid_token"`) is accepted as a valid Bearer token without verifying against a database user record, cryptographic signature, or session store. The string is directly converted to `operator_name = clean_token` and granted `role="librarian"`.
  - *Remediation:* Implement structured session tokens (cryptographically secure tokens) backed by the `User` model, verifying active account status (`is_active == True`).
- **GAP [GAP-01]: Missing Login & Logout Endpoints**
  - *Location:* `backend/app/api/routes/auth.py`
  - *Detail:* `auth.py` only implements `/auth/ws-ticket`. There is no `POST /api/v1/auth/login` endpoint for operator authentication, nor a `POST /api/v1/auth/logout` endpoint for session termination.
  - *Remediation:* Implement dedicated login and logout endpoints supporting both secure HttpOnly session cookies and Authorization Bearer headers.
- **PASS [SEC-01]: Client-Supplied Identity Spoofing Rejection**
  - *Location:* `backend/app/api/deps_auth.py:40-54`, `backend/app/api/routes/alerts.py:101-140`
  - *Detail:* Route mutation handlers ignore client-supplied operator names in JSON payloads and bind actions strictly to `OperatorContext.operator_name`.
- **RISK [RISK-01]: Unauthenticated Development Fallback Leakage**
  - *Location:* `backend/app/api/deps_auth.py:100-108`
  - *Detail:* In non-production environments, unauthenticated calls receive an automatic `OperatorContext(role="operator", is_authenticated=False)`. If `ENVIRONMENT` is accidentally set to anything other than `"production"` (e.g. `"prod"`, `"staging"`, or omitted), the bypass remains active.
  - *Remediation:* Ensure case-insensitive check and fail-closed validation.

---

### Dimension 2: Password Hashing & Work Factor
- **GAP [GAP-02]: scrypt Work Factor Below Modern OWASP Recommendation**
  - *Location:* `backend/app/core/security.py:13-17`
  - *Detail:* scrypt parameters are currently set to $N=16384, r=8, p=1$ (~45ms execution). Modern OWASP guidelines recommend $N=65536, r=8, p=1$ (or Argon2id).
  - *Benchmark on Host:*
    - $N=16384$: ~45ms
    - $N=32768$: ~91ms
    - $N=65536$: ~174ms (with `maxmem=134217728`)
  - *Remediation:* Upgrade default parameters to $N=65536, r=8, p=1, \text{maxmem}=128\,\text{MB}$.
- **PASS [SEC-02]: Salt Generation & Constant-Time Verification**
  - *Location:* `backend/app/core/security.py:28, 69`
  - *Detail:* `secrets.token_bytes(16)` provides 128-bit cryptographically secure salts. Verification uses `secrets.compare_digest` to prevent timing side-channel attacks.
- **GAP [GAP-03]: Lack of In-Place Password Hash Upgrade Mechanism**
  - *Location:* `backend/app/core/security.py`
  - *Detail:* Hashes do not have an automated re-hash check (`needs_rehash`) to upgrade older $N=16384$ hashes upon successful login without requiring a password reset.
  - *Remediation:* Implement `needs_rehash(hashed_password: str)` and upgrade upon successful login.

---

### Dimension 3: Role-Based Access Control (RBAC)
- **VULNERABILITY [VULN-02]: Missing Endpoint Authorization Across Most Routes**
  - *Location:* `backend/app/api/routes/devices.py`, `facilities.py`, `seats.py`, `acoustics.py`, `dashboard.py`, `occupancy.py`
  - *Detail:* With the exception of `alerts.py` (which checks `get_current_operator`), NONE of the other API route files inject `get_current_operator` or role dependencies. Any caller can access these endpoints without authentication.
  - *Remediation:* Introduce centralized RBAC permission dependencies (`require_permission`, `require_role`) across all protected endpoints.
- **GAP [GAP-04]: Missing Centralized Permission Definitions**
  - *Location:* `backend/app/schemas/enums.py:7-11`
  - *Detail:* `UserRole` only defines `ADMIN`, `LIBRARIAN`, `VIEWER`. The required `OPERATOR` role is missing, and there is no discrete permission matrix mapping roles to authorized operations.
  - *Remediation:* Define discrete permissions and expand `UserRole` to include `OPERATOR`.

---

### Dimension 4: Device Authentication & Provisioning
- **PASS [SEC-03]: Cryptographic Token Hashing via PBKDF2-HMAC-SHA512**
  - *Location:* `backend/app/services/device_provisioning_service.py:71-86`
  - *Detail:* Device tokens are hashed using PBKDF2-HMAC-SHA512 with 100,000 iterations and a 16-byte cryptographic salt. Plaintext tokens are returned strictly once during provisioning.
- **PASS [SEC-04]: Hardware Prototype Standby Invariance**
  - *Location:* `backend/app/mqtt/authz.py:74-78`, `backend/app/services/device_provisioning_service.py:125-135`
  - *Detail:* `ESP32-DEV-PROTOTYPE-01` is strictly prevented from publishing or commissioning. Any attempt raises `UncommissionedDeviceError`.
- **PASS [SEC-05]: Topic & Sensor Assignment Binding**
  - *Location:* `backend/app/mqtt/authz.py:100-175`
  - *Detail:* Devices can only publish to topics corresponding to physical sensor assignments mapped in `sensor_assignments` table. Cross-device publishing is blocked (`IdentityMismatchError`).

---

### Dimension 5: MQTT Broker & ACL Security
- **PASS [SEC-06]: Production Anonymous Access Disabled**
  - *Location:* `deploy/mosquitto/config/mosquitto.prod.conf:13, 20`
  - *Detail:* `allow_anonymous false` is enforced on both TCP port 1883 and WebSocket port 9001 with explicit `password_file` and `acl_file`.
- **PASS [SEC-07]: Per-Device Topic Authorization Patterns**
  - *Location:* `backend/app/core/mqtt_authz.py:110-185`
  - *Detail:* Mosquitto ACL generator restricts each device to its assigned telemetry channels and permits read access only to its specific device command topics (`silentra/+/+/device/{device_id}/cmd/+`).
- **BLOCKED BY ENVIRONMENT [ENV-01]: Live Mosquitto Daemon Verification**
  - *Detail:* Eclipse Mosquitto daemon is not installed as a local Windows service or container. Verified via configuration audit and Python wire broker unit tests.

---

### Dimension 6: WebSocket & Server-Sent Events (SSE) Security
- **PASS [SEC-08]: Single-Use, Short-Lived Ticket Mechanism**
  - *Location:* `backend/app/api/deps_auth.py:120-171`
  - *Detail:* Connection tickets are generated via `secrets.token_urlsafe(32)`, expire after 60 seconds, and are atomically removed on first read (`burn-on-read`), preventing credential exposure in query strings.
- **PASS [SEC-09]: Purpose-Bound Tickets**
  - *Location:* `backend/app/api/deps_auth.py:162-169`
  - *Detail:* Tickets generated for `ws` cannot be used to connect to `sse`, and vice-versa, preventing cross-protocol ticket reuse.
- **RISK [RISK-02]: In-Memory Ticket Registry in Multi-Instance Deployments**
  - *Location:* `backend/app/api/deps_auth.py:27`
  - *Detail:* `_ws_tickets` is stored in process memory. In a multi-instance cluster without sticky sessions or distributed ticket validation, a ticket issued by Instance A might fail if consumed on Instance B.
  - *Remediation:* Document limitation and implement HMAC-signed self-contained tickets with replay prevention or centralized ticket store.

---

### Dimension 7: Frontend Security & Settings Screen
- **PASS [SEC-10]: No Plaintext Secrets in Client-Side Storage**
  - *Location:* `frontend/src/`
  - *Detail:* Frontend stores zero private keys, passwords, or broker master credentials in `localStorage` or `sessionStorage`.
- **PASS [SEC-11]: Settings Screen Obfuscation**
  - *Location:* `frontend/src/features/settings/SettingsPage.tsx`
  - *Detail:* Settings screen renders an uncommissioned section placeholder and exposes zero tokens or raw credentials.
- **GAP [GAP-05]: Frontend Lacks Session Token Header Injection**
  - *Location:* `frontend/src/services/realtime/realtimeManager.ts:163-165`
  - *Detail:* `realtimeManager.ts` supports `options.authHeader`, but the main API client lacks an authenticated session lifecycle hook to handle 401 re-authentication.

---

### Dimension 8: Rate Limiting & Abuse Protection
- **VULNERABILITY [VULN-03]: Absence of Rate Limiting on Authentication & Sensitive APIs**
  - *Location:* `backend/app/main.py`, `backend/app/api/`
  - *Detail:* There is no rate limiter middleware or dependency configured. Attackers could attempt brute-force dictionary attacks against operator passwords or flood `/auth/ws-ticket` to exhaust server memory.
  - *Remediation:* Implement sliding window / token bucket rate limiter middleware for sensitive endpoints (`/auth/login`, `/auth/ws-ticket`, `/devices/{id}/provision`).

---

### Dimension 9: Audit Logging & Security Observability
- **GAP [GAP-06]: Lack of Centralized Security Audit Logger**
  - *Location:* `backend/app/core/logging.py`
  - *Detail:* Security events (failed logins, privilege escalation attempts, token consumption failures) are logged haphazardly across modules without a standardized audit event format.
  - *Remediation:* Create a structured `log_security_event()` utility producing consistent JSON audit logs with timestamp, actor, action, resource, outcome, and IP.
- **PASS [SEC-12]: Credential Masking in Logs**
  - *Location:* `backend/app/core/security.py:74-83`, `backend/app/api/deps_auth.py:30-36`
  - *Detail:* Ticket logger redacts ticket secrets (`[REDACTED]` or `ab...cd`); credential logger masks passwords and secrets.

---

### Dimension 10: Secrets & Deployment Configuration
- **PASS [SEC-13]: Comprehensive Gitignore for Credentials**
  - *Location:* `.gitignore:1-26`
  - *Detail:* `.env`, `deploy/mosquitto/config/passwd`, certificates (`*.pem`, `*.key`), and SQLite databases are strictly excluded from version control.
- **PASS [SEC-14]: Production Seeding Guard**
  - *Location:* `backend/app/db/seed.py:58-64`
  - *Detail:* In production (`ENVIRONMENT=production`), automatic seeding of default librarian accounts is blocked unless explicitly provided via `SILENTRA_ADMIN_PASSWORD`.
- **GAP [GAP-07]: Missing Production Startup Validator for Default SECRET_KEY**
  - *Location:* `backend/app/core/config.py:32-35`
  - *Detail:* `SECRET_KEY` defaults to `"silentra_dev_secret_key_change_in_production_min32chars"`. There is no startup validator that forces the application to fail-closed if running in production with this default key.
  - *Remediation:* Add a Pydantic model validator raising a fatal configuration error if `ENVIRONMENT == "production"` and `SECRET_KEY` is default or insecure.
- **BLOCKED BY ENVIRONMENT [ENV-02]: Live PostgreSQL 16 Server Verification**
  - *Detail:* Verified via SQLite in-memory engine and `asyncpg` configuration audit.

---

## 3. Prioritized Security Implementation Plan (Phase 5.5)

1. **Step 1: Threat Model (`docs/security/threat-model.md`)** — Document attack surfaces, threat vectors, trust boundaries, and mitigation architecture.
2. **Step 2: Password Hashing Hardening (`backend/app/core/security.py`)** — Upgrade scrypt work factor to $N=65536, r=8, p=1$ (with $\text{maxmem}=128\,\text{MB}$), add hash version metadata, implement constant-time verification, and add `needs_rehash()`.
3. **Step 3: Operator Authentication & Session Management (`backend/app/api/deps_auth.py`, `backend/app/api/routes/auth.py`)** — Implement `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, session token verification, disabled account rejection, and HttpOnly/Bearer support.
4. **Step 4: Centralized RBAC System (`backend/app/core/rbac.py`, `backend/app/schemas/enums.py`)** — Define discrete permissions and roles (`ADMIN`, `LIBRARIAN`, `OPERATOR`, `VIEWER`), and enforce default-deny authorization on all API routes.
5. **Step 5: API Route Protection (`backend/app/api/routes/*.py`)** — Apply RBAC dependencies across all endpoints (`devices.py`, `facilities.py`, `seats.py`, `acoustics.py`, `dashboard.py`, `occupancy.py`).
6. **Step 6: Rate Limiting Middleware (`backend/app/core/rate_limit.py`)** — Implement bounded sliding window rate limiter for login, tickets, and device provisioning.
7. **Step 7: Security Audit Logging (`backend/app/core/audit.py`)** — Standardize structured security event emission.
8. **Step 8: Production Fail-Closed Configuration (`backend/app/core/config.py`)** — Add validator preventing default `SECRET_KEY` in production.
9. **Step 9: Automated Security Test Suite (`backend/tests/test_phase5_5_security_hardening.py`)** — Add comprehensive regression tests covering all hardened boundaries.
