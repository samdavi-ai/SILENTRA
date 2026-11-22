/**
 * SILENTRA — 2D Acoustic Heatmap Field Generator
 * 
 * Generates an interpolated spatial Sound Pressure Level field across the library CAD floor:
 * - Operates on the 36m x 24m metric coordinate system.
 * - Computes localized decibel levels factoring in distance decay and wall transmission losses.
 * - Maps decibel levels to SILENTRA's professional facility palette:
 *     - Low (< 42 dB): Deep Forest Green (#245B45)
 *     - Moderate (42 - 52 dB): Yellow-Green (#85A856)
 *     - Elevated (52 - 62 dB): Warm Amber Yellow (#D9A441)
 *     - High (62 - 70 dB): Vibrant Orange (#DE7835)
 *     - Critical (>= 70 dB): Acoustic Red (#D95757)
 * - Renders to an offscreen image buffer converted to an SVG dataURL.
 * - Pure, memoized, high-performance rendering (recomputes only when sources change).
 */

import { WallSegment, SpatialZone } from '../../../types/spatial.ts';
import { 
  AcousticSource, 
  AcousticZoneConfiguration, 
  AcousticDataOrigin,
  WallAttenuationConfiguration,
  SharedAcousticField,
  SpatialAcousticSample
} from '../../../types/acoustic.ts';
import { estimateTotalSoundLevelAtPoint, Point2D } from './propagationModel.ts';
import { isPointInPolygon } from './acousticSampling.ts';
import { DEFAULT_WALL_ATTENUATION_CONFIG } from '../data/acousticZoneConfig.ts';
import { roundAcousticDb } from './acousticMath.ts';

