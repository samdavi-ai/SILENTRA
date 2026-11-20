/**
 * SILENTRA — Structured Data Provider with Strict Hardware vs Demo Separation
 * 
 * STRICT ARCHITECTURAL PRINCIPLE:
 * Real hardware data from the physical ESP32 prototype is strictly partitioned
 * from simulated demonstration data.
 * - When no verified physical hardware connection is present, the system operates in DEMO mode.
 * - Hardware sensors are shown as configured/standby, not falsely reported as online.
 * - No simulated values are presented as real hardware readings.
 * - No fabricated Wi-Fi RSSI, free heap, uptime, or GPIO health are displayed.
 * - Acoustic noise measurements are explicitly marked as DEMO / ESTIMATED until calibrated.
 */

import { Floor, Zone, Seat, HardwareDevice, RecentActivity, KpiMetrics } from '../types';
import { FLOOR_1_CAD_DATA } from './floorLayoutL1';

// ==============================================================================
// 1. REGISTERED PHYSICAL HARDWARE DEVICES (UNCONNECTED / STANDBY STATE)
// ==============================================================================

export const PHYSICAL_DEVICES: HardwareDevice[] = [
  {
    id: "dev-esp32-01",
    deviceCode: "ESP32-DEV-PROTOTYPE-01",
    macAddress: "C8:C9:A3:FB:2E:10",
    ipAddress: "Not Assigned (Awaiting Connection)",
    firmwareVersion: "Configured: v1.0.0-rc1",
    floorId: "floor-1",
    status: "OFFLINE",
    connectionStatus: "NOT_CONNECTED",
    wifiRssiDbm: null, // Strictly null: no fabricated telemetry
    freeHeapBytes: null, // Strictly null: no fabricated heap
    uptimeSeconds: null, // Strictly null: no fabricated uptime
    lastSeenAt: "Awaiting physical handshake",
    assignedSensors: [
      {
        sensorType: "KW11-3Z Microswitch",
        pinOrChannel: "GPIO 14",
        targetDescription: "Seat FL01-ZNA-S001 (Physical Chair #1)",
        status: "STANDBY",
      },
      {
        sensorType: "KW11-3Z Microswitch",
        pinOrChannel: "GPIO 27",
        targetDescription: "Seat FL01-ZNA-S002 (Physical Chair #2)",
        status: "STANDBY",
      },
      {
        sensorType: "IR Break-beam Pair",
        pinOrChannel: "GPIO 25 & 26",
        targetDescription: "Gate FL01-GATE-01 (Directional Transit)",
        status: "STANDBY",
      },
      {
        sensorType: "INMP441 I2S Microphone",
        pinOrChannel: "GPIO 18, 19, 21",
        targetDescription: "Zone ZN-01A Acoustic Noise Monitor (Uncalibrated)",
        status: "STANDBY",
      },
      {
        sensorType: "SSD1306 OLED (I2C)",
        pinOrChannel: "GPIO 22 & 23",
        targetDescription: "Local Display Module (Status Telemetry)",
        status: "STANDBY",
      },
      {
        sensorType: "Piezo Buzzer (PWM)",
        pinOrChannel: "GPIO 4",
        targetDescription: "Audible Noise Alarm Actuator",
        status: "STANDBY",
      },
    ],
  },
];

// ==============================================================================
// 2. FLOORS
// ==============================================================================

export const INITIAL_FLOORS: Floor[] = [
  {
    id: "floor-1",
    floorNumber: 1,
    name: "Ground Floor — Main Stacks & Study Carrels",
    widthMeters: 36.0,
    lengthMeters: 24.0,
    maxCapacity: 60,
    currentHeadcount: 24,
    totalSeats: 24,
    occupiedSeats: 12,
    availableSeats: 10,
    isActive: true,
  },
  {
    id: "floor-2",
    floorNumber: 2,
    name: "Level 2 — Silent Research & Quiet Pods",
    widthMeters: 36.0,
    lengthMeters: 24.0,
    maxCapacity: 40,
    currentHeadcount: 18,
    totalSeats: 16,
    occupiedSeats: 11,
    availableSeats: 5,
    isActive: true,
  },
  {
    id: "floor-3",
    floorNumber: 3,
    name: "Level 3 — Periodicals & Collaborative Hub",
    widthMeters: 30.0,
    lengthMeters: 20.0,
    maxCapacity: 30,
    currentHeadcount: 6,
    totalSeats: 8,
    occupiedSeats: 4,
    availableSeats: 4,
    isActive: true,
  },
];

