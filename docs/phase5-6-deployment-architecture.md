# SILENTRA — Phase 5.6: Production Deployment Architecture & Operational Topology

## 1. Executive Summary & Architecture Overview

SILENTRA (Smart Library Intelligence & Monitoring System) employs a multi-tiered, containerized micro-service topology optimized for high-throughput sensor telemetry ingestion, transactional data integrity, deterministic real-time frontend streaming, and strict operational security.

This document formalizes the production deployment topology, process model, network boundaries, storage persistence strategy, secret injection, health-readiness sequencing, and disaster-recovery failure domains for on-premise or cloud container hosts (Docker Compose / OCI / Kubernetes).

---

## 2. Component Deployment Topology

```mermaid
flowchart TD
    subgraph Host["Host Edge / Physical Network"]
        ClientBrowser["Web Browser (Desk Users / Staff)"]
        ESP32Devs["Physical / Synthetic ESP32 Nodes"]
    end

    subgraph ReverseProxy["Edge Routing & Ingress"]
        Nginx["Frontend SPA & Reverse Proxy\n(nginxinc/nginx-unprivileged:alpine)\nPort 80 (HTTP) / Port 443 (TLS)"]
    end

    subgraph InternalNetwork["Internal Bridge Network: silentra_backend_net (Isolated)"]
        Backend["FastAPI Ingestion & Domain Backend\n(python:3.12-slim, UID 10001)\nPort 8000 (Internal)"]
        OutboxWorker["Outbox Dispatcher Service\n(Autonomous Background Worker)"]
        MqttSub["MQTT Telemetry Subscriber\n(aiomqtt Asynchronous Loop)"]
        Postgres[("PostgreSQL 16 Engine\n(postgres:16-alpine)\nPort 5432 (Internal)")]
        RedisNode[("Redis 7 In-Memory Cache\n(redis:7-alpine)\nPort 6379 (Internal)")]
    end

    subgraph BrokerNetwork["Broker Ingress: silentra_mqtt_net"]
        Mosquitto["Eclipse Mosquitto 2.0 Broker\nPort 1883 (Local/Internal)\nPort 8883 (MQTTS External)\nPort 9001 (WS/WSS)"]
    end

    subgraph Storage["Persistent Host Storage (Docker Volumes)"]
        VolPG["silentra_pgdata\n(/var/lib/postgresql/data)"]
        VolMosqData["silentra_mosquitto_data\n(/mosquitto/data)"]
        VolMosqLog["silentra_mosquitto_log\n(/mosquitto/log)"]
        VolRedis["silentra_redis_data\n(/data)"]
    end

    ClientBrowser -->|HTTP/HTTPS :80/:443| Nginx
    ClientBrowser -->|WSS /ws/v1/live| Nginx
    ESP32Devs -->|MQTTS :8883 (TLS + Auth/ACL)| Mosquitto

    Nginx -->|Proxy /api/v1/ -> :8000| Backend
    Nginx -->|Proxy /ws/ -> :8000 (Upgrade)| Backend
    Nginx -->|Static Assets /| Nginx

    Backend <-->|SQLAlchemy asyncpg| Postgres
    Backend <-->|redis.asyncio| RedisNode
    Backend -->|Enqueue Outbox| Postgres

    OutboxWorker <-->|SELECT FOR UPDATE SKIP LOCKED| Postgres
    OutboxWorker -->|In-Process Broadcast / Shared Bus| Backend

    MqttSub <-->|aiomqtt Subscribe /silentra/telemetry/#| Mosquitto
    MqttSub -->|Validate, Ingest, Commit| Postgres

    Postgres --- VolPG
    Mosquitto --- VolMosqData
    Mosquitto --- VolMosqLog
    RedisNode --- VolRedis
```

---

## 3. Network Architecture & Boundary Isolation

Production security mandates network segmentation to prevent lateral attack progression:

| Network Name | Scope | Attached Services | Published Ports to Host | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| `silentra_frontend_net` | Ingress / Edge | `frontend`, External Clients | `80:8080`, `443:8443` | Edge reverse proxy for browser traffic. |
| `silentra_backend_net` | Core Internal | `frontend`, `backend`, `db`, `redis` | **None** (No host bindings in production) | Complete isolation of relational database, cache, and internal REST API. |
| `silentra_mqtt_net` | IoT Ingress & Bus | `mqtt`, `backend`, ESP32 Nodes | `8883:8883` (MQTTS TLS), `1883` (Internal bridge only) | Direct encrypted device telemetry ingestion with isolated credentials. |

