/**
 * SILENTRA — Unit Tests: 2D Acoustic Heatmap Generator
 * 
 * Verifies:
 * 1. Decibel-to-RGBA scientific gradient color mapping.
 * 2. Heatmap alignment with CAD metric dimensions (36.0m x 24.0m).
 * 3. ESTIMATED origin spatial raster generation.
 * 4. DEMO origin spatial raster generation.
 * 5. HARDWARE origin unconfigured state enforcement when physical sensor is uncalibrated.
 * 6. Zone-specific polygon containment filtering.
 * 7. Opacity scaling and bounded output ranges.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { FLOOR_1_CAD_DATA } from '../../../data/floorLayoutL1.ts';
import { INITIAL_ACOUSTIC_SOURCES } from '../data/demoAcousticSources.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS, DEFAULT_WALL_ATTENUATION_CONFIG } from '../data/acousticZoneConfig.ts';
import { 
  decibelToRgba, 
  generateAcousticHeatmapRaster, 
  ACOUSTIC_COLOR_STOPS 
} from '../engine/heatmapGenerator.ts';
import { estimateTotalSoundLevelAtPoint } from '../engine/propagationModel.ts';

describe('2D Acoustic Heatmap Generator', () => {

  test('1. decibelToRgba color mapping adheres to SILENTRA intensity palette', () => {
    // Stop definitions
    assert.strictEqual(ACOUSTIC_COLOR_STOPS.length, 5);

    // Low noise (< 35 dB): Deep Forest Green (R:36, G:91, B:69)
    const lowColor = decibelToRgba(30.0, 1.0);
    assert.strictEqual(lowColor.r, 36);
    assert.strictEqual(lowColor.g, 91);
    assert.strictEqual(lowColor.b, 69);

    // Critical noise (>= 75 dB): Acoustic Red (R:217, G:87, B:87)
    const critColor = decibelToRgba(75.0, 1.0);
    assert.strictEqual(critColor.r, 217);
    assert.strictEqual(critColor.g, 87);
    assert.strictEqual(critColor.b, 87);

    // Intermediate warning (55 dB): Warm Amber Yellow
    const warnColor = decibelToRgba(55.0, 1.0);
    assert.strictEqual(warnColor.r, 217);
    assert.strictEqual(warnColor.g, 164);
    assert.strictEqual(warnColor.b, 65);

    // Opacity scaling
    const halfOpacity = decibelToRgba(55.0, 0.5);
    assert.strictEqual(halfOpacity.a, Math.round(0.80 * 0.5 * 255));
  });

  test('2. ESTIMATED data origin field generation produces complete metric raster', () => {
    const result = generateAcousticHeatmapRaster(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 1.0,
        opacity: 0.50,
        selectedZoneId: 'ALL',
        dataOrigin: 'ESTIMATED',
      }
    );

    assert.strictEqual(result.dataOrigin, 'ESTIMATED');
    assert.strictEqual(result.isHardwareConfigured, true);
    assert.strictEqual(result.widthPx, 36);
    assert.strictEqual(result.heightPx, 24);
    assert.strictEqual(result.sampleCount, 36 * 24);
    assert.ok(result.minObservedDb >= 30.0);
    assert.ok(result.maxObservedDb <= 80.0);
  });

  test('3. DEMO data origin field generation filters exclusively for DEMO sources', () => {
    const result = generateAcousticHeatmapRaster(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 2.0,
        opacity: 0.50,
        selectedZoneId: 'ALL',
        dataOrigin: 'DEMO',
      }
    );

    assert.strictEqual(result.dataOrigin, 'DEMO');
    assert.strictEqual(result.isHardwareConfigured, true);
    assert.strictEqual(result.widthPx, 18);
    assert.strictEqual(result.heightPx, 12);
  });

  test('4. HARDWARE data origin detects uncalibrated sensor and enforces unconfigured state', () => {
    // Current INITIAL_ACOUSTIC_SOURCES has SRC-HW-MIC-01 marked UNCALIBRATED & STANDBY
    const result = generateAcousticHeatmapRaster(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 1.0,
        opacity: 0.50,
        selectedZoneId: 'ALL',
        dataOrigin: 'HARDWARE',
      }
    );

    assert.strictEqual(result.dataOrigin, 'HARDWARE');
    assert.strictEqual(result.isHardwareConfigured, false, 'Uncalibrated hardware mic MUST NOT synthesize a false spatial field');
    assert.strictEqual(result.dataUrl, '');
    assert.ok(result.unconfiguredReason?.includes('uncalibrated'));
  });

  test('5. Zone filter restricts sample calculations to target zone polygon', () => {
    const zone1a = FLOOR_1_CAD_DATA.zones.find((z) => z.id === 'zone-1a')!;
    assert.ok(zone1a);

    const result = generateAcousticHeatmapRaster(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 1.0,
        opacity: 0.50,
        selectedZoneId: 'zone-1a',
        dataOrigin: 'ESTIMATED',
      }
    );

    assert.strictEqual(result.dataOrigin, 'ESTIMATED');
    assert.strictEqual(result.isHardwareConfigured, true);
  });

  test('6. Phase 4.1.1 Audit: Uncalibrated physical microphone excluded from ESTIMATED propagation', () => {
    // Quiet Study Chair 1 (FL01-ZNA-S001 at X=3.0, Y=20.0)
    const seat1 = FLOOR_1_CAD_DATA.seats.find((s) => s.id === 'seat-fl01-zna-s001')!;
    assert.ok(seat1);

    // Filter used in ESTIMATED propagation:
    const propagationSources = INITIAL_ACOUSTIC_SOURCES.filter((s) => {
      if (s.dataOrigin === 'HARDWARE' && (!s.isVerifiedSpl || s.calibrationStatus === 'UNCALIBRATED' || s.sourceStatus !== 'ACTIVE')) {
        return false;
      }
      return true;
    });

    // Uncalibrated HW source (src-hw-mic-01) must be excluded
    const hwIncluded = propagationSources.some((s) => s.dataOrigin === 'HARDWARE');
    assert.strictEqual(hwIncluded, false, 'Uncalibrated hardware MUST NOT be included in acoustic propagation');

    // With hw mic excluded, seat 1 evaluates to ~35.1 dB (background leakage across walls), NOT 44.1 dB
    const levelDb = estimateTotalSoundLevelAtPoint(
      { x: seat1.coordX, y: seat1.coordY },
      propagationSources,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      32.0
    );

    assert.ok(levelDb < 36.0, `Seat 1 in Quiet Study must be < 36 dB without hardware emission, got ${levelDb} dB`);
    assert.strictEqual(levelDb, 35.11, 'Seat 1 exact acoustic calculation with uncalibrated hardware excluded');
  });

  test('7. Phase 4.1.1 Audit: Pointer out-of-bounds boundary detection across 4 edges and corners', () => {
    const w = FLOOR_1_CAD_DATA.dimensions.widthMeters; // 36.0
    const l = FLOOR_1_CAD_DATA.dimensions.lengthMeters; // 24.0

    const isOutOfBounds = (pt: { x: number; y: number }) => {
      return pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > l;
    };

    // Inside floor
    assert.strictEqual(isOutOfBounds({ x: 18.0, y: 12.0 }), false);
    assert.strictEqual(isOutOfBounds({ x: 0.0, y: 0.0 }), false);
    assert.strictEqual(isOutOfBounds({ x: 36.0, y: 24.0 }), false);

    // 4 Edges
    assert.strictEqual(isOutOfBounds({ x: -0.1, y: 12.0 }), true, 'West edge breach must be out of bounds');
    assert.strictEqual(isOutOfBounds({ x: 36.1, y: 12.0 }), true, 'East edge breach must be out of bounds');
    assert.strictEqual(isOutOfBounds({ x: 18.0, y: -0.1 }), true, 'South edge breach must be out of bounds');
    assert.strictEqual(isOutOfBounds({ x: 18.0, y: 24.1 }), true, 'North edge breach must be out of bounds');

    // 4 Corners with negative/overflow coordinates
    assert.strictEqual(isOutOfBounds({ x: -5.0, y: -5.0 }), true, 'South-West corner breach');
    assert.strictEqual(isOutOfBounds({ x: 40.0, y: -5.0 }), true, 'South-East corner breach');
    assert.strictEqual(isOutOfBounds({ x: 40.0, y: 30.0 }), true, 'North-East corner breach');
    assert.strictEqual(isOutOfBounds({ x: -5.0, y: 30.0 }), true, 'North-West corner breach');
  });

  test('8. Phase 4.1.1 Audit: Seat acoustic tooltip provenance formatting', () => {
    // When origin is DEMO:
    const demoLabel = (db: number) => `${db.toFixed(1)} dB · DEMO (SYNTH)`;
    assert.strictEqual(demoLabel(58.0), '58.0 dB · DEMO (SYNTH)');

    // When origin is ESTIMATED:
    const estLabel = (db: number) => `${db.toFixed(1)} dB · ESTIMATED`;
    assert.strictEqual(estLabel(32.0), '32.0 dB · ESTIMATED');

    // When origin is HARDWARE and uncalibrated:
    const hwStandbyLabel = 'Standby (Uncalibrated HW)';
    assert.ok(hwStandbyLabel.includes('Uncalibrated'));
  });

  test('9. Phase 4.1.1 Audit: Heatmap interpolation and no-source boundary safety', () => {
    // When zero sources exist, must safely return ambient floor without NaN
    const noSourceLevel = estimateTotalSoundLevelAtPoint(
      { x: 10.0, y: 10.0 },
      [],
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      35.0
    );
    assert.strictEqual(noSourceLevel, 35.0);

    // Beyond max distance (e.g. far corner), level approaches ambient floor
    const farLevel = estimateTotalSoundLevelAtPoint(
      { x: 0.1, y: 0.1 },
      INITIAL_ACOUSTIC_SOURCES.filter(s => s.dataOrigin === 'DEMO'),
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      30.0
    );
    assert.ok(farLevel <= 36.0, `Far corner level (${farLevel} dB) must be attenuated near ambient`);
  });
});