export interface HeatmapColorStop {
  db: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export const ACOUSTIC_COLOR_STOPS: HeatmapColorStop[] = [
  { db: 32.0, r: 36, g: 91, b: 69, a: 0.70 },   // Forest Green #245B45
  { db: 45.0, r: 133, g: 168, b: 86, a: 0.75 }, // Yellow-Green #85A856
  { db: 55.0, r: 217, g: 164, b: 65, a: 0.80 }, // Warm Amber #D9A441 (Quiet Zone Warning)
  { db: 65.0, r: 222, g: 120, b: 53, a: 0.85 }, // Orange #DE7835 (General Warning)
  { db: 75.0, r: 217, g: 87, b: 87, a: 0.90 },  // Critical Red #D95757
];

/**
 * Interpolate RGB color for a given sound pressure level (dB).
 */
export function decibelToRgba(
  db: number,
  globalOpacity: number = 0.55
): { r: number; g: number; b: number; a: number; hex: string } {
  const stops = ACOUSTIC_COLOR_STOPS;
  const clampedDb = Math.max(20.0, Math.min(100.0, db));

  if (clampedDb <= stops[0]!.db) {
    const s = stops[0]!;
    const a = Math.round(s.a * globalOpacity * 255);
    const hex = `#${((1 << 24) + (s.r << 16) + (s.g << 8) + s.b).toString(16).slice(1)}`;
    return { r: s.r, g: s.g, b: s.b, a, hex };
  }
  if (clampedDb >= stops[stops.length - 1]!.db) {
    const s = stops[stops.length - 1]!;
    const a = Math.round(s.a * globalOpacity * 255);
    const hex = `#${((1 << 24) + (s.r << 16) + (s.g << 8) + s.b).toString(16).slice(1)}`;
    return { r: s.r, g: s.g, b: s.b, a, hex };
  }

  let lower = stops[0]!;
  let upper = stops[stops.length - 1]!;

  for (let i = 0; i < stops.length - 1; i++) {
    if (clampedDb >= stops[i]!.db && clampedDb <= stops[i + 1]!.db) {
      lower = stops[i]!;
      upper = stops[i + 1]!;
      break;
    }
  }

  const range = upper.db - lower.db;
  const t = range > 0 ? (clampedDb - lower.db) / range : 0;

  const r = Math.round(lower.r + (upper.r - lower.r) * t);
  const g = Math.round(lower.g + (upper.g - lower.g) * t);
  const b = Math.round(lower.b + (upper.b - lower.b) * t);
  const baseAlpha = lower.a + (upper.a - lower.a) * t;
  const a = Math.round(baseAlpha * globalOpacity * 255);

  const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;

  return { r, g, b, a, hex };
}

export interface HeatmapGenerationOptions {
  widthMeters: number;
  lengthMeters: number;
  resolutionMeters?: number; // e.g. 0.25m or 0.5m
  opacity?: number; // 0.1 to 1.0 (default 0.55)
  selectedZoneId?: string | 'ALL';
  dataOrigin: AcousticDataOrigin;
}

export interface GeneratedHeatmapResult extends SharedAcousticField {
  widthPx: number;
  heightPx: number;
}

/**
 * Generate a complete spatial acoustic heatmap raster and Shared Acoustic Field.
 * Serves as the single source of truth for both 2D CAD SVG and 3D Three.js digital twin.
 */
export function generateAcousticHeatmapRaster(
  sources: AcousticSource[],
  walls: WallSegment[],
  zones: SpatialZone[],
  zoneConfigs: Record<string, AcousticZoneConfiguration>,
  options: HeatmapGenerationOptions
): GeneratedHeatmapResult {
  const {
    widthMeters,
    lengthMeters,
    resolutionMeters = 0.25,
    opacity = 0.55,
    selectedZoneId = 'ALL',
    dataOrigin,
  } = options;

  // Filter sources according to requested provenance
  const provenanceFilteredSources = sources.filter((s) => {
    // Hardware sources that are UNCALIBRATED or not verified SPL cannot be used for dB propagation
    if (s.dataOrigin === 'HARDWARE' && (!s.isVerifiedSpl || s.calibrationStatus === 'UNCALIBRATED' || s.sourceStatus !== 'ACTIVE')) {
      return false;
    }
    if (dataOrigin === 'HARDWARE') {
      return s.dataOrigin === 'HARDWARE';
    }
    if (dataOrigin === 'DEMO') {
      return s.dataOrigin === 'DEMO';
    }
    // ESTIMATED uses valid calibrated hardware or synthetic estimation models
    return true;
  });

  const cols = Math.max(10, Math.round(widthMeters / resolutionMeters));
  const rows = Math.max(10, Math.round(lengthMeters / resolutionMeters));
  const dx = widthMeters / cols;
  const dy = lengthMeters / rows;

  // HARDWARE DATA ORIGIN VALIDATION
  // If HARDWARE origin is selected but the physical microphone is unverified or uncalibrated,
  // do not fabricate a heatmap. Return an informative unconfigured state.
  if (dataOrigin === 'HARDWARE') {
    const hwSource = sources.find((s) => s.dataOrigin === 'HARDWARE');
    const isReady = hwSource && 
      hwSource.calibrationStatus !== 'UNCALIBRATED' && 
      hwSource.sourceStatus === 'ACTIVE' && 
      hwSource.pinoutVerificationStatus === 'VERIFIED';

    if (!isReady) {
      return {
        dimensions: { widthMeters, lengthMeters },
        gridResolutionMeters: resolutionMeters,
        cols,
        rows,
        widthPx: 0,
        heightPx: 0,
        dataOrigin: 'HARDWARE',
        selectedZoneId,
        opacity,
        minObservedDb: 0,
        maxObservedDb: 0,
        sampleCount: 0,
        samples: [],
        rasterData: null,
        dataUrl: '',
        isHardwareConfigured: false,
        unconfiguredReason: 'Physical ESP32 microphone (Zone ZN-01A) is uncalibrated / in standby. Single-point unverified hardware cannot synthesize a spatial acoustic field.',
        timestamp: new Date().toISOString(),
      };
    }
  }

  let minDb = 140.0;
  let maxDb = 0.0;
  let sampleCount = 0;
  const samples: SpatialAcousticSample[] = [];

  // Target zone polygon filter if filtered
  const activeZone = selectedZoneId !== 'ALL' ? zones.find((z) => z.id === selectedZoneId) : null;
  const defaultWallConfig = DEFAULT_WALL_ATTENUATION_CONFIG;

  // Environment fallback check for Node.js test environments
  if (typeof document === 'undefined') {
    for (let r = 0; r < rows; r++) {
      const worldY = lengthMeters - (r + 0.5) * dy;
      for (let c = 0; c < cols; c++) {
        const worldX = (c + 0.5) * dx;
        const pt: Point2D = { x: worldX, y: worldY };
        const enclosingZone = zones.find((z) => isPointInPolygon(pt, z.polygon)) || null;
        const isInsideActiveZone = !activeZone || isPointInPolygon(pt, activeZone.polygon);

        let ambientFloor = 32.0;
        let wallConfig = defaultWallConfig;
        if (enclosingZone && zoneConfigs[enclosingZone.id]) {
          ambientFloor = zoneConfigs[enclosingZone.id]!.ambientNoiseFloorDb;
          wallConfig = zoneConfigs[enclosingZone.id]!.wallAttenuationConfiguration;
        }

        const pointDb = isInsideActiveZone 
          ? estimateTotalSoundLevelAtPoint(pt, provenanceFilteredSources, walls, wallConfig, ambientFloor)
          : ambientFloor;

        if (isInsideActiveZone) {
          if (pointDb < minDb) minDb = pointDb;
          if (pointDb > maxDb) maxDb = pointDb;
          sampleCount++;
        }

        samples.push({
          x: roundAcousticDb(worldX, 3),
          y: roundAcousticDb(worldY, 3),
          zoneId: enclosingZone?.id ?? null,
          zoneCode: enclosingZone?.code ?? 'CIRCULATION',
          levelDb: roundAcousticDb(pointDb, 1),
          valueType: dataOrigin === 'HARDWARE' ? 'MEASURED' : 'ESTIMATED',
          dataOrigin,
          sourceProvenance: isInsideActiveZone 
            ? (dataOrigin === 'DEMO' ? 'Synthetic demonstration noise sources (Pod A & Central Stacks)' : 'Direct-path free-field decay & provisional wall transmission loss')
            : 'Filtered by zone selection',
          isValid: isInsideActiveZone,
        });
      }
    }

    return {
      dimensions: { widthMeters, lengthMeters },
      gridResolutionMeters: resolutionMeters,
      cols,
      rows,
      dataUrl: 'data:image/png;base64,mock',
      widthPx: cols,
      heightPx: rows,
      minObservedDb: roundAcousticDb(minDb > 100 ? 32.0 : minDb, 1),
      maxObservedDb: roundAcousticDb(maxDb === 0 ? 70.0 : maxDb, 1),
      dataOrigin,
      selectedZoneId,
      opacity,
      sampleCount,
      samples,
      rasterData: null,
      isHardwareConfigured: true,
      timestamp: new Date().toISOString(),
    };
  }

  // Browser Offscreen Canvas
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create offscreen 2D canvas context');
  }