### Ingress & Port Exposure Rules
1. **Database Isolation**: PostgreSQL port `5432` is strictly unmapped on host interfaces in production (`docker-compose.prod.yml`). Only containers on `silentra_backend_net` can resolve `db:5432`.
2. **Backend API Isolation**: Port `8000` is strictly unmapped on host interfaces. All API traffic routes through `frontend` (NGINX reverse proxy), providing TLS termination, request filtering, and DDoS buffer.
3. **Broker Exposure**: Mosquitto port `1883` is internal-only. External hardware devices connect exclusively via TLS port `8883` authenticated with username/password hash and Mosquitto ACL authorization rules.

---

## 4. Storage & Persistence Strategy

All stateful data is preserved in managed Docker named volumes with explicit backup Mounts:

```
/var/lib/docker/volumes/
├── silentra_pgdata/_data/             # PostgreSQL tablespaces, WAL, indexes
├── silentra_mosquitto_data/_data/      # Mosquitto persistent session store (mosquitto.db)
├── silentra_mosquitto_log/_data/       # Mosquitto access and authentication logs
└── silentra_redis_data/_data/          # Redis RDB / AOF snapshots
```

- **Database Storage**: Uses PostgreSQL write-ahead logging (WAL) with durability settings (`synchronous_commit = on`).
- **Idempotency Durability**: Ingestion idempotency records (`mqtt_message_deduplication`) and outbox dispatch rows (`outbox_events`) are stored in `silentra_pgdata`, surviving container re-creations and daemon restarts.
- **Log Isolation**: Mosquitto container logs and operational audit records persist across container rebuilds for security forensics.

---

## 5. Secret Management & Configuration Injection

### Hierarchy & Precedence
1. **Runtime Host Environment Variables**: Injected via container orchestration (`.env.production`).
2. **Container Secret Mounts**: Sensitive credentials (`POSTGRES_PASSWORD`, `SECRET_KEY`, `MQTT_PASSWORD`) mounted into `/run/secrets/` in Swarm/Kubernetes environments or loaded via `.env.production`.
3. **Pydantic Validation**: `backend/app/core/config.py` enforces cryptographic strength at boot.

### Production Security Guards
- Boot aborts with a fatal `ValueError` if `ENVIRONMENT=production` and `SECRET_KEY` is default, shorter than 32 characters, or prefixed with `silentra_dev`.
- Database credentials in logs are automatically redacted using `safe_database_url` regex replacement (`re.sub(r":([^:@/]+)@", ":***@", url)`).

---

## 6. Process Model & Concurrency Semantics

In a single-container deployment, FastAPI runs with background tasks managed by the asyncio event loop (`MqttSubscriber` and `OutboxDispatcher`). In scaled multi-instance deployments ($N \ge 2$), the process model decomposes as follows:

```mermaid
sequenceDiagram
    autonumber
    participant D1 as Outbox Dispatcher (Instance 1)
    participant D2 as Outbox Dispatcher (Instance 2)
    participant DB as PostgreSQL (outbox_events)
    participant RT as Event Broadcaster (SSE / WS)

    Note over D1,D2: Multi-Instance Concurrent Claiming
    D1->>DB: SELECT * FROM outbox_events WHERE status IN ('PENDING', 'FAILED') LIMIT 50 FOR UPDATE SKIP LOCKED
    DB-->>D1: Return Rows 1..25 (Locked)
    D2->>DB: SELECT * FROM outbox_events WHERE status IN ('PENDING', 'FAILED') LIMIT 50 FOR UPDATE SKIP LOCKED
    DB-->>D2: Return Rows 26..50 (Rows 1..25 skipped without blocking)

    D1->>DB: UPDATE outbox_events SET publication_status='CLAIMED', claimed_by='inst-1', claimed_at=NOW()
    D2->>DB: UPDATE outbox_events SET publication_status='CLAIMED', claimed_by='inst-2', claimed_at=NOW()

    par Independent Broadcast
        D1->>RT: Push 1..25 to Connected Clients
        D2->>RT: Push 26..50 to Connected Clients
    end

    D1->>DB: UPDATE outbox_events SET publication_status='PUBLISHED' WHERE id IN (1..25)
    D2->>DB: UPDATE outbox_events SET publication_status='PUBLISHED' WHERE id IN (26..50)
```

