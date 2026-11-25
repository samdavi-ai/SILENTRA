# SILENTRA — Operations & Monitoring Runbook

## 1. Operational Overview & Health Tiers

This runbook establishes standard operating procedures (SOPs), observability metrics, log query recipes, and troubleshooting playbooks for system operators managing the **SILENTRA (Smart Library Intelligence & Monitoring System)**.

SILENTRA operational health is categorized into four tiers:
1. **Service Health**: Container, process, and socket availability.
2. **Data & Pipeline Health**: Relational integrity, outbox queue lag, and quarantine volume.
3. **Security Health**: Authentication velocity, rate-limit rejections, and credential auditing.
4. **Real-Time Health**: Streaming client concurrency, event delivery latency, and replay gaps.

---

## 2. Health Monitoring & Observability Matrix

### 2.1 Service Health Endpoints

| Service / Subsystem | Health Probe / Inspection Command | Expected Healthy Output | Alert Threshold |
| :--- | :--- | :--- | :--- |
| **Frontend SPA (NGINX)** | `GET http://<host>/healthz` | HTTP 200 `OK` | HTTP $\ne 200$ for $> 30\text{s}$ |
| **Backend REST API** | `GET http://<host>/api/v1/health` | `{"status":"ok","app_name":"SILENTRA"}` | HTTP $\ne 200$ for $> 15\text{s}$ |
| **Backend Readiness** | `GET http://<host>/api/v1/health/ready` | `{"status":"ready","database":"connected",...}` | Any dependency degraded |
| **PostgreSQL 16** | `pg_isready -U silentra_user -d silentra_db` | `accepting connections` | Exit code $\ne 0$ for $> 10\text{s}$ |
| **Mosquitto 2.0 Broker**| `nc -z localhost 1883` / `mosquitto_sub` | Port open / Ping response | Socket closed $> 10\text{s}$ |
| **Redis 7 Cache** | `redis-cli ping` | `PONG` | No response $> 5\text{s}$ |
| **Outbox Dispatcher** | `GET http://<host>/api/v1/health/ready` | `"outbox_dispatcher":"running"` | Status `stalled` or `stopped` |
| **MQTT Ingestion Sub** | `GET http://<host>/api/v1/health/mqtt` | `{"status":"connected","subscribed":true}` | Broker disconnect $> 30\text{s}$ |

---

### 2.2 Data & Pipeline Health Queries

Execute periodically or via operational dashboard:

```sql
-- 1. Pending Outbox Events & Lag
SELECT publication_status, COUNT(*) as count,
       MIN(occurred_at) as oldest_event,
       MAX(occurred_at) as newest_event
FROM outbox_events
GROUP BY publication_status;
-- Alert: PENDING count > 500 or oldest PENDING > 60 seconds.

-- 2. Stale Claimed Events (Orphaned by dead workers)
SELECT COUNT(*) as stale_claimed_count
FROM outbox_events
WHERE publication_status = 'CLAIMED'
  AND claimed_at < NOW() - INTERVAL '60 seconds';
-- Alert: stale_claimed_count > 10.

-- 3. Poison-Pill Abandoned Events
SELECT COUNT(*) as abandoned_count
FROM outbox_events
WHERE publication_status = 'ABANDONED';
-- Alert: abandoned_count > 0 (Requires forensic inspection).

-- 4. Quarantined Telemetry Messages
SELECT reason, COUNT(*) as volume, MAX(quarantined_at) as latest_quarantine
FROM mqtt_quarantine_messages
GROUP BY reason;
-- Alert: volume spike > 50 in 5 minutes (Potential spoofing or firmware defect).

-- 5. Active Device Telemetry Recency
SELECT device_code, status, last_seen_at,
       EXTRACT(EPOCH FROM (NOW() - last_seen_at)) as seconds_since_seen
FROM devices
ORDER BY last_seen_at DESC NULLS LAST;
-- Note: Prototype ESP32-DEV-PROTOTYPE-01 must remain status='OFFLINE' and last_seen_at IS NULL.
```

---

### 2.3 Security Health & Access Observability

```sql
-- 1. Authentication Failure Velocity (Brute-Force Detection)
SELECT event_type, COUNT(*) as attempt_count,
       client_ip, MAX(created_at) as latest_attempt
FROM security_audit_logs
WHERE event_type IN ('LOGIN_FAILED', 'ACCESS_DENIED')
  AND created_at > NOW() - INTERVAL '15 minutes'
GROUP BY event_type, client_ip
HAVING COUNT(*) > 5;

-- 2. Revoked Device Telemetry Attempts
SELECT device_id, COUNT(*) as blocked_attempts, MAX(timestamp) as last_attempt
FROM mqtt_quarantine_messages
WHERE reason LIKE '%REVOKED%' OR reason LIKE '%UNAUTHORIZED%'
GROUP BY device_id;
```

