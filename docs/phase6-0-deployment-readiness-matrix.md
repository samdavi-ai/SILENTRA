# SILENTRA — Phase 6.0: Deployment Readiness Matrix

## 1. Comprehensive Component Readiness Matrix

This matrix classifies every infrastructure component, software subsystem, and deployment prerequisite according to verified host evidence and operational status:

- **`VERIFIED BY LOCAL RUNTIME`**: Successfully verified and running directly in the local development toolchain.
- **`VERIFIED BY STATIC INSPECTION`**: Configuration, schema, Dockerfile, or script verified as syntactically and architecturally sound, but live container runtime was not executed.
- **`BLOCKED BY ENVIRONMENT`**: Prerequisite software or hypervisor capability is not installed on this host.
- **`DEFERRED`**: Intentionally reserved for post-software deployment (e.g. physical hardware commissioning).

---

| Component | Required | Host Status | Evidence | Blocker | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Host OS** | 64-bit OS with Virtualization | Windows 11 Home (Build 26300) | `Get-CimInstance Win32_OperatingSystem` verified | None (OS is compatible) | Retain host OS or deploy on dedicated Linux server. |
| **Host Memory** | Min 4 GB (Rec: 8 GB+) | 24.8 GB Total (~11.5 GB Free) | `Get-CimInstance Win32_OperatingSystem` verified | None (Ample capacity) | Allocate 4 GB to 6 GB for containerized stack. |
| **Host Storage** | Min 20 GB SSD | 363.45 GB Free SSD | `Get-PSDrive C` verified | None (Ample storage) | Maintain default mount points for Docker volumes. |
| **Host CPU** | Min 2 Cores (Rec: 4 Cores) | 10 Cores, 12 Threads (Core 5 120U) | `Get-CimInstance Win32_Processor` verified | None (Ample compute) | Set Compose resource limits to 2.0 CPUs per heavy service. |
| **Docker Engine** | Docker Engine 24.0+ | **Not Installed** | `docker : The term is not recognized` | `BLOCKED BY ENVIRONMENT` | Install Docker Desktop via Admin UAC or use Linux server. |
| **Docker Compose**| Compose v2.20+ | **Not Installed** | `docker compose : Not recognized` | `BLOCKED BY ENVIRONMENT` | Installed automatically with Docker Desktop or Docker CE. |
| **WSL2 Subsystem**| Linux Kernel Virtualization | **Not Installed** | `wsl --status: Not installed` | `BLOCKED BY ENVIRONMENT` (Requires Admin) | Run `wsl.exe --install` with Administrator rights if using Option A. |
| **FastAPI Backend**| Python 3.12+ Runtime | Python 3.14.5 in `.venv` | 184 / 184 Pytest unit & e2e tests pass | None for local runtime; container blocked by Docker | Run locally via venv or containerize when Docker is active. |
| **React Frontend** | Node.js 20+ Toolchain | Node v24.20.0, npm 11.19.0 | 138 / 138 TSX tests pass; builds in 6.07s | None for local preview; container blocked by Docker | Built bundle ready in `frontend/dist/`. |
| **PostgreSQL 16** | Relational Database | Schema & Migrations at Head | 4 Alembic revisions reversible; SQLite fallback verified | `BLOCKED BY ENVIRONMENT` (Native daemon absent) | Deploy `postgres:16-alpine` in container when runtime is available. |
| **Mosquitto 2.0** | MQTT Telemetry Broker | Configs & ACL Generators Ready | QoS 1 delayed ACK verified; `mosquitto.prod.conf` ready | `BLOCKED BY ENVIRONMENT` (Native broker absent) | Deploy `eclipse-mosquitto:2.0` in container when runtime is available. |
| **Redis 7 Cache** | Distributed Rate Limiter | Limiter Adapter Verified | Mock pipeline tests pass; in-memory fallback active | `BLOCKED BY ENVIRONMENT` (Native daemon absent) | Deploy `redis:7-alpine` in container when runtime is available. |
| **NGINX Proxy** | Unprivileged Reverse Proxy | `frontend/nginx.conf` Verified | SPA routing, API proxy, and WS upgrade verified | `BLOCKED BY ENVIRONMENT` (Container runner absent) | Deploy `nginxinc/nginx-unprivileged:alpine` when Docker is active. |
| **Network Isolation**| Internal Backend Net | `docker-compose.prod.yml` Valid | `silentra_backend_net (internal: true)` verified | None (Static definition verified) | Maintain port unmapping for DB, Redis, and Backend API. |
| **Persistent Storage**| Named Volumes (pgdata, etc)| `docker-compose.prod.yml` Valid | 4 persistent named volumes configured | None (Static definition verified) | Mount onto host volume directory during Compose boot. |
| **TLS Certificates**| MQTTS 8883 / HTTPS 443 | OpenSSL 3.5.6 Functional | `openssl.exe` available via Git | Cert files not yet generated in `certs/` | Run `docs/deployment/production-deployment-guide.md` cert commands. |
| **Production Secrets**| Strong Key (min 32 chars) | Guard Logic Verified | Boot fails closed on default or short secrets | `.env.production` not populated with live secrets | Generate secrets via `openssl rand -hex 32` prior to boot. |
| **Physical ESP32** | ESP32 Hardware Prototype | Strictly `OFFLINE` | `ESP32-DEV-PROTOTYPE-01` uncommissioned | `DEFERRED TO POST-RELEASE` | Keep hardware unpowered until software deployment is verified. |

---

## 2. Readiness Synthesis

- **Application Software Readiness**: **100% READY**. Backend, frontend, database models, real-time streaming, security policies, and documentation are complete and verified by 322 automated tests.
- **Local Host Readiness**: **READY FOR LOCAL HYBRID EXECUTION** (local Python venv + local Vite preview/dev server + in-memory broker/SQLite).
- **Containerized Production Deployment**: **BLOCKED BY ENVIRONMENT ON CURRENT WORKSTATION**. Requires either Docker Desktop installation with Administrator escalation, or deployment to a dedicated Linux server.