### Claim Timeout & Stale Recovery
If Instance 1 crashes mid-dispatch:
1. Rows remain in `CLAIMED` status.
2. After `claim_timeout_seconds` (default: 60s), any active dispatcher's `recover_stale_claims()` identifies rows with `claimed_at < NOW() - 60s`.
3. Stale events have their `retry_count` incremented, transition back to `FAILED` with jittered exponential backoff, or transition to `ABANDONED` if `max_retries` (default: 5) is exceeded.

---

## 7. Service Dependency & Startup Sequencing

```mermaid
sequenceDiagram
    autonumber
    participant Compose as Orchestrator / Docker Compose
    participant DB as PostgreSQL (db)
    participant Mosq as Mosquitto (mqtt)
    participant Redis as Redis Cache (redis)
    participant Backend as FastAPI (backend)
    participant Nginx as NGINX (frontend)

    Compose->>DB: Start Container (Healthcheck: pg_isready)
    Compose->>Mosq: Start Container (Healthcheck: nc -z 1883)
    Compose->>Redis: Start Container (Healthcheck: redis-cli ping)

    loop Health Polling
        Compose->>DB: Check pg_isready
        DB-->>Compose: Healthy
        Compose->>Mosq: Check Port 1883
        Mosq-->>Compose: Healthy
        Compose->>Redis: Check PING/PONG
        Redis-->>Compose: Healthy
    end

    Compose->>Backend: Start Container (depends_on db, mqtt, redis healthy)
    Note over Backend: 1. Run Alembic Migrations: alembic upgrade head
    Note over Backend: 2. Validate Production Secrets & Config
    Note over Backend: 3. Connect DB Engine & Initialize Repositories
    Note over Backend: 4. Launch Ingestion Pipeline & Outbox Dispatcher
    Note over Backend: 5. Bind HTTP Port 8000

    Backend->>Backend: Healthcheck: GET /api/v1/health/ready
    Backend-->>Compose: Healthy (200 OK)

    Compose->>Nginx: Start Container (depends_on backend healthy)
    Note over Nginx: 1. Bind Ports 80 & 443
    Note over Nginx: 2. Serve Static Frontend SPA
    Note over Nginx: 3. Reverse-Proxy /api/ and /ws/
```

---

## 8. Failure Domains & Blast Radius

| Failure Scenario | Immediate Blast Radius | System Safeguard / Degraded Behavior | Automatic Recovery Mechanism |
| :--- | :--- | :--- | :--- |
| **PostgreSQL Outage** | Ingestion stalled; API requests requiring DB write fail with HTTP 503. | MQTT subscriber pauses ACK; messages buffered in Mosquitto persistent queue; Outbox dispatcher pauses. | Backend retries DB connection exponentially; upon reconnection, resumes draining Mosquitto queue. |
| **Mosquitto Broker Outage** | Live sensor telemetry ingress halts; physical/synthetic nodes disconnect. | Frontend UI displays `DISCONNECTED` indicator; historic data & CAD views remain operational. | `aiomqtt` client reconnects automatically with exponential backoff ($1\text{s} \to 60\text{s}$). |
| **Redis Cache Outage** | Distributed rate limiting unavailable. | Rate limiter gracefully degrades to process-local in-memory sliding window; auth endpoints fail closed if strictly enforced. | Automatic reconnection when Redis container recovers. |
| **Backend Process Crash** | Active WebSocket / SSE connections dropped. | NGINX returns HTTP 502/504; browser frontend initiates automatic reconnect with jitter ($1\text{s} \to 16\text{s}$). | Docker restart policy (`restart: unless-stopped`) brings backend container back up immediately. |
| **Frontend NGINX Crash** | User UI unreachable. | Ingestion pipeline, broker, and database continue unaffected; zero data loss for sensors. | Docker restarts NGINX container; clients reconnect and resume state sync via `last_event_id`. |