// ==============================================================================
// 3. ZONES (ALL NOISE VALUES EXPLICITLY LABELED AS ESTIMATED / DEMO)
// ==============================================================================

export const INITIAL_ZONES: Zone[] = [
  {
    id: "zone-1a",
    floorId: "floor-1",
    zoneCode: "ZN-01A",
    name: "Quiet Study Carrels (Hardware Target)",
    zoneType: "QUIET",
    noiseThresholdDb: 55.0,
    currentDecibels: 52.4,
    isNoiseEstimated: true, // Labeled estimated: hardware uncalibrated / demo baseline
    capacity: 12,
    occupiedCount: 6,
    isViolatingNoise: false,
  },
  {
    id: "zone-1b",
    floorId: "floor-1",
    zoneCode: "ZN-01B",
    name: "Central Stacks & Reference Desks",
    zoneType: "GENERAL",
    noiseThresholdDb: 62.0,
    currentDecibels: 56.1,
    isNoiseEstimated: true,
    capacity: 12,
    occupiedCount: 7,
    isViolatingNoise: false,
  },
  {
    id: "zone-2a",
    floorId: "floor-2",
    zoneCode: "ZN-02A",
    name: "Silent Individual Research Pods",
    zoneType: "SILENT",
    noiseThresholdDb: 48.0,
    currentDecibels: 42.1,
    isNoiseEstimated: true,
    capacity: 16,
    occupiedCount: 11,
    isViolatingNoise: false,
  },
  {
    id: "zone-3a",
    floorId: "floor-3",
    zoneCode: "ZN-03A",
    name: "Collaborative Study Pods",
    zoneType: "COLLABORATIVE",
    noiseThresholdDb: 68.0,
    currentDecibels: 61.2,
    isNoiseEstimated: true,
    capacity: 8,
    occupiedCount: 4,
    isViolatingNoise: false,
  },
];

// ==============================================================================
// 4. SEATS (STRICT PARTITION: REAL HARDWARE VS DEMO SIMULATED)
// ==============================================================================

export const INITIAL_SEATS: Seat[] = [
  // --- FLOOR 1 SEATS (SINGLE SOURCE OF TRUTH: 24 SEATS FROM FLOOR_1_CAD_DATA) ---
  // S001 & S002: Real physical hardware prototype seats (ESP32 / KW11-3Z)
  // S003 - S024: Demo seats with exact metric CAD positions
  ...FLOOR_1_CAD_DATA.seats,

  // --- FLOOR 2 SEATS (ALL DEMO SIMULATED) ---
  ...Array.from({ length: 16 }).map((_, i) => {
    const isOccupied = i % 3 !== 0;
    const col = i % 4;
    const row = Math.floor(i / 4);
    return {
      id: `seat-fl02-zna-s${(i + 1).toString().padStart(3, '0')}`,
      floorId: "floor-2",
      zoneId: "zone-2a",
      zoneName: "Silent Individual Research Pods",
      seatCode: `FL02-ZNA-S${(i + 1).toString().padStart(3, '0')}`,
      coordX: 6.0 + col * 4.0,
      coordY: 6.0 + row * 4.0,
      rotationDeg: 0,
      seatType: "CARREL" as const,
      hasPowerOutlet: true,
      status: (isOccupied ? "OCCUPIED" : "AVAILABLE") as Seat["status"],
      connectivity: "CONNECTED" as const,
      isMonitoredByHardware: false,
      isSimulated: true,
      dataOrigin: "DEMO" as const,
      lastStatusChange: "Simulated baseline",
    };
  }),

  // --- FLOOR 3 SEATS (ALL DEMO SIMULATED) ---
  ...Array.from({ length: 8 }).map((_, i) => {
    const isOccupied = i % 2 === 0;
    const col = i % 4;
    const row = Math.floor(i / 4);
    return {
      id: `seat-fl03-zna-s${(i + 1).toString().padStart(3, '0')}`,
      floorId: "floor-3",
      zoneId: "zone-3a",
      zoneName: "Collaborative Study Pods",
      seatCode: `FL03-ZNA-S${(i + 1).toString().padStart(3, '0')}`,
      coordX: 6.0 + col * 4.5,
      coordY: 7.0 + row * 5.0,
      rotationDeg: 0,
      seatType: "DESK_CHAIR" as const,
      hasPowerOutlet: true,
      status: (isOccupied ? "OCCUPIED" : "AVAILABLE") as Seat["status"],
      connectivity: "CONNECTED" as const,
    isMonitoredByHardware: false,
      isSimulated: true,
      dataOrigin: "DEMO" as const,
      lastStatusChange: "Simulated baseline",
    };
  }),
];

