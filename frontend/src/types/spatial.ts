/**
 * SILENTRA — Spatial & Architectural CAD Type Definitions
 * 
 * Metric coordinate system:
 * - Origin (0,0) at bottom-left corner of the building floor.
 * - X-axis: Horizontal direction (meters from west to east).
 * - Y-axis: Vertical direction (meters from south to north).
 * - Single source of truth for 2D architectural CAD and future 3D Three.js.
 */

import { OccupancyStatus, ConnectivityStatus, DataOrigin, SeatType, ZoneType } from './index';

export type WallType = 'EXTERIOR' | 'INTERIOR' | 'PARTITION' | 'GLASS';

export interface WallSegment {
  id: string;
  startX: number; // in meters
  startY: number; // in meters
  endX: number;   // in meters
  endY: number;   // in meters
  thickness: number; // in meters (e.g. 0.3m exterior, 0.15m interior)
  wallType: WallType;
  label?: string;
}

export interface DoorOpening {
  id: string;
  x: number;      // hinge point X in meters
  y: number;      // hinge point Y in meters
  width: number;  // door clear width in meters (e.g. 0.9m or 1.8m double)
  angleDeg: number; // opening angle (e.g. 90deg swing)
  rotationDeg: number; // door facing orientation
  isDoubleDoor?: boolean;
  label?: string;
}

export type FurnitureType = 
  | 'BOOKSHELF'
  | 'STUDY_TABLE'
  | 'CARREL_DESK'
  | 'SERVICE_COUNTER'
  | 'PILLAR'
  | 'MEETING_TABLE';

export interface FurnitureItem {
  id: string;
  type: FurnitureType;
  x: number;      // bottom-left or center anchor X in meters
  y: number;      // bottom-left or center anchor Y in meters
  width: number;  // dimension along local X in meters
  length: number; // dimension along local Y in meters
  rotationDeg: number; // orientation angle in degrees
  label?: string;
  subLabel?: string;
  callNumbers?: string; // for bookshelves
  shelfCount?: number;
}

export interface SpatialZone {
  id: string;
  code: string;
  name: string;
  type: ZoneType;
  polygon: Array<{ x: number; y: number }>; // boundary vertices in meters
  noiseThresholdDb: number;
  description: string;
  isMonitoredByHardware?: boolean;
  headerPosition?: { x: number; y: number }; // dedicated zone title header coordinates in meters
}

export interface EntranceGate {
  id: string;
  code: string;
  name: string;
  x: number;      // center X in meters
  y: number;      // center Y in meters
  width: number;  // passage width in meters
  rotationDeg: number;
  channels: string[]; // e.g. ["Beam A (GPIO 25)", "Beam B (GPIO 26)"]
  isMonitoredByHardware: boolean;
}

export interface WalkingCorridor {
  id: string;
  name: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  clearanceWidth: number; // in meters (e.g. 2.5m or 3.0m)
}

export interface ArchitecturalSeat {
  id: string;
  seatCode: string;
  floorId: string;
  zoneId: string;
  zoneName: string;
  coordX: number; // center X in meters from bottom-left origin
  coordY: number; // center Y in meters from bottom-left origin
  widthMeters: number;  // e.g. 0.65m
  heightMeters: number; // e.g. 0.65m
  rotationDeg: number;  // 0: North, 90: East, 180: South, 270: West
  seatType: SeatType;
  hasPowerOutlet: boolean;
  status: OccupancyStatus;
  connectivity: ConnectivityStatus;
  isMonitoredByHardware: boolean;
  isSimulated: boolean;
  dataOrigin: DataOrigin;
  hardwareDeviceCode?: string;
  hardwarePin?: string;
  allocatedStudentName?: string;
  lastStatusChange?: string;
}

export interface FloorPlanData {
  floorId: string;
  floorNumber: number;
  name: string;
  dimensions: {
    widthMeters: number;  // X dimension (e.g. 36.0m)
    lengthMeters: number; // Y dimension (e.g. 24.0m)
  };
  gridSpacingMeters: number; // default: 1.0m minor, 5.0m major
  walls: WallSegment[];
  doors: DoorOpening[];
  zones: SpatialZone[];
  furniture: FurnitureItem[];
  gates: EntranceGate[];
  corridors: WalkingCorridor[];
  seats: ArchitecturalSeat[];
  hasDetailedCadGeometry: boolean;
}
