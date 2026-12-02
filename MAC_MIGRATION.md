# MacBook Pro M5 (Apple Silicon ARM64) Migration Guide

## 1. Project Description
SILENTRA — Smart Library Intelligence & Monitoring System (React/Three.js 3D digital twin, FastAPI, PostgreSQL/Alembic, Mosquitto MQTT, ESP32 PlatformIO firmware).

## 2. Supported Operating Systems
macOS (Apple Silicon ARM64) via native Python/Node + Docker Desktop; Linux x86_64/ARM64.

## 3. Python Version
Python 3.12+

## 4. Node.js Version
Node.js 20+ LTS (npm)

## 5. Dependencies
Backend: `fastapi`, `uvicorn`, `sqlalchemy[asyncio]`, `asyncpg`, `aiosqlite`, `alembic`, `aiomqtt`, `redis`, `pytest`. Frontend: `react@^18.3.1`, `three@^0.165.0`, `@react-three/fiber`, `@react-three/drei`, `zustand`. Firmware: PlatformIO `espressif32@6.7.0`.

## 6. Installation Commands
```bash
cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt
cd ../frontend && npm install
```

## 7. Environment Configuration
Copy `.env.example` to `.env` and populate `DATABASE_URL`, `MQTT_BROKER_*`, `JWT_SECRET`, and Redis settings.

## 8. Database Setup
PostgreSQL 16 (via Docker or `brew install postgresql@16`) with `alembic upgrade head`; `aiosqlite` fallback supported for local dev.

## 9. Docker Requirements
Docker Desktop for Apple Silicon (`docker compose up -d` for PostgreSQL, Mosquitto MQTT, backend, frontend).

## 10. Hardware Requirements
ESP32 DevKit V1, IR break-beam sensors, seat microswitches, I2S MEMS microphone, OLED SSD1306, piezo buzzer (see `docs/hardware/silentra_*.svg`).

## 11. Model Download Instructions
No large ML model downloads required.

## 12. Execution Commands
```bash
docker compose up -d
# Or native:
cd backend && uvicorn app.main:app --reload
cd frontend && npm run dev
```

## 13. Testing Commands
```bash
cd backend && pytest
cd frontend && npm test && npm run build
```

## 14. Known Migration Limitations
PlatformIO ESP32 USB flashing on macOS requires Silicon Labs CP210x / CH340 macOS driver and `/dev/cu.*` serial port selection; Docker images should target `linux/arm64`.