---

### 2.4 Real-Time Streaming Health Metrics

Inspect via `GET /api/v1/health/realtime`:
- `active_subscribers`: Count of connected WebSocket and SSE client queues.
- `queue_high_watermark`: Maximum queue occupancy (Alert if $> 28$ out of $32$).
- `dropped_events_total`: Total overflow events dropped due to slow consumer backpressure.
- `resync_required_signals`: Count of cursor gap resyncs emitted to frontend clients.

---

## 3. Incident Response Playbooks

### Playbook A: PostgreSQL Outage or Connection Pool Exhaustion
1. **Symptoms**: `/api/v1/health/ready` returns HTTP 503; outbox dispatcher reports `DBConnectionError`.
2. **Immediate Impact**: Ingestion pauses ACK; incoming sensor messages buffer in Mosquitto persistent queue; API mutations halt.
3. **Recovery Steps**:
   ```bash
   # Check PostgreSQL container logs
   docker compose -f docker-compose.prod.yml logs --tail=100 db

   # Inspect active database locks
   docker compose -f docker-compose.prod.yml exec db psql -U silentra_user -d silentra_db \
     -c "SELECT pid, age(clock_timestamp(), query_start), usename, query FROM pg_stat_activity WHERE state != 'idle';"

   # If hung, restart database container
   docker compose -f docker-compose.prod.yml restart db
   ```
4. **Post-Recovery Verification**: Verify `OutboxDispatcher` resumes claiming and drains queue back to 0.

---

### Playbook B: MQTT Telemetry Broker Disconnect
1. **Symptoms**: `/api/v1/health/mqtt` reports `"status":"disconnected"`; telemetry ingestion flatlines.
2. **Recovery Steps**:
   ```bash
   # Check Mosquitto broker container
   docker compose -f docker-compose.prod.yml ps mqtt
   docker compose -f docker-compose.prod.yml logs --tail=50 mqtt

   # Test TCP connection to broker
   nc -zv localhost 1883
   ```
3. **Behavior**: `MqttSubscriber` automatically attempts reconnection every $1\text{s} \to 60\text{s}$ with exponential backoff. Upon broker recovery, subscriber re-establishes subscriptions without requiring application restart.

---

### Playbook C: Redis Rate-Limiter Outage
1. **Symptoms**: Redis service down or network unreachable.
2. **Behavior**:
   - Non-sensitive endpoints: `DistributedRateLimiter` logs a warning and falls back to in-memory process-local sliding window automatically.
   - Sensitive auth endpoints (if `REDIS_FAIL_CLOSED_AUTH=true`): Requests halt with HTTP 429 / 503 to prevent distributed credential stuffing.
3. **Recovery**:
   ```bash
   docker compose -f docker-compose.prod.yml restart redis
   ```
   Limiter automatically detects Redis restoration on next cycle.

---

### Playbook D: Quarantine Spike (Firmware or Spoofing Alert)
1. **Symptoms**: Rapid increase in `mqtt_quarantine_messages` table rows.
2. **Inspection**:
   ```sql
   SELECT device_id, reason, payload, quarantined_at
   FROM mqtt_quarantine_messages
   ORDER BY quarantined_at DESC LIMIT 20;
   ```
3. **Action**:
   - If reason is `DEVICE_NOT_FOUND` or `DEVICE_REVOKED`: Suspected rogue device or unauthorized hardware clone. Update firewall / Mosquitto ACL to block device IP/token.
   - If reason is `SCHEMA_VALIDATION_FAILED`: Suspected firmware regression on provisioned hardware. Inspect payload against JSON Schema contracts.

---

## 4. Routine Maintenance Schedule

| Cadence | Operational Task | Command / Script | Owner |
| :--- | :--- | :--- | :--- |
| **Hourly** | Check outbox lag & quarantine volume | Monitoring query / automated alert | DevOps |
| **Daily** | Execute compressed PostgreSQL backup | `/opt/silentra/scripts/backup_database.sh` | Cron / Automated |
| **Weekly** | Purge deduplication records older than 7 days | `DELETE FROM mqtt_message_deduplication WHERE created_at < NOW() - INTERVAL '7 days';` | DB Maintenance Job |
| **Monthly** | Verified restore dry-run into staging database | `docs/deployment/backup-and-restore.md` §5 | Infrastructure Lead |
| **Quarterly**| Review user roles, rotate operator credentials | `/api/v1/admin/users`, password rehash audit | Security Officer |
