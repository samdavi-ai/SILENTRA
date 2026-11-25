# SILENTRA — Software Release Checklist

## 1. Release Identity & Target Metadata

- **Product Name**: SILENTRA (Smart Library Intelligence & Monitoring System)
- **Release Identifier**: `v0.1.0-release`
- **Application Version**: `0.1.0` (Aligned with `backend/app/core/config.py` and `frontend/package.json`)
- **Git Branch**: `main`
- **Starting Commit**: `4fca5979c6f353196d97de904c2ade20642ebaba`
- **Target Audience**: Library Systems Engineers, Facility Operators, Infrastructure Administrators.
- **Milestone Scope**: Complete software readiness, operational procedures, disaster recovery, and hardware handoff.

---

## 2. Pre-Release Verification Sign-Off

| Check Category | Verification Item | Target Standard | Status | Sign-Off |
| :--- | :--- | :--- | :--- | :--- |
| **Codebase Integrity** | Git Working Tree | Clean working tree (0 uncommitted files) | `PASSED` | Verified |
| **Codebase Integrity** | Semantic Commit History | Follows conventional commits (`feat`, `fix`, `test`, `security`, `infra`, `release`) | `PASSED` | Verified |
| **Database Migrations** | Alembic Revision Head | Head revision `e5d3c8a91b24` matches models | `PASSED` | Verified |
| **Database Migrations** | Migration Reversibility | Full downgrade to base and re-upgrade verified | `PASSED` | Verified |
| **Automated Tests** | Backend Test Regression | 184 / 184 tests pass (100%) | `PASSED` | Verified |
| **Automated Tests** | Frontend Test Regression | 138 / 138 tests pass (100%) | `PASSED` | Verified |
| **Automated Tests** | E2E Integration Journeys | Scenarios A through G verified | `PASSED` | Verified |
| **Build Verification** | Frontend Production Build | `tsc -b && vite build` clean (0 errors) | `PASSED` | Verified |
| **Security & Secrets** | Production Secret Enforcement | Boot fails if `SECRET_KEY` < 32 chars or default | `PASSED` | Verified |
| **Security & Secrets** | Credential Redaction | `safe_database_url` and outbox sanitizers active | `PASSED` | Verified |
| **Security & Secrets** | Hardcoded Secret Scan | Zero private keys, tokens, or passwords in Git | `PASSED` | Verified |
| **Containerization** | Unprivileged Backend User | `UID 10001 (silentra)` non-root execution | `PASSED` | Verified |
| **Containerization** | Unprivileged Frontend NGINX | `UID 101 (nginx)` on port 8080 | `PASSED` | Verified |
| **Containerization** | Network Isolation | `silentra_backend_net` marked `internal: true` | `PASSED` | Verified |
| **Deployment Docs** | Production Deployment Guide | `docs/deployment/production-deployment-guide.md` | `PASSED` | Verified |
| **Deployment Docs** | Rollback & Recovery Playbook | `docs/deployment/rollback-and-recovery.md` | `PASSED` | Verified |
| **Deployment Docs** | Backup & Restore Procedures | `docs/deployment/backup-and-restore.md` | `PASSED` | Verified |
| **Deployment Docs** | Operations & Monitoring Runbook| `docs/deployment/operations-runbook.md` | `PASSED` | Verified |
| **Hardware Handoff** | Hardware Integration Guide | `docs/hardware/phase5-7-hardware-integration-readiness.md` | `PASSED` | Verified |
| **Hardware Invariant** | Prototype Device Boundary | `ESP32-DEV-PROTOTYPE-01` strictly `OFFLINE` | `PASSED` | Verified |

---

## 3. Post-Release Operational Verification Gate

Upon deploying the release bundle into a production environment with Docker Engine 24+:

1. **Execute Initial Smoke Test**:
   ```bash
   curl -f http://<host>/healthz
   # Expected: HTTP 200 OK
   ```
2. **Execute Backend Readiness Assertion**:
   ```bash
   curl -f http://<host>/api/v1/health/ready
   # Expected: {"status":"ready","database":"connected","broker":"connected",...}
   ```
3. **Verify Unprivileged Process Execution**:
   ```bash
   docker compose -f docker-compose.prod.yml exec backend id
   # Expected: uid=10001(silentra) gid=10001(silentra)
   ```
4. **Inspect Initial Outbox Lag**:
   Verify `outbox_events` has 0 stale claimed rows and is actively dispatching.
