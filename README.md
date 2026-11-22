# SILENTRA — Smart Library Intelligence & Monitoring System

SILENTRA is an enterprise-grade Smart Library Intelligence and Monitoring System that bridges physical IoT hardware sensing with a real-time 2D/3D digital twin.

---

## 1. System Capabilities

- **Real-Time Headcount Monitoring**: Bi-directional entry/exit tracking using dual IR break-beam sensor channels.
- **Seat Occupancy Intelligence**: Sub-second seat occupancy tracking with hardware microswitches and auto-debouncing.
- **Acoustic Noise Hotspots**: Decibel sound pressure level ($L_{Aeq}$ dB SPL) monitoring via I2S MEMS microphones with automated threshold alerts.
- **Dual 2D/3D Digital Twin**: Architectural 2D floor plans synchronized with an interactive Three.js 3D isometric environment.
- **Librarian Notification Suite**: Real-time push alerts, physical piezo buzzer alarms, and OLED hardware display updates.
- **Strict Data Integrity**: Rigorous architectural isolation ensuring simulated demo data never contaminates real physical hardware streams.

---

## 2. Technology Stack

- **Frontend**: React 18/19, TypeScript, Vite, Tailwind CSS, shadcn/ui, Lucide React, React Router, Zustand
- **3D Spatial Visualization**: Three.js, React Three Fiber, Drei
- **Backend**: Python 3.12+, FastAPI, SQLAlchemy 2.0 (Async), Pydantic v2
- **Database & Migrations**: PostgreSQL 16 (with SQLite async local fallback), Alembic
- **IoT & Protocols**: MQTT (Eclipse Mosquitto 2.0), ESP32 DevKit V1 (C++ / PlatformIO)
- **Real-time WebSockets**: Async WebSocket hub for push-based updates
- **Deployment**: Docker, Docker Compose

---

## 3. Product Design System

- **Primary Forest Green**: `#245B45`
- **Deep Forest**: `#173D30`
- **Warm White**: `#FAFAF7`
- **Surface Grey**: `#F1F3F0`
- **Charcoal**: `#252B28`
- **Border Grey**: `#DDE2DC`
- **Occupied**: `#D95757`
- **Available**: `#39966A`
- **Noise Warning**: `#D9A441`
- **Offline**: `#929B96`
- **Typography**: Inter
- **Navigation**: Horizontal tabs (Overview, Library View, Floor Management, Seats & Users, Noise Monitoring, Analytics, Reports, Settings). No permanent left sidebar.

---

## 4. Repository Structure

```
LIBRARY_SEATING/
├── backend/                  # FastAPI backend, async DB models, MQTT consumer
│   ├── app/
│   │   ├── api/              # REST & WebSocket endpoints
│   │   │   └── routes/       # Health & diagnostics endpoints
│   │   ├── core/             # Configuration, logging, settings
│   │   ├── db/               # SQLAlchemy async engine, session & ping probes
│   │   ├── models/           # Declarative base & future entity models
│   │   ├── mqtt/             # Mosquitto broker socket & connection probes
│   │   ├── schemas/          # Pydantic v2 validation schemas
│   │   └── services/         # State machine, acoustic analyzer, simulator
│   ├── alembic/              # Database migration configuration & versions
│   ├── tests/                # Automated pytest backend test suite
│   ├── Dockerfile            # Multi-stage production container build
│   └── requirements.txt      # Python dependencies
├── frontend/                 # React 18/19 + TypeScript + Vite + Tailwind CSS SPA
│   ├── src/
│   │   ├── components/       # Layout (Header, HorizontalNav), common badges & cards
│   │   ├── features/         # Overview, Library view, Noise Monitoring, Alerts
│   │   ├── data/             # Strict hardware vs demo data provider
│   │   ├── store/            # Zustand reactive state store
│   │   └── types/            # Strict TypeScript domain interfaces
│   ├── Dockerfile
│   ├── package.json
│   ├── tailwind.config.js
│   ├── tsconfig.json
│   └── vite.config.ts
├── firmware/                 # ESP32 C++ firmware
│   └── esp32/
│       ├── src/              # Breakbeam, microswitch, INMP441, OLED, buzzer
│       └── platformio.ini
├── docs/                     # Specifications & Architecture reports
├── deploy/                   # Mosquitto and container configs
├── docker-compose.yml        # Orchestration (DB, MQTT, Backend, Frontend)
├── .env.example              # Environment variables template
├── .gitignore
└── README.md
```

---

## 5. Architectural Documentation Index

- [System Architecture Specification](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/architecture.md)
- [Database Schema & ER Diagram](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/database-schema.md)
- [MQTT Protocol & Payload Specification](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/mqtt-specification.md)
- [REST API & WebSocket Specification](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/api-specification.md)
- [Implementation Roadmap](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/roadmap.md)
- [Phase 5.0: Backend Foundation & Infrastructure Report](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/phase5-0-backend-infrastructure-report.md)

---

## 6. Backend Quickstart (Phase 5.0)

The backend is built with FastAPI, async SQLAlchemy 2.0, and Pydantic v2 located in `backend/`.

### Local Setup & Testing:

```bash
# 1. Navigate to the backend directory
cd backend

# 2. Create and activate a virtual environment
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

# 3. Install dependencies
pip install -r requirements.txt

# 4. Run automated test suite
pytest -v tests

# 5. Start development API server
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Docker Compose Orchestration:

```bash
# Build and launch all infrastructure services (PostgreSQL 16, Mosquitto 2.0, Backend, Frontend):
docker compose up -d

# Check service logs:
docker compose logs -f backend
```

### Diagnostic Probes & API Health:

- `GET /api/v1/health`: Truthful application process status, uptime, mode, and version.
- `GET /api/v1/health/ready`: Database readiness probe (`SELECT 1`). Returns HTTP 200 on success, HTTP 503 if unreachable.
- `GET /api/v1/health/mqtt`: Mosquitto MQTT broker reachability probe. Returns HTTP 200 on success, HTTP 503 if unreachable.
- `GET /api/v1/system/health`: Backwards-compatible system health alias.

---

## 7. Frontend Quickstart

The frontend is a Vite + React + TypeScript single-page application located in `frontend/`.

```bash
# 1. Navigate to the frontend directory
cd frontend

# 2. Install dependencies
npm install

# 3. Run development server (accessible at http://localhost:5173)
npm run dev

# 4. Run test suite
npm test

# 5. Typecheck and build production bundle
npm run build
```