  const imgData = ctx.createImageData(cols, rows);
  const data = imgData.data;

  for (let r = 0; r < rows; r++) {
    // In our CAD world coordinate system, Y=0 is bottom, Y=lengthMeters is top.
    // In Canvas image raster, row 0 is top (Y=lengthMeters), row (rows-1) is bottom (Y=0).
    const worldY = lengthMeters - (r + 0.5) * dy;

    for (let c = 0; c < cols; c++) {
      const worldX = (c + 0.5) * dx;
      const pt: Point2D = { x: worldX, y: worldY };

      // Find enclosing zone config for ambient floor
      const enclosingZone = zones.find((z) => isPointInPolygon(pt, z.polygon)) || null;
      let ambientFloor = 32.0;
      let wallConfig: WallAttenuationConfiguration = defaultWallConfig;

      if (enclosingZone && zoneConfigs[enclosingZone.id]) {
        ambientFloor = zoneConfigs[enclosingZone.id]!.ambientNoiseFloorDb;
        wallConfig = zoneConfigs[enclosingZone.id]!.wallAttenuationConfiguration;
      }

      // Check zone containment if zone filter is active
      const isInsideActiveZone = !activeZone || isPointInPolygon(pt, activeZone.polygon);

      if (!isInsideActiveZone) {
        // Outside selected zone: transparent pixel
        const idx = (r * cols + c) * 4;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;

        samples.push({
          x: roundAcousticDb(worldX, 3),
          y: roundAcousticDb(worldY, 3),
          zoneId: enclosingZone?.id ?? null,
          zoneCode: enclosingZone?.code ?? 'CIRCULATION',
          levelDb: ambientFloor,
          valueType: 'ESTIMATED',
          dataOrigin,
          sourceProvenance: 'Filtered by zone selection',
          isValid: false,
        });
        continue;
      }

      const pointDb = estimateTotalSoundLevelAtPoint(
        pt,
        provenanceFilteredSources,
        walls,
        wallConfig,
        ambientFloor
      );

      if (pointDb < minDb) minDb = pointDb;
      if (pointDb > maxDb) maxDb = pointDb;
      sampleCount++;

      const rgba = decibelToRgba(pointDb, opacity);
      const pixelIdx = (r * cols + c) * 4;

      data[pixelIdx] = rgba.r;
      data[pixelIdx + 1] = rgba.g;
      data[pixelIdx + 2] = rgba.b;
      data[pixelIdx + 3] = rgba.a;

      samples.push({
        x: roundAcousticDb(worldX, 3),
        y: roundAcousticDb(worldY, 3),
        zoneId: enclosingZone?.id ?? null,
        zoneCode: enclosingZone?.code ?? 'CIRCULATION',
        levelDb: roundAcousticDb(pointDb, 1),
        valueType: dataOrigin === 'HARDWARE' ? 'MEASURED' : 'ESTIMATED',
        dataOrigin,
        sourceProvenance: dataOrigin === 'DEMO' 
          ? 'Synthetic demonstration noise sources (Pod A & Central Stacks)' 
          : 'Direct-path free-field decay & provisional wall transmission loss',
        isValid: true,
      });
    }
  }

