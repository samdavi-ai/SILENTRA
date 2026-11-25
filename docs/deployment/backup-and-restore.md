# SILENTRA — Backup & Restore Operational Procedures

## 1. Backup Strategy & Objectives

| Objective | Target | Implementation Mechanism |
| :--- | :--- | :--- |
| **Recovery Point Objective (RPO)** | $\le 15$ minutes | Continuous PostgreSQL WAL archiving + frequent logical dumps. |
| **Recovery Time Objective (RTO)** | $\le 30$ minutes | Automated scripted restore with pre-tested containerized validation. |
| **Retention Policy** | 30 Days (Daily), 1 Year (Monthly) | Gzip-compressed, encrypted backups stored on off-site S3/GCS bucket. |

---

## 2. Automated PostgreSQL Logical Backup (`pg_dump`)

### Manual Backup Execution
Run a compressed, consistent snapshot of the production database:

```bash
#!/bin/bash
set -euo pipefail

BACKUP_DIR="/opt/silentra/backups"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/silentra_db_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"

echo "[INFO] Starting database backup: ${BACKUP_FILE}"

docker compose -f /opt/silentra/docker-compose.prod.yml exec -T db \
  pg_dump -U silentra_admin -d silentra_prod -Fc --no-owner --no-privileges \
  > "${BACKUP_FILE}"

# Verify backup file size is non-zero
if [ ! -s "${BACKUP_FILE}" ]; then
  echo "[ERROR] Backup failed: file is empty!"
  exit 1
fi

echo "[INFO] Backup completed successfully. Size: $(du -h "${BACKUP_FILE}" | cut -f1)"
```

### Automated Cron Job Configuration
Add to host `/etc/cron.d/silentra_backup`:
```cron
# Run daily at 02:00 UTC
0 2 * * * root /opt/silentra/scripts/backup_database.sh >> /var/log/silentra_backup.log 2>&1
```

---

## 3. Persistent Docker Volume Backups

To back up stateful volumes (`pgdata`, `mosquitto_data`, `redis_data`):

```bash
# Archive PostgreSQL data directory directly from volume
docker run --rm \
  -v silentra_prod_pgdata:/volume:ro \
  -v /opt/silentra/backups:/backup \
  alpine:latest tar -czf /backup/pgdata_volume_$(date +%Y%m%d).tar.gz -C /volume .

# Archive Mosquitto session & client store
docker run --rm \
  -v silentra_prod_mosquitto_data:/volume:ro \
  -v /opt/silentra/backups:/backup \
  alpine:latest tar -czf /backup/mosquitto_data_volume_$(date +%Y%m%d).tar.gz -C /volume .
```

---

## 4. Complete Database Restoration Procedure

To restore a backup into a new or recovered production container:

### Step 4.1: Stop Applications Writing to the Database
```bash
docker compose -f docker-compose.prod.yml stop backend frontend
```

### Step 4.2: Terminate Active Connections & Drop Existing Schema
```bash
docker compose -f docker-compose.prod.yml exec -T db psql -U silentra_admin -d postgres <<EOF
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'silentra_prod';
DROP DATABASE IF EXISTS silentra_prod;
CREATE DATABASE silentra_prod OWNER silentra_admin;
EOF
```

### Step 4.3: Restore from Dump File
```bash
RESTORE_FILE="/opt/silentra/backups/silentra_db_20261125_020000.dump"

docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U silentra_admin -d silentra_prod --clean --if-exists --no-owner \
  < "${RESTORE_FILE}"
```

### Step 4.4: Verify Schema & Migration State
```bash
# Check Alembic migration head matches codebase
docker compose -f docker-compose.prod.yml run --rm backend alembic current

# Verify critical table row counts
docker compose -f docker-compose.prod.yml exec -T db psql -U silentra_admin -d silentra_prod <<EOF
SELECT 'seats' as table_name, count(*) FROM seats
UNION ALL
SELECT 'device_registry', count(*) FROM device_registry
UNION ALL
SELECT 'outbox_events', count(*) FROM outbox_events;
EOF
```

### Step 4.5: Restart Application Services
```bash
docker compose -f docker-compose.prod.yml up -d backend frontend
curl -f http://localhost/api/v1/health/ready
```

---

## 5. Restoration Verification Testing (Dry Run Schedule)

Every 30 days, operational staff must perform a verified restore into an isolated staging container:

1. Restore latest backup into a temporary container: `silentra_test_db`.
2. Execute automated test suite against the restored database:
   ```bash
   DATABASE_URL=postgresql+asyncpg://silentra_admin:password@localhost:5433/silentra_prod \
   pytest backend/tests/test_phase5_3_3_1_real_infra_verification.py
   ```
3. Tear down temporary test container.
4. Record sign-off in operational audit register.