// ==============================================================================
// 5. RECENT ACTIVITIES FEED (STRICT TRANSPARENCY: NO FABRICATED HARDWARE EVENTS)
// ==============================================================================

export const INITIAL_ACTIVITIES: RecentActivity[] = [
  {
    id: "act-01",
    timestamp: "Just now",
    type: "HEARTBEAT",
    entityId: "SYS-INIT",
    description: "System running in DEMO mode. Physical MQTT broker listener in standby.",
    dataOrigin: "DEMO",
  },
  {
    id: "act-02",
    timestamp: "2m ago",
    type: "HEARTBEAT",
    entityId: "ESP32-DEV-PROTOTYPE-01",
    description: "Physical prototype target registered (MAC: C8:C9:A3:FB:2E:10). Awaiting hardware connection.",
    dataOrigin: "HARDWARE",
  },
  {
    id: "act-03",
    timestamp: "5m ago",
    type: "ENTRY",
    entityId: "FL01-GATE-01",
    description: "Turnstile transit sequence recorded [DEMO simulation]",
    dataOrigin: "DEMO",
  },
  {
    id: "act-04",
    timestamp: "8m ago",
    type: "SEAT_OCCUPIED",
    entityId: "FL01-ZNB-S015",
    description: "Patron arrival at desk S015 [DEMO simulation]",
    dataOrigin: "DEMO",
  },
  {
    id: "act-05",
    timestamp: "14m ago",
    type: "NOISE_WARNING",
    entityId: "ZN-03A",
    description: "Acoustic level estimated at 61.2 dB [DEMO / UNCALIBRATED]",
    dataOrigin: "DEMO",
  },
  {
    id: "act-06",
    timestamp: "21m ago",
    type: "EXIT",
    entityId: "FL01-GATE-01",
    description: "Turnstile exit recorded [DEMO simulation]",
    dataOrigin: "DEMO",
  },
];

// ==============================================================================
// 6. GLOBAL KPI METRICS SUMMARY
// ==============================================================================

export const INITIAL_KPIS: KpiMetrics = {
  peopleInside: 48,
  maxBuildingCapacity: 130,
  totalSeats: 48,
  hardwareMonitoredSeats: 2,
  demoSimulatedSeats: 46,
  occupiedSeats: 28,
  availableSeats: 18, // 18 verified available demo seats; missing sensor data is never counted as available
  unknownSeats: 2, // 2 hardware seats awaiting connection
  offlineSeats: 2,
  currentNoiseLevelDb: 52.4, // Baseline estimate; labeled estimated
  isNoiseEstimated: true,
  noiseThresholdLimitDb: 55.0,
  noiseStatus: "NORMAL",
};