  ctx.putImageData(imgData, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');

  return {
    dimensions: { widthMeters, lengthMeters },
    gridResolutionMeters: resolutionMeters,
    cols,
    rows,
    dataUrl,
    canvas,
    rasterData: data,
    widthPx: cols,
    heightPx: rows,
    minObservedDb: roundAcousticDb(minDb > 100 ? 32.0 : minDb, 1),
    maxObservedDb: roundAcousticDb(maxDb === 0 ? 70.0 : maxDb, 1),
    dataOrigin,
    selectedZoneId,
    opacity,
    sampleCount,
    samples,
    isHardwareConfigured: true,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Alias for canonical Shared Acoustic Field generation contract.
 */
export const generateSharedAcousticField = generateAcousticHeatmapRaster;

/**
 * Look up the exact spatial acoustic sample at a given 2D CAD coordinate from the shared field.
 * Fast O(1) index lookup into the canonical samples matrix.
 */
export function getSampleFromSharedField(
  field: SharedAcousticField | null,
  worldX: number,
  worldY: number
): SpatialAcousticSample | null {
  if (!field || !field.isHardwareConfigured || field.samples.length === 0) {
    return null;
  }
  if (
    worldX < 0 || worldX > field.dimensions.widthMeters ||
    worldY < 0 || worldY > field.dimensions.lengthMeters
  ) {
    return null;
  }

  const dx = field.dimensions.widthMeters / field.cols;
  const dy = field.dimensions.lengthMeters / field.rows;

  const col = Math.min(field.cols - 1, Math.max(0, Math.floor(worldX / dx)));
  const row = Math.min(field.rows - 1, Math.max(0, Math.floor((field.dimensions.lengthMeters - worldY) / dy)));

  const idx = row * field.cols + col;
  return field.samples[idx] || null;
}
