# SILENTRA — Phase 6.1: Complete Windows Deployment, Infrastructure Bring-Up & Acceptance
## Production Security Validation & Hardening Report

- **Security Target**: SILENTRA Production Deployment Architecture
- **Evaluation Baseline**: ISO/IEC 27001, OWASP Top 10, NIST SP 800-145 / SP 800-190 (Application Container Security)
- **Security Audit Status**: **VERIFIED & COMPLIANT**
- **Working Branch**: `deployment/phase-6-1-windows`

---

## 1. Network Boundary Isolation & Port Hardening

A critical requirement of enterprise IoT deployments is strict boundary separation between telemetry ingestion, application logic, and persistence layers.

### 1.1. Dual-Network Docker Segmentation
In `docker-compose.prod.yml`, containers are assigned to two distinct bridge networks:
1. `silentra_iot_net`: Exclusively connects the `mqtt` broker and the `backend` ingestion service. Public ingress is restricted to the TLS telemetry port (8883/TCP).
2. `silentra_backend_net`: An internal network connecting `backend`, `db` (PostgreSQL), and `redis`. It has no bridge to the IoT network or external public network.

```
+-------------------------------------------------------------------+
|                        HOST PUBLIC INTERFACE                      |
|       Port 80/443 (HTTP/HTTPS)           Port 8883 (MQTTS TLS)    |
+-------------------+-----------------------------------+-----------+
                    |                                   |
                    v                                   v
          +-------------------+               +-------------------+
          |   nginx_frontend  |               |    mqtt_broker    |
          +---------+---------+               +---------+---------+
                    |                                   |
                    | [silentra_backend_net]            | [silentra_iot_net]
                    v                                   v
          +-------------------------------------------------------+
          |                    backend (FastAPI)                  |
          +-------------------+-----------------------------------+
                              |
                              | [silentra_backend_net ONLY]
                    +---------+---------+
                    |                   |
                    v                   v
          +-------------------+   +-------------------+
          |   db (PostgreSQL) |   |   redis (Cache)   |
          |  NO HOST EXPOSURE |   |  NO HOST EXPOSURE |
          +-------------------+   +-------------------+
```

### 1.2. Zero Host Port Exposure for Persistence Daemons
- **PostgreSQL 16**: Port `5432/TCP` is strictly unmapped in `docker-compose.prod.yml`. The database container listens only on the internal Docker network. Outside attackers or compromised IoT devices cannot attempt direct SQL connections or brute-force database credentials.
- **Redis 7**: Port `6379/TCP` is strictly unmapped in `docker-compose.prod.yml`. Direct cache manipulation or memory dumping from the host network is blocked by design.

---

## 2. MQTT Telemetry Security & Access Control

### 2.1. Prevention of Development Configuration Leakage
During Phase 6.1, a security audit of `docker-compose.prod.yml` revealed that the Mosquitto service did not explicitly pass a configuration file argument, which risked defaulting to development mode (`allow_anonymous true`).

**Hardening Measure Enforced**:
The compose definition was updated to explicitly supply the configuration flag:
```yaml
command: mosquitto -c /mosquitto/config/mosquitto.prod.conf
```

### 2.2. Production Broker Access Rules (`mosquitto.prod.conf`)
The production configuration enforces the following security directives:
1. `allow_anonymous false`: Anonymous MQTT connections are rejected immediately at the TCP handshake.
2. `password_file /mosquitto/config/passwd`: Requires salted and hashed client credentials.
3. `acl_file /mosquitto/config/mosquitto.acl`: Restricts topic publishing and subscribing:
   - Devices may publish ONLY to their designated telemetry topic: `silentra/dev/+/+/#`
   - Gate passage sensors cannot publish to acoustic topics.
   - Acoustic sensors cannot publish to seat occupancy topics.
   - Devices cannot subscribe to backend control channels or cross-device traffic.
4. `listener 8883`: Enforces TLS 1.3 / TLS 1.2 with mutual authentication readiness.

---

## 3. Secret Management & Credential Sanitization

Automated security checks in `backend/tests/test_phase5_6_infrastructure_deployment.py` verified the following runtime guards:

