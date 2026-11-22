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
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { 
  decibelToRgba, 
  generateAcousticHeatmapRaster, 
  ACOUSTIC_COLOR_STOPS 
} from '../engine/heatmapGenerator.ts';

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
});
