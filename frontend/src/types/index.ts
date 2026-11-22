/**
 * SILENTRA — Strict Domain & UI Type Definitions
 */

export * from './acoustic.ts';

export type OccupancyStatus = 
  | 'AVAILABLE' 
  | 'OCCUPIED' 
  | 'UNKNOWN';

export type ConnectivityStatus = 
  | 'CONNECTED' 
  | 'DISCONNECTED';

export type SeatStatus = 
  | OccupancyStatus
  | 'SENSOR_OFFLINE' 
  | 'UNCONFIGURED' 
  | 'MAINTENANCE';

export type SeatType = 
  | 'DESK_CHAIR' 
  | 'CARREL' 
  | 'STANDING' 
  | 'SOFA';

export type ZoneType = 
  | 'QUIET' 
  | 'COLLABORATIVE' 
  | 'SILENT' 
  | 'GENERAL';

export type AlertSeverity = 
  | 'INFO' 
  | 'WARNING' 
  | 'CRITICAL';

export type AlertType = 
  | 'NOISE_VIOLATION' 
  | 'SENSOR_FAULT' 
  | 'OVER_CAPACITY' 
  | 'INACTIVITY_TIMEOUT';

export type DataOrigin = 
  | 'HARDWARE' 
  | 'DEMO' 
  | 'MANUAL';

export type AppMode = 
  | 'HYBRID' 
  | 'HARDWARE_ONLY' 
  | 'SIMULATION_ONLY' 
  | 'DEMO';

export type ViewMode = 
  | '2d' 
  | '3d' 
  | 'heatmap';

export interface FloorGeometry {
  widthMeters: number;
  lengthMeters: number;
  walls: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  doors: Array<{ x: number; y: number; width: number; angle: number }>;
}

export interface Zone {
  id: string;
  floorId: string;
  zoneCode: string;
  name: string;
  zoneType: ZoneType;
  noiseThresholdDb: number;
  currentDecibels: number;
  isNoiseEstimated: boolean;
  capacity: number;
  occupiedCount: number;
  isViolatingNoise: boolean;
}

export interface Seat {
  id: string;
  floorId: string;
  zoneId: string;
  zoneName: string;
  seatCode: string;
  coordX: number; // in meters (0 to width)
  coordY: number; // in meters (0 to length)
  rotationDeg: number;
  seatType: SeatType;
  hasPowerOutlet: boolean;
  status: OccupancyStatus; // 'AVAILABLE' | 'OCCUPIED' | 'UNKNOWN'
  connectivity: ConnectivityStatus; // 'CONNECTED' | 'DISCONNECTED'
  isMonitoredByHardware: boolean;
  isSimulated: boolean;
  dataOrigin: DataOrigin;
  lastStatusChange?: string;
  allocatedStudentName?: string;
  hardwareDeviceCode?: string;
  hardwarePin?: string;
  widthMeters?: number;
  heightMeters?: number;
}

export interface Floor {
  id: string;
  floorNumber: number;
  name: string;
  widthMeters: number;
  lengthMeters: number;
  maxCapacity: number;
  currentHeadcount: number;
  totalSeats: number;
  occupiedSeats: number;
  availableSeats: number;
  isActive: boolean;
}

export interface SensorAssignment {
  sensorType: string;
  pinOrChannel: string;
  targetDescription: string;
  status: 'HEALTHY' | 'STANDBY' | 'WARNING' | 'ERROR';
}

export interface HardwareDevice {
  id: string;
  deviceCode: string;
  macAddress: string;
  ipAddress: string;
  firmwareVersion: string;
  floorId: string;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  connectionStatus: 'CONNECTED' | 'NOT_CONNECTED';
  wifiRssiDbm: number | null;
  freeHeapBytes: number | null;
  uptimeSeconds: number | null;
  lastSeenAt: string;
  assignedSensors: SensorAssignment[];
}

export interface RecentActivity {
  id: string;
  timestamp: string;
  type: 'ENTRY' | 'EXIT' | 'SEAT_OCCUPIED' | 'SEAT_VACATED' | 'NOISE_WARNING' | 'HEARTBEAT';
  entityId: string;
  description: string;
  dataOrigin: DataOrigin;
}

export interface KpiMetrics {
  peopleInside: number;
  maxBuildingCapacity: number;
  totalSeats: number;
  hardwareMonitoredSeats: number;
  demoSimulatedSeats: number;
  occupiedSeats: number;
  availableSeats: number;
  unknownSeats: number;
  offlineSeats: number;
  currentNoiseLevelDb: number;
  isNoiseEstimated: boolean;
  noiseThresholdLimitDb: number;
  noiseStatus: 'NORMAL' | 'ELEVATED' | 'CRITICAL';
}
