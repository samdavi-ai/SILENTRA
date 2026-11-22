/**
 * SILENTRA — Acoustic Spatial Propagation Engine
 * 
 * Approximate Indoor Acoustic Propagation Model:
 * - Uses existing 2D CAD coordinate geometry (FLOOR_1_CAD_DATA walls and zones).
 * - Implements ray-wall segment intersection to calculate barrier transmission losses.
 * - Applies geometric free-field inverse-square decay combined with barrier attenuation.
 * - Aggregates independent sources through energetic logarithmic summation.
 * - Produces strictly typed AcousticReading records with explicit provenance.
 * 
 * Boundary Conditions:
 * - Maximum propagation distance cutoff (ambient noise floor).
 * - Minimum distance near-field clamp.
 * - Flanking path transmission limits.
 */

import { WallSegment, SpatialZone } from '../../../types/spatial.ts';
import { 
  AcousticSource, 
  AcousticReading, 
  AcousticZoneConfiguration, 
  WallAttenuationConfiguration 
} from '../../../types/acoustic.ts';
import { 
  calculateDistance, 
  freeFieldAttenuation, 
  applyWallTransmissionLoss, 
  combineAcousticSources, 
  roundAcousticDb 
} from './acousticMath.ts';

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Robust 2D Line-Segment Intersection Test.
 * Checks whether line segment (p1 -> p2) intersects segment (p3 -> p4).
 */
export function lineSegmentsIntersect(
  p1x: number, p1y: number,
  p2x: number, p2y: number,
  p3x: number, p3y: number,
  p4x: number, p4y: number
): boolean {
  // Bounding box pre-filter for performance
  if (
    Math.max(p1x, p2x) < Math.min(p3x, p4x) ||
    Math.min(p1x, p2x) > Math.max(p3x, p4x) ||
    Math.max(p1y, p2y) < Math.min(p3y, p4y) ||
    Math.min(p1y, p2y) > Math.max(p3y, p4y)
  ) {
    return false;
  }

  // Orientation helper
  const ccw = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  };

  const o1 = ccw(p1x, p1y, p2x, p2y, p3x, p3y);
  const o2 = ccw(p1x, p1y, p2x, p2y, p4x, p4y);
  const o3 = ccw(p3x, p3y, p4x, p4y, p1x, p1y);
  const o4 = ccw(p3x, p3y, p4x, p4y, p2x, p2y);

  // General intersection case: endpoints straddle opposite sides of each line
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
      ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }

  // Collinear and on-segment cases
  const onSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): boolean => {
    return qx <= Math.max(px, rx) && qx >= Math.min(px, rx) &&
           qy <= Math.max(py, ry) && qy >= Math.min(py, ry);
  };

  if (Math.abs(o1) < 1e-9 && onSegment(p1x, p1y, p3x, p3y, p2x, p2y)) return true;
  if (Math.abs(o2) < 1e-9 && onSegment(p1x, p1y, p4x, p4y, p2x, p2y)) return true;
  if (Math.abs(o3) < 1e-9 && onSegment(p3x, p3y, p1x, p1y, p4x, p4y)) return true;
  if (Math.abs(o4) < 1e-9 && onSegment(p3x, p3y, p2x, p2y, p4x, p4y)) return true;

  return false;
}

/**
 * Identify all wall segments intersecting the direct line of sight between a source and receiver.
 */
export function findIntersectingWalls(
  source: Point2D,
  target: Point2D,
  walls: WallSegment[]
): WallSegment[] {
  const intersecting: WallSegment[] = [];

  for (const wall of walls) {
    if (lineSegmentsIntersect(
      source.x, source.y,
      target.x, target.y,
      wall.startX, wall.startY,
      wall.endX, wall.endY
    )) {
      intersecting.push(wall);
    }
  }

  return intersecting;
}

/**
 * Calculate total cumulative wall attenuation (transmission loss in dB) along the direct propagation ray.
 * Caps attenuation at maxCumulativeAttenuationDb to reflect real-world acoustic flanking transmission
 * (sound diffracting over suspended ceilings, ventilation plenums, and structural junctions).
 */
export function computeRayWallAttenuation(
  source: Point2D,
  target: Point2D,
  walls: WallSegment[],
  wallConfig: WallAttenuationConfiguration
): number {
  const hitWalls = findIntersectingWalls(source, target, walls);
  if (hitWalls.length === 0) {
    return 0.0;
  }

  let totalLossDb = 0.0;
  for (const wall of hitWalls) {
    const wallTypeLoss = wallConfig.byWallType[wall.wallType] ?? wallConfig.defaultAttenuationDb;
    totalLossDb += wallTypeLoss;
  }

  const maxFlankingLoss = wallConfig.maxCumulativeAttenuationDb ?? 50.0;
  return Math.min(totalLossDb, maxFlankingLoss);
}

/**
 * Estimate the Sound Pressure Level (dB) at a specific target coordinate from a single acoustic source.
 * Factors in geometric distance decay, near-field protection, and intervening wall barriers.
 */
