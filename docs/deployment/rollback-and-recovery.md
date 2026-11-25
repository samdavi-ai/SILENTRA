# SILENTRA — Rollback & Disaster Recovery Playbook

## 1. Overview & Incident Classification

When an operational incident occurs post-deployment, system engineers must follow deterministic recovery procedures.

### Incident Severity Levels
- **SEV-1 (Critical)**: Ingestion pipeline failure, database corruption, or security compromise halting desk monitoring. Target recovery: $< 15$ minutes.
- **SEV-2 (Major)**: Real-time event dissemination degraded (WebSockets failing, SSE failing), frontend unable to receive live updates while database ingestion continues. Target recovery: $< 30$ minutes.
- **SEV-3 (Minor)**: Isolated frontend visual anomaly, CAD rendering defect, or non-critical report export error. Target recovery: Next maintenance window or planned hotfix.

---

## 2. Pre-Rollback Assessment & Freeze

Before executing a rollback:
1. **Freeze Telemetry Ingress**:
   If database corruption is occurring due to malformed payload processing:
   ```bash
   docker compose -f docker-compose.prod.yml stop backend
   ```
   *Mosquitto broker will continue to queue incoming QoS 1 messages in memory and durable storage.*
2. **Inspect Current Heads & Status**:
   ```bash
   # Check active database revision
   docker compose -f docker-compose.prod.yml run --rm backend alembic current
   # Check Git revision and docker image tags
   git log -1 --oneline
   ```
3. **Capture Pre-Rollback Forensic State**:
   ```bash
   docker compose -f docker-compose.prod.yml logs --tail=500 > rollback_forensics_$(date +%Y%m%d_%H%M%S).log
   ```

---

## 3. Application Image Rollback

If the defect is localized to application code (FastAPI backend or React frontend) without database schema changes:

1. **Re-tag or checkout the last known good release**:
   ```bash
   git checkout <LAST_KNOWN_GOOD_TAG_OR_COMMIT>
   ```
2. **Rebuild and restart containers**:
   ```bash
   docker compose -f docker-compose.prod.yml build backend frontend
   docker compose -f docker-compose.prod.yml up -d --no-deps backend frontend
   ```
3. **Verify service recovery**:
   ```bash
   curl -f http://localhost/api/v1/health/ready
   ```

---

## 4. Database Schema Migration Rollback

When a newly applied Alembic migration must be reverted:

> [!CAUTION]
> **Data Loss Risk**: Downgrades that drop columns or tables will permanently delete data stored since the upgrade. Always perform an on-demand snapshot before rolling back migrations.

### Step 4.1: Take Immediate Safety Backup
```bash
docker compose -f docker-compose.prod.yml exec db \
  pg_dump -U silentra_admin -d silentra_prod -Fc -f /var/lib/postgresql/data/pre_rollback_backup.dump
```

### Step 4.2: Downgrade Migration
```bash
# Downgrade by one revision
docker compose -f docker-compose.prod.yml run --rm backend alembic downgrade -1

# Or downgrade to specific target revision ID
docker compose -f docker-compose.prod.yml run --rm backend alembic downgrade <TARGET_REVISION_ID>
```

### Step 4.3: Validate Database State
```bash
docker compose -f docker-compose.prod.yml run --rm backend alembic current
```

---

## 5. In-Flight State Reconciliation

After rolling back backend or database revisions:

1. **Outbox Events Reconciliation**:
   Stale or orphaned events stuck in `CLAIMED` status will automatically be reclaimed by the Outbox Dispatcher upon startup via `recover_stale_claims()` (stale timeout default: 60s).
   To force immediate reset of claimed events:
   ```sql
   UPDATE outbox_events
   SET publication_status = 'PENDING', claimed_at = NULL, claimed_by = NULL
   WHERE publication_status = 'CLAIMED';
   ```

2. **Idempotency Deduplication Verification**:
   The table `mqtt_message_deduplication` prevents duplicate ingestion of messages buffered by Mosquitto during the downtime. No manual purge is needed.

3. **Frontend Client Reconnection**:
   Connected clients will automatically reconnect with exponential backoff and resume streaming. If events were missed during the downtime, clients perform state re-synchronization by requesting `/api/v1/seats` and `/api/v1/occupancy/current`.

---

## 6. Disaster Recovery Runbook (Catastrophic Host Failure)

In the event of total server loss:

1. **Provision Fresh Host**: Ensure Docker and Docker Compose are installed.
2. **Clone Repository & Load `.env.production`**:
   ```bash
   git clone <REPO_URL> /opt/silentra
   cd /opt/silentra
   # Restore .env.production from secure vault
   ```
3. **Restore Database from Latest S3 / Remote Backup**:
   ```bash
   docker volume create silentra_prod_pgdata
   # Restore pg_dump file as outlined in backup-and-restore.md
   ```
4. **Launch Entire Stack**:
   ```bash
   docker compose -f docker-compose.prod.yml up -d
   ```
5. **Execute Smoke Tests & Commission Sensors**.
