# SILENTRA — Production Deployment Guide

## 1. Scope & Prerequisites

This guide defines the end-to-end operational procedure for deploying SILENTRA (Smart Library Intelligence & Monitoring System) into a production Linux or container host environment.

### Hardware & System Requirements
- **Operating System**: Linux (Ubuntu 22.04 LTS+, Debian 12+, RHEL 9+) or cloud container runtime.
- **CPU**: Minimum 2 cores (Recommended: 4+ cores).
- **RAM**: Minimum 4 GB RAM (Recommended: 8+ GB RAM).
- **Disk**: Minimum 20 GB SSD storage mounted on `/var/lib/docker`.
- **Software Dependencies**:
  - Docker Engine 24.0+
  - Docker Compose v2.20+
  - OpenSSL 3.0+
  - Mosquitto Clients (`mosquitto_sub`, `mosquitto_pub`) for smoke tests.

---

## 2. Secrets Generation & Environment Preparation

Before launching any container, generate cryptographically secure credentials:

```bash
# Generate 256-bit cryptographically secure keys
export SECRET_KEY=$(openssl rand -hex 32)
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export MQTT_BACKEND_PASSWORD=$(openssl rand -hex 24)
```

Create `/opt/silentra/.env.production` with strict file permissions (`chmod 600`):

```bash
cat <<EOF > /opt/silentra/.env.production
# --- Environment & Core Security ---
ENVIRONMENT=production
DEBUG=false
SECRET_KEY=${SECRET_KEY}
APP_MODE=HYBRID

# --- Database Credentials ---
POSTGRES_USER=silentra_admin
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
POSTGRES_DB=silentra_prod
POSTGRES_PORT=5432

# --- MQTT Telemetry Broker ---
MQTT_BROKER_HOST=mqtt
MQTT_BROKER_PORT=1883
MQTT_TLS_PORT=8883
MQTT_BACKEND_USERNAME=silentra_backend_srv
MQTT_BACKEND_PASSWORD=${MQTT_BACKEND_PASSWORD}
ENABLE_MQTT_SUBSCRIBER=true

# --- Distributed Cache & Rate Limiting ---
REDIS_URL=redis://redis:6379/0
REDIS_RATE_LIMIT_ENABLED=true
REDIS_FAIL_CLOSED_AUTH=true

# --- Ingress Networking ---
HTTP_PORT=80
HTTPS_PORT=443
BACKEND_CORS_ORIGINS=["https://library.university.edu"]
EOF
```

---

## 3. Mosquitto Broker TLS Configuration

In production, external sensor communication over port 8883 mandates TLS 1.3 encryption:

1. Place certificates in `deploy/mosquitto/config/certs/`:
   - `ca.crt`: Certificate Authority root.
   - `server.crt`: Broker public certificate.
   - `server.key`: Broker private key (`chmod 600`).
2. Generate password file for backend ingestion and provisioning:
   ```bash
   mosquitto_passwd -c deploy/mosquitto/config/mosquitto.passwd silentra_backend_srv
   ```
3. Ensure `deploy/mosquitto/config/mosquitto.conf` has ACL authorization enabled:
   ```conf
   per_listener_settings true

   listener 1883 0.0.0.0
   allow_anonymous false
   password_file /mosquitto/config/mosquitto.passwd
   acl_file /mosquitto/config/mosquitto.acl

   listener 8883 0.0.0.0
   cafile /mosquitto/config/certs/ca.crt
   certfile /mosquitto/config/certs/server.crt
   keyfile /mosquitto/config/certs/server.key
   require_certificate false
   password_file /mosquitto/config/mosquitto.passwd
   acl_file /mosquitto/config/mosquitto.acl
   ```

---

## 4. Step-by-Step Initial Deployment Procedure

### Step 4.1: Pull Images & Build Containers
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production build --no-cache
```

### Step 4.2: Start Core Infrastructure Services
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d db mqtt redis
```

### Step 4.3: Verify Infrastructure Health
```bash
# Check container statuses until all show (healthy)
docker compose -f docker-compose.prod.yml ps

# Confirm database connectivity
docker compose -f docker-compose.prod.yml exec db pg_isready -U silentra_admin -d silentra_prod

# Confirm Redis connectivity
docker compose -f docker-compose.prod.yml exec redis redis-cli ping
```

### Step 4.4: Execute Database Schema Migrations
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm backend alembic upgrade head
```

### Step 4.5: Start Application Services (Backend & Frontend)
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d backend frontend
```

---

## 5. Post-Deployment Verification & Smoke Testing

Execute health and connectivity assertions:

```bash
# 1. Frontend Web & Reverse Proxy Health
curl -s -o /dev/null -w "%{http_code}\n" http://localhost/healthz
# Expected output: 200

# 2. Backend API Readiness (verifies DB, MQTT, and Redis connectivity)
curl -s http://localhost/api/v1/health/ready
# Expected response: {"status":"ready","database":"connected","broker":"connected",...}

# 3. Real-time Streaming Health
curl -s http://localhost/api/v1/health/realtime
# Expected response: {"status":"healthy","transport":"in_memory",...}

# 4. Verify Unprivileged Execution
docker compose -f docker-compose.prod.yml exec backend id
# Expected: uid=10001(silentra) gid=10001(silentra)

docker compose -f docker-compose.prod.yml exec frontend id
# Expected: uid=101(nginx) gid=101(nginx)
```

---

## 6. Logging, Monitoring & Maintenance

- **Inspect Aggregated Logs**:
  ```bash
  docker compose -f docker-compose.prod.yml logs -f --tail=100
  ```
- **Inspect Specific Service**:
  ```bash
  docker compose -f docker-compose.prod.yml logs -f backend
  ```
- **Inspect Container Resource Usage**:
  ```bash
  docker stats
  ```
