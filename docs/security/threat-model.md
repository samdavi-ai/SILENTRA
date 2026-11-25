# SILENTRA — Threat Model & Security Boundaries

**Project:** SILENTRA — Smart Library Intelligence & Monitoring System  
**Document:** System Threat Model & Trust Boundary Specification  
**Phase:** 5.5 — Production Security Hardening  
**Target:** IoT Ingestion, Operator Web Application, Real-Time Distribution & Database

---

## 1. System Overview & Architecture Context

SILENTRA is an enterprise IoT and digital-twin facility intelligence platform. It processes telemetry from distributed microcontrollers (ESP32), aggregates environmental acoustic samples, calculates directional pedestrian gate counts, updates real-time seat occupancy, and serves administrative operators via REST APIs, WebSockets, and Server-Sent Events (SSE).

```mermaid
flowchart TD
    subgraph Untrusted Network
        Browser["Operator Browser<br/>(React UI)"]
        Attacker["Malicious / Untrusted Actors<br/>(Internet)"]
    end

    subgraph Hardware Perimeter
        ESP32["Physical ESP32 Devices<br/>(Microswitches, I2S Mic, Gates)"]
    end

    subgraph Ingestion & Broker Perimeter
        Broker["Eclipse Mosquitto Broker<br/>(Port 1883 / 9001 TLS)"]
    end

    subgraph Backend Application Perimeter
        API["FastAPI Application<br/>(RBAC, Rate Limiting, Audit Log)"]
        Broadcaster["EventBroadcaster & Outbox Dispatcher<br/>(In-Memory Channel Hub)"]
    end

    subgraph Storage Perimeter
        DB["PostgreSQL 16 Database<br/>(Relational, Outbox, Users)"]
    end

    Browser -- "HTTPS / Secure Cookies / Bearer" --> API
    Browser -- "WSS / SSE + Single-Use Ticket" --> API
    Attacker -. "Unauthorized Attacks" .-> API
    Attacker -. "Topic Injection / Probing" .-> Broker
    ESP32 -- "MQTTS + PBKDF2 Token" --> Broker
    Broker -- "MQTT Ingestion Worker" --> API
    API -- "Atomic SQLAlchemy Session" --> DB
    API -- "In-Memory Outbox Claim" --> Broadcaster
    Broadcaster -- "WSS / SSE Frames" --> Browser
```

---

## 2. Defined Trust Boundaries

| Boundary Index | Trust Boundary | Upstream Entity | Downstream Entity | Inherent Trust Level | Primary Security Enforcement |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **TB-1** | Browser to FastAPI Backend | Operator Web Browser | FastAPI REST Endpoints | **Untrusted** | HttpOnly Cookies / Bearer JWT, CSRF Tokens, Sliding Window Rate Limiting, Input Schema Validation. |
| **TB-2** | Streaming Handshake | Web Browser | WebSocket / SSE Endpoints | **Untrusted** | Single-Use, Purpose-Bound Tickets (60s TTL, burn-on-read), Query Param Redaction. |
| **TB-3** | ESP32 to MQTT Broker | Microcontroller Firmware | Mosquitto TCP Listener (1883) | **Semi-Trusted** | Device Token Authentication (PBKDF2-HMAC-SHA512), Topic ACLs, TLS Client Verification. |
| **TB-4** | MQTT Broker to Ingestion Pipeline | Mosquitto TCP/Unix | `TelemetryIngestionPipeline` | **Untrusted Wire** | Strict Draft 2020-12 JSON Schema Validation, Clock Drift Checks, Anti-Spoofing Identity Matching, Deduplication. |
| **TB-5** | FastAPI Backend to Database | Application Python Worker | PostgreSQL 16 / SQLite Engine | **Trusted Internal** | Parameterized Queries (SQLAlchemy ORM), Least-Privilege Database Role, TLS in Production. |
| **TB-6** | Outbox Dispatcher to Broadcaster | Backend Background Task | EventBroadcaster In-Memory Hub | **Trusted Internal** | Atomic State Transitions (`PENDING` -> `CLAIMED` -> `PUBLISHED`), Memory Queue Bounds. |
| **TB-7** | Administrative Controls | System Administrator | Provisioning / Config Engine | **Privileged** | Strict `ADMIN` Role Requirement, Device Re-Commissioning Invariance, Immutable Audit Logging. |

---

## 3. Threat Vectors & Mitigation Matrix

### Threat Vector 1: Unauthenticated Internet Users & Public Probing
- **Risk:** Automated vulnerability scanners or malicious internet actors attempt to read library occupancy, trigger alerts, or disrupt facility services.
- **Mitigation:**
  - Default-deny architecture on all non-public endpoints.
  - Production mode strictly rejects unauthenticated requests with HTTP 401 (`AUTHENTICATION_REQUIRED`).
  - Sliding-window IP rate limiting blocks probing.
  - No development bypass allowed in production mode.

