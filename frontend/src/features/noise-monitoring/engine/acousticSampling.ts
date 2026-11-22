/**
 * SILENTRA — Acoustic Spatial Sampling Utilities
 * 
 * Generates discrete spatial sampling grids across floor geometry and
 * tests point containment within architectural zone boundaries.
 */

import { SpatialZone, FloorPlanData } from '../../../types/spatial.ts';
import { AcousticSource, AcousticReading, AcousticZoneConfiguration } from '../../../types/acoustic.ts';
import { Point2D, estimateTotalSoundLevelAtPoint } from './propagationModel.ts';
import { DEFAULT_WALL_ATTENUATION_CONFIG } from '../data/acousticZoneConfig.ts';

/**
 * Test whether a 2D coordinate is inside a polygon using Jordan curve ray-casting.
 */
export function isPointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  if (polygon.length < 3) return false;

  let inside = false;
  const { x, y } = point;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i]!.x;
    const yi = polygon[i]!.y;
    const xj = polygon[j]!.x;
    const yj = polygon[j]!.y;

    const intersect = ((yi > y) !== (yj > y)) &&
      (x < (xj - xi) * (y - yi) / (yj - yi) + xi);

    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Find the architectural zone enclosing a given point, if any.
 */
export function findZoneForPoint(point: Point2D, zones: SpatialZone[]): SpatialZone | null {
  for (const zone of zones) {
    if (isPointInPolygon(point, zone.polygon)) {
      return zone;
    }
  }
  return null;
}

/**
 * Generate a regular metric grid of spatial sampling points across floor dimensions.
 */
export function generateFloorSamplingGrid(
  dimensions: { widthMeters: number; lengthMeters: number },
  resolutionMeters: number = 1.0
): Point2D[] {
  const points: Point2D[] = [];
  const res = Math.max(0.25, resolutionMeters);
  const halfRes = res / 2;

  for (let x = halfRes; x < dimensions.widthMeters; x += res) {
    for (let y = halfRes; y < dimensions.lengthMeters; y += res) {
      points.push({
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
      });
    }
  }

  return points;
}

/**
 * Compute spatial acoustic estimation across the entire floor layout.
 * Evaluates sound pressure level at each sampling grid cell.
 * Returns array of AcousticReading records marked as ESTIMATED.
 */
export function computeSpatialAcousticGrid(
  floorData: FloorPlanData,
  sources: AcousticSource[],
  zoneConfigs: Record<string, AcousticZoneConfiguration>,
  resolutionMeters: number = 1.0,
  timestamp: string = new Date().toISOString()
): AcousticReading[] {
  const gridPoints = generateFloorSamplingGrid(floorData.dimensions, resolutionMeters);
  const readings: AcousticReading[] = [];

  for (let i = 0; i < gridPoints.length; i++) {
    const pt = gridPoints[i]!;
    const zone = findZoneForPoint(pt, floorData.zones);
    const zoneId = zone ? zone.id : 'unassigned';
    const config = zoneConfigs[zoneId];
    const wallConfig = config?.wallAttenuationConfiguration ?? DEFAULT_WALL_ATTENUATION_CONFIG;
    const ambientFloor = config?.ambientNoiseFloorDb ?? 30.0;

    const estimatedDb = estimateTotalSoundLevelAtPoint(
      pt,
      sources,
      floorData.walls,
      wallConfig,
      ambientFloor
    );

    readings.push({
      readingId: `grid-${floorData.floorId}-${i}`,
      sourceId: null,
      floorId: floorData.floorId,
      zoneId,
      x: pt.x,
      y: pt.y,
      measuredDb: null, // Strictly null: grid cell is an estimated propagation value
      estimatedDb,
      timestamp,
      dataOrigin: 'ESTIMATED',
      calibrationStatus: 'DERIVED',
      isVerifiedSpl: false, // Grid cell estimates are uncalibrated models
    });
  }

  return readings;
}