export function estimateSoundLevelFromSource(
  target: Point2D,
  source: AcousticSource,
  walls: WallSegment[],
  wallConfig: WallAttenuationConfiguration,
  ambientFloorDb: number = 30.0,
  maxDistanceMeters: number = 60.0
): number {
  if (source.sourceStatus !== 'ACTIVE') {
    return ambientFloorDb;
  }

  // An uncalibrated physical sensor or unverified SPL reading CANNOT be treated as a valid SPL emitter
  if (source.dataOrigin === 'HARDWARE' && (!source.isVerifiedSpl || source.calibrationStatus === 'UNCALIBRATED')) {
    return ambientFloorDb;
  }

  const dist = calculateDistance(source.x, source.y, target.x, target.y);

  // Beyond maximum propagation distance, direct field is below ambient floor
  if (dist > maxDistanceMeters) {
    return ambientFloorDb;
  }

  const refDist = source.referenceDistanceMeters ?? 1.0;
  const freeFieldDb = freeFieldAttenuation(source.measurementLevelDb, dist, refDist);

  // Compute wall barrier loss
  const wallLossDb = computeRayWallAttenuation(
    { x: source.x, y: source.y },
    target,
    walls,
    wallConfig
  );

  return applyWallTransmissionLoss(freeFieldDb, wallLossDb, ambientFloorDb);
}

/**
 * Estimate total combined Sound Pressure Level (dB) at a target point from all active sources.
 * Sources are combined using energetic logarithmic summation.
 * 
 * Strict Provenance & Calibration Guard:
 * - Only ACTIVE sources emit acoustic energy.
 * - Hardware sources that are UNCALIBRATED or lack verified SPL are strictly excluded.
 */
export function estimateTotalSoundLevelAtPoint(
  target: Point2D,
  sources: AcousticSource[],
  walls: WallSegment[],
  wallConfig: WallAttenuationConfiguration,
  ambientFloorDb: number = 30.0
): number {
  const activeSources = sources.filter((s) => {
    if (s.sourceStatus !== 'ACTIVE') return false;
    if (s.dataOrigin === 'HARDWARE' && (!s.isVerifiedSpl || s.calibrationStatus === 'UNCALIBRATED')) {
      return false;
    }
    return true;
  });

  if (activeSources.length === 0) {
    return roundAcousticDb(ambientFloorDb, 2);
  }

  const componentLevelsDb: number[] = [];
  for (const src of activeSources) {
    const level = estimateSoundLevelFromSource(target, src, walls, wallConfig, ambientFloorDb);
    componentLevelsDb.push(level);
  }

  return combineAcousticSources(componentLevelsDb, ambientFloorDb);
}

/**
 * Calculate the centroid coordinate of a 2D polygon.
 */
export function calculatePolygonCentroid(polygon: Point2D[]): Point2D {
  if (polygon.length === 0) {
    return { x: 0, y: 0 };
  }

  let signedArea = 0.0;
  let cx = 0.0;
  let cy = 0.0;

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i]!;
    const next = polygon[(i + 1) % polygon.length]!;

    const cross = current.x * next.y - next.x * current.y;
    signedArea += cross;
    cx += (current.x + next.x) * cross;
    cy += (current.y + next.y) * cross;
  }

  signedArea *= 0.5;

  if (Math.abs(signedArea) < 1e-6) {
    // Fallback: simple arithmetic average if degenerate or self-intersecting
    let sumX = 0;
    let sumY = 0;
    for (const p of polygon) {
      sumX += p.x;
      sumY += p.y;
    }
    return { x: sumX / polygon.length, y: sumY / polygon.length };
  }

  cx /= (6.0 * signedArea);
  cy /= (6.0 * signedArea);

  return { x: roundAcousticDb(cx, 3), y: roundAcousticDb(cy, 3) };
}

/**
 * Estimate representative acoustic reading for an entire spatial zone.
 * Evaluates combined acoustic level at the zone centroid.
 * Strictly outputs dataOrigin: 'ESTIMATED' with measuredDb: null.
 */
export function estimateZoneAcousticReading(
  zone: SpatialZone,
  floorId: string,
  sources: AcousticSource[],
  walls: WallSegment[],
  zoneConfig: AcousticZoneConfiguration,
  timestamp: string = new Date().toISOString()
): AcousticReading {
  const centroid = calculatePolygonCentroid(zone.polygon);
  const estimatedDb = estimateTotalSoundLevelAtPoint(
    centroid,
    sources,
    walls,
    zoneConfig.wallAttenuationConfiguration,
    zoneConfig.ambientNoiseFloorDb
  );

  return {
    readingId: `read-est-${zone.id}-${Date.now()}`,
    sourceId: null,
    floorId,
    zoneId: zone.id,
    x: centroid.x,
    y: centroid.y,
    measuredDb: null, // Strictly null: spatial propagation estimate
    estimatedDb,
    timestamp,
    dataOrigin: 'ESTIMATED',
    calibrationStatus: 'DERIVED',
    isVerifiedSpl: false, // Spatial propagation estimates are uncalibrated models
    confidence: 0.85,
    notes: `Spatial acoustic propagation estimate at centroid of ${zone.name}`,
  };
}
