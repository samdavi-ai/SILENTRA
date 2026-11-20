/**
 * SILENTRA — Centralized 3D Coordinate Transformation Engine
 * 
 * Deterministic mapping from 2D Architectural CAD space to 3D WebGL (Three.js) space:
 * 
 * 2D CAD Space (from spatial.ts & floorLayoutL1.ts):
 * - Origin (0,0) at South-West (Bottom-Left) corner of floor slab.
 * - +X points East [0.0m to 36.0m] (World Width = 36.0m).
 * - +Y points North [0.0m to 24.0m] (World Length = 24.0m).
 * - Rotation in degrees: 0° = North (+Y), 90° = East (+X), 180° = South (-Y), 270° = West (-X).
 * 
 * 3D Scene Space (Three.js):
 * - Center of the 36m × 24m floor slab is at (0, 0, 0).
 * - +X points East: 3D_X = 2D_X - 18.0
 * - +Y points Vertically UP (Height above floor slab)
 * - +Z points South: 3D_Z = 12.0 - 2D_Y
 * - Rotation around +Y axis: 3D_RotY = -2D_RotDeg * (π / 180)
 */

export interface Scene3DPoint {
  x: number;
  y: number;
  z: number;
}

export const FLOOR_DIMENSIONS = {
  widthMeters: 36.0,
  lengthMeters: 24.0,
  centerX: 18.0,
  centerY: 12.0,
  slabThickness: 0.20,
} as const;

/**
 * Architectural Vertical Dimension Defaults (DEMO Defaults)
 * All values in metric meters.
 */
export const ARCHITECTURAL_HEIGHTS = {
  exteriorWallHeight: 3.20,
  exteriorWallThickness: 0.30,
  interiorPartitionHeight: 2.80,
  interiorPartitionThickness: 0.15,
  glassPartitionHeight: 2.80,
  glassPartitionThickness: 0.12,
  pillarHeight: 3.20,
  bookshelfHeight: 2.10,
  bookshelfDepth: 0.70,
  studyTableHeight: 0.75,
  studyTableTopThickness: 0.04,
  carrelDeskHeight: 0.75,
  carrelBaffleHeight: 1.30, // 0.55m above desktop
  serviceCounterHeight: 1.05,
  serviceCounterLedgeHeight: 1.15,
  turnstileHeight: 1.00,
  chairCushionHeight: 0.45,
  chairBackrestHeight: 0.85,
} as const;

/**
 * Convert 2D CAD coordinate (meters from bottom-left) to 3D scene coordinate (Three.js centered).
 * 
 * @param x2d 2D CAD X in meters [0..36]
 * @param y2d 2D CAD Y in meters [0..24]
 * @param heightY 3D vertical height in meters (default 0 = top of floor slab)
 * @returns [x, y, z] Three.js tuple
 */
export function world2DToScene3D(
  x2d: number, 
  y2d: number, 
  heightY: number = 0
): [number, number, number] {
  const sceneX = x2d - FLOOR_DIMENSIONS.centerX;
  const sceneZ = FLOOR_DIMENSIONS.centerY - y2d;
  return [
    Number(sceneX.toFixed(4)),
    Number(heightY.toFixed(4)),
    Number(sceneZ.toFixed(4)),
  ];
}

/**
 * Convert 2D CAD rotation (degrees, 0° = North, clockwise) to Three.js Euler Y rotation (radians).
 * 
 * @param rotDeg 2D orientation angle in degrees
 * @returns Radians around Three.js Y-axis
 */
export function rotation2DToScene3D(rotDeg: number): number {
  return -rotDeg * (Math.PI / 180);
}

/**
 * Convert 3D scene coordinates back to 2D CAD coordinates (meters from bottom-left).
 */
export function scene3DToWorld2D(sceneX: number, sceneZ: number): { x: number; y: number } {
  return {
    x: Number((sceneX + FLOOR_DIMENSIONS.centerX).toFixed(3)),
    y: Number((FLOOR_DIMENSIONS.centerY - sceneZ).toFixed(3)),
  };
}

/**
 * Initial Isometric Camera Configuration
 * ~45° Azimuth, ~35.26° Elevation angle
 */
export const DEFAULT_ISOMETRIC_CAMERA = {
  position: [27, 25, 27] as [number, number, number],
  target: [0, 0, 0] as [number, number, number],
  fov: 38,
  near: 0.5,
  far: 200,
  minDistance: 12,
  maxDistance: 75,
  minPolarAngle: Math.PI / 6,      // 30° - prevents overhead flipping
  maxPolarAngle: Math.PI / 2.15,   // ~83° - prevents dropping below floor
} as const;
