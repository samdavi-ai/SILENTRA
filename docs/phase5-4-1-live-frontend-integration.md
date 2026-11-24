# SILENTRA — Phase 5.4.1 Engineering Documentation
## Live Frontend Integration & Real-Time Digital-Twin State Synchronization

### 1. Overview & Architectural Boundaries

Phase 5.4.1 connects the React 18 / TypeScript frontend of SILENTRA to the durable real-time backend streaming architecture introduced in Phase 5.4.0 (`/api/v1/ws`, `/api/v1/events/stream`).

This integration strictly adheres to the core system principles:
1. **Single Source of Truth**: State is maintained in canonical Zustand stores (`useLibraryStore`, `useAcousticAlertStore`). Individual UI components do not maintain independent connection sockets or deserialize raw MQTT frames.
2. **Deterministic Re-rendering**: 2D CAD layouts (`ArchitecturalCanvas2D`) and 3D digital-twin views (`SeatsLayer3D`, `SeatMesh3D`) reactively re-render based on seat state updates in the store without recreating geometry meshes or altering CAD spatial coordinates.
3. **Single-Use Ticket Authentication**: No long-lived tokens are exposed in URL query parameters. The frontend requests a short-lived (60s) single-use ticket (`POST /api/v1/auth/ws-ticket`), which is burned upon connection establishment.
4. **Hardware Standby Invariance**: Physical prototype hardware is not commissioned. `ESP32-DEV-PROTOTYPE-01` remains strictly `OFFLINE` and `NOT_CONNECTED`. Synthetic telemetry is strictly tagged as `DEMO` provenance.

---

### 2. Implementation Specifications

#### 2.1. Backend Ticket Handshake
- **Route**: `POST /api/v1/auth/ws-ticket` in `backend/app/api/routes/auth.py`.
- **Dependency**: `get_current_operator` in `backend/app/api/deps_auth.py`.
- **Response**: `{ "ticket": "<32-byte-urlsafe-token>", "expires_in": 60 }`.
- **WebSocket Route**: `backend/app/api/routes/websocket.py` validates `?ticket=` using `consume_websocket_ticket(ticket)`. If invalid or expired, closes with code `4001 Unauthorized`.
- **SSE Route**: `backend/app/api/routes/sse.py` validates `?ticket=` with HTTP 401 on failure.

#### 2.2. Frontend Real-Time Ingestion Architecture
- **Connection Orchestrator (`realtimeManager.ts`)**: Singleton managing WebSocket connection lifecycle, exponential backoff with jitter, subscription filtering, and fallback to SSE if WebSockets degrade.
- **Event Processor (`eventProcessor.ts`)**:
  - Validates `schema_version === "1.0.0"`.
  - Suppresses duplicate events using a 1,000-item LRU ring buffer.
  - Verifies event ordering against existing entity timestamps (`changed_at` > `lastStatusChange`).
  - Routes events to appropriate reactive actions in `useLibraryStore` and `useAcousticAlertStore`.
- **Application Context (`RealtimeProvider.tsx`)**: Wraps application root (`App.tsx`), initiates connection on mount, provides hook `useRealtime()`.
- **UI Header Indicator (`Header.tsx`)**: Restrained forest-styled indicator pill displaying `Stream: Live [WS/SSE]`, `Connecting...`, `Reconnecting...`, `Offline`, `Degraded`, or `Auth Required`.

#### 2.3. Digital Twin Synchronization
- `SeatsLayer3D.tsx` subscribes directly to `useLibraryStore((s) => s.seats)`.
- When an occupancy change event arrives:
  1. `updateSeatOccupancy` updates the matching seat in `useLibraryStore.seats`.
  2. `SeatsLayer3D` memoization updates the seat status while preserving CAD geometry.
  3. `SeatMesh3D` renders the new color/material with smooth transitions.
  4. Recalculated KPIs update building and floor headcount cards.

#### 2.4. Synthetic Test Harness
- `testHarness.ts` allows programmatic dispatch of synthetic events (`createSyntheticSeatOccupancyEvent`, `createSyntheticDeviceHeartbeatEvent`, `createSyntheticGatePassageEvent`, `createSyntheticAcousticSampleEvent`, `createSyntheticAlertCreatedEvent`) all tagged with `DEMO` provenance.

---

### 3. Verification Summary

- **Frontend Test Suite**: 116 passing tests across 13 suites (`src/features/noise-monitoring/tests/*.test.ts`, `src/services/realtime/tests/*.test.ts`).
- **Production Build**: Clean Vite production bundle in 5.30s (`npm run build`).
- **Backend Pytest Suite**: 125 passing tests in 40.66s (`pytest backend/tests`).