### Threat Vector 2: Malicious Authenticated Operators & Privilege Escalation
- **Risk:** A low-privileged user (e.g., `VIEWER` or `OPERATOR`) attempts to invoke administrative APIs, modify floor geometry, alter user roles, or provision rogue devices.
- **Mitigation:**
  - Centralized Role-Based Access Control (RBAC) enforced on the backend.
  - Strict role hierarchy: `ADMIN` > `LIBRARIAN` > `OPERATOR` > `VIEWER`.
  - Roles extracted strictly from verified server session/token context; client-provided role claims in request bodies are ignored.
  - Default-deny evaluation: unauthorized actions return HTTP 403 (`INSUFFICIENT_PERMISSIONS`).

### Threat Vector 3: Compromised Device Credentials & Rogue Device Injection
- **Risk:** An attacker extracts token credentials from an ESP32 microcontroller or sniffs unencrypted traffic and attempts to inject false occupancy or acoustic data.
- **Mitigation:**
  - Microcontroller credentials use PBKDF2-HMAC-SHA512 tokens with 100,000 iterations and unique 16-byte salts.
  - Plaintext tokens are returned strictly once at provisioning time and never stored in the database.
  - Mosquitto per-device ACLs restrict publishing strictly to assigned sensor topics.
  - Ingestion pipeline verifies database `sensor_assignments` matching topic entity and hardware pin.
  - Device revocation is instantaneous: revoked devices cannot publish or authenticate.

### Threat Vector 4: Replayed Device Messages
- **Risk:** An attacker captures valid MQTT telemetry packets and replays them at a later time to falsify library occupancy or headcount.
- **Mitigation:**
  - Durable idempotency tracking in `ingested_messages` by `(device_code, message_id)`. Replays are recognized as `DUPLICATE` and dropped.
  - Clock drift boundary: messages with timestamps $> 30$ seconds in the future or $> 24$ hours in the past are rejected with `TIMESTAMP_DRIFT`.
  - Monotonic sequence numbers and timestamp checks drop out-of-order state transitions.

### Threat Vector 5: Stolen Browser Sessions & Token Theft
- **Risk:** Session tokens or Bearer credentials are stolen via browser history, Referer headers, or cross-site scripting (XSS).
- **Mitigation:**
  - Browser sessions use `HttpOnly`, `Secure` (production), and `SameSite=Lax` cookies, preventing JavaScript access.
  - Bearer tokens are kept in memory and never persisted in `localStorage`.
  - Strict Content-Security-Policy (CSP) headers and input sanitization prevent XSS execution.

### Threat Vector 6: WebSocket & SSE Ticket Theft
- **Risk:** An attacker intercepts a real-time connection URL containing a ticket and attempts to establish an unauthorized surveillance stream.
- **Mitigation:**
  - Single-use ticket mechanism (`secrets.token_urlsafe(32)`): the ticket is invalidated on first consumption ("burn-on-read").
  - 60-second strict TTL.
  - Purpose binding: a ticket generated for WebSocket cannot connect to SSE.
  - Query parameters are redacted in logs.

### Threat Vector 7: SSE Cursor Manipulation
- **Risk:** An attacker tampers with `Last-Event-ID` to replay historical events or cause buffer exhaustion.
- **Mitigation:**
  - Unknown, corrupt, or expired cursors immediately terminate replay and emit `control.resync_required`, directing the client to re-synchronize via REST snapshot.

### Threat Vector 8: Credential Leakage in Audit Logs & Error Responses
- **Risk:** Passwords, device tokens, or connection strings appear in logs, terminal traces, or API 500 error responses.
- **Mitigation:**
  - Standardized masking utilities (`mask_credential()`, `redact_ticket()`).
  - Passwords and token fields are excluded from Pydantic `repr` (`repr=False`).
  - Production error handlers return sanitized JSON without internal stack traces.

### Threat Vector 9: Cross-Site Request Forgery (CSRF)
- **Risk:** An attacker tricks an authenticated operator into executing state-changing operations via an external malicious website.
- **Mitigation:**
  - `SameSite=Lax` on session cookies blocks cross-origin state-changing submissions.
  - Custom header verification (`X-Requested-With` / `Authorization`) required on all mutating endpoints.

### Threat Vector 10: Denial-of-Service (DoS) & Resource Exhaustion
- **Risk:** Flooding the API with rapid login attempts, outbox events, or WebSocket connection requests exhausts CPU, memory, or database connections.
- **Mitigation:**
  - Sliding-window rate limiter clamps login attempts to 5 per minute per IP.
  - WebSocket ticket generation clamped to 30 per minute per operator.
  - Bounded memory queues (maxsize 32) in event broadcaster with overflow buffering to durable database storage.
  - Hardware prototype device `ESP32-DEV-PROTOTYPE-01` is permanently pinned to `OFFLINE / UNCOMMISSIONED`, preventing simulated resource loops.

---

## 4. Threat Model Sign-Off

The SILENTRA security architecture implements defense-in-depth across the physical hardware boundary, broker perimeter, application API layer, real-time distribution bus, and client web application. All access is governed by default-deny authentication, least-privilege RBAC, and cryptographically verified identity.