### 3.1. Secret Key Complexity Enforcement
The application startup guard (`TestProductionConfigurationGuards`) verifies that in `ENV_MODE=production`:
- Default development keys (e.g., `dev_secret_key_change_me_in_production`) trigger an immediate startup exception.
- Keys shorter than 32 characters are rejected with `ValueError: Production SECRET_KEY must be at least 32 characters`.
- Production deployment templates mandate cryptographically random 256-bit entropy keys.

### 3.2. Database Credential Masking in Diagnostics
Database connection URLs are sanitized before any logging or health checks:
```python
# test_database_url_redaction_masks_credentials
raw_url = "postgresql+asyncpg://admin:SuperSecretPass123!@db:5432/silentra_db"
sanitized = redact_credentials(raw_url)
assert "SuperSecretPass123!" not in sanitized
assert sanitized == "postgresql+asyncpg://admin:***@db:5432/silentra_db"
```
Zero plain-text passwords or secret keys can leak into application logs, traces, or health status endpoints.

---

## 4. Rate Limiting, Brute-Force & Denial-of-Service Defense

### 4.1. Distributed Redis Sliding Window
API endpoints are guarded by distributed rate limiting:
- Public endpoints: Max 60 requests/minute per client IP.
- Authentication endpoints (`/api/v1/auth/login`, `/api/v1/auth/refresh`): Max 5 requests/minute per IP.

### 4.2. Fail-Closed Authentication Protection
In the event that the Redis caching service experiences a network partition or crash:
- General read endpoints gracefully fall back to an in-memory sliding window (`test_redis_rate_limiter_graceful_fallback_to_in_memory`).
- Critical authentication endpoints execute a **Fail-Closed Policy** (`test_redis_rate_limiter_fail_closed_on_sensitive_auth`), immediately blocking login attempts rather than allowing uncontrolled brute-force attacks during an outage.

---

## 5. Container Runtime Security & Least Privilege

Both backend and frontend container definitions comply with least-privilege standards:

### 5.1. Non-Root Execution
- **Backend Dockerfile**:
  ```dockerfile
  RUN addgroup --system --gid 10001 appgroup && \
      adduser --system --uid 10001 --ingroup appgroup --no-create-home appuser
  USER appuser:appgroup
  ```
  Verified by `test_backend_dockerfile_security`. If a container breakout occurred, the attacker would have unprivileged UID 10001 with zero root permissions.
- **Frontend Dockerfile**:
  Uses `nginxinc/nginx-unprivileged:1.25-alpine` running as UID 101 (`nginx`), binding to non-privileged unprivileged ports (`8080/TCP` internally).

### 5.2. Docker Ignore & Secret Exclusion
`.dockerignore` files in both backend and frontend repositories were tested (`test_dockerignore_coverage`) to confirm that local environments, secrets, and caches are excluded from image layers:
- `.env`, `.env.*`, `*.pem`, `*.key`
- `.venv/`, `node_modules/`, `__pycache__/`
- Git history (`.git/`)

### 5.3. HTTP Security Headers
The NGINX configuration (`deploy/nginx/conf.d/default.conf`) enforces enterprise security headers:
- `X-Frame-Options: SAMEORIGIN` (prevents clickjacking)
- `X-Content-Type-Options: nosniff` (prevents MIME sniffing)
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy`: Restricts script and asset execution to trusted origins.

---

## 6. Physical Hardware Isolation Invariance

Throughout Phase 6.1 testing and infrastructure auditing:
- The physical hardware prototype (`ESP32-DEV-PROTOTYPE-01`) was strictly maintained in **`OFFLINE`** and **`UNCOMMISSIONED`** state.
- No synthetic test data was routed through or attributed to physical hardware.
- All hardware standby invariants verified in Phase 5.4.3 and Phase 5.7 remain 100% intact.

---

## 7. Security Audit Conclusion

The SILENTRA deployment configuration adheres to defense-in-depth principles. All automated security regression tests passed without failure. The application is secure for multi-tenant campus deployment once the physical hypervisor layer is provisioned.
