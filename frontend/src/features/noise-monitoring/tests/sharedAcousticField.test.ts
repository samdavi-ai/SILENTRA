/**
 * SILENTRA — Phase 4.2: Shared Acoustic Field & 3D Digital Twin Contract Test Suite
 * 
 * Tests the shared data contract between 2D CAD and 3D Three.js digital twin:
 * - Shared Acoustic Field contract identity and sample matrix integrity.
 * - 3D coordinate transform alignment across floor corners and center.
 * - Fast O(1) sample retrieval (getSampleFromSharedField) and boundary handling.
 * - Architectural zone filtering and validity masking.
 * - Hardware standby state enforcement.
 * - Demo synthetic source isolation.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { 
  generateSharedAcousticField, 
  getSampleFromSharedField 
} from '../engine/heatmapGenerator.ts';
import { INITIAL_ACOUSTIC_SOURCES } from '../data/demoAcousticSources.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { FLOOR_1_CAD_DATA } from '../../../data/floorLayoutL1.ts';
import { 
  world2DToScene3D, 
  scene3DToWorld2D, 
  FLOOR_DIMENSIONS 
} from '../../../utils/coordinateTransform3D.ts';

describe('Phase 4.2 — Shared Acoustic Field & 3D Digital Twin Contract', () => {

  it('1. Contract Identity: generateSharedAcousticField produces identical data consumed by 2D and 3D', () => {
    const field = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 0.25,
        opacity: 0.55,
        selectedZoneId: 'ALL',
        dataOrigin: 'ESTIMATED',
      }
    );

    assert.strictEqual(field.dimensions.widthMeters, 36.0);
    assert.strictEqual(field.dimensions.lengthMeters, 24.0);
    assert.strictEqual(field.cols, 144);
    assert.strictEqual(field.rows, 96);
    assert.strictEqual(field.sampleCount, 144 * 96);
    assert.strictEqual(field.samples.length, 144 * 96);
    assert.strictEqual(field.dataOrigin, 'ESTIMATED');
    assert.strictEqual(field.isHardwareConfigured, true);

    // Verify raster representation exists
    assert.ok(field.dataUrl, 'Data URL must be generated for visual raster');
    if (typeof document !== 'undefined') {
      assert.ok(field.canvas, 'Canvas instance must be created for Three.js texture upload');
      assert.strictEqual(field.canvas.width, 144);
      assert.strictEqual(field.canvas.height, 96);
      assert.ok(field.rasterData instanceof Uint8ClampedArray);
      assert.strictEqual(field.rasterData.length, 144 * 96 * 4);
    }

    // Verify decibel bounds
    assert.ok(field.minObservedDb >= 30.0, `minObservedDb (${field.minObservedDb}) must be >= 30.0 dB`);
    assert.ok(field.maxObservedDb <= 80.0, `maxObservedDb (${field.maxObservedDb}) must be <= 80.0 dB`);
    assert.ok(field.maxObservedDb > field.minObservedDb, 'maxObservedDb must exceed minObservedDb');
  });

  it('2. 3D Coordinate Transform Alignment: Four corners and center map bi-directionally without drift', () => {
    const { widthMeters, lengthMeters } = FLOOR_DIMENSIONS;
    assert.strictEqual(widthMeters, 36.0);
    assert.strictEqual(lengthMeters, 24.0);

    // Test cases: [worldX, worldY] -> expected [sceneX, sceneZ]
    const testCases: Array<[[number, number], [number, number]]> = [
      [[0, 0], [-18.0, 12.0]],     // South-West (Origin)
      [[36, 0], [18.0, 12.0]],     // South-East
      [[0, 24], [-18.0, -12.0]],   // North-West
      [[36, 24], [18.0, -12.0]],   // North-East
      [[18, 12], [0.0, 0.0]],      // Floor Center
    ];

    for (const [[wx, wy], [expectedSx, expectedSz]] of testCases) {
      const [sx, sy, sz] = world2DToScene3D(wx, wy, 0.025);
      
      assert.strictEqual(Math.round(sx * 100) / 100, expectedSx, `X transform mismatch for (${wx}, ${wy})`);
      assert.strictEqual(Math.round(sz * 100) / 100, expectedSz, `Z transform mismatch for (${wx}, ${wy})`);
      assert.strictEqual(sy, 0.025, '3D elevation must match heatmap mesh height');

      // Reverse transform: scene3DToWorld2D
      const reverse = scene3DToWorld2D(sx, sz);
      assert.strictEqual(Math.round(reverse.x * 100) / 100, wx, `Reverse X mismatch for scene (${sx}, ${sz})`);
      assert.strictEqual(Math.round(reverse.y * 100) / 100, wy, `Reverse Y mismatch for scene (${sx}, ${sz})`);
    }
  });

  it('3. Fast O(1) Sample Retrieval: getSampleFromSharedField queries exact spatial coordinate', () => {
    const field = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 0.25,
        opacity: 0.55,
        selectedZoneId: 'ALL',
        dataOrigin: 'ESTIMATED',
      }
    );

    // Query center of Silent Study Zone (Zone 1A: X=6.0, Y=18.0)
    const sample1A = getSampleFromSharedField(field, 6.0, 18.0);
    assert.ok(sample1A, 'Sample must exist for valid coordinates');
    assert.strictEqual(sample1A.isValid, true);
    assert.strictEqual(sample1A.zoneCode, 'ZN-01A');
    assert.strictEqual(sample1A.dataOrigin, 'ESTIMATED');
    assert.ok(sample1A.levelDb >= 30.0 && sample1A.levelDb <= 60.0);

    // Query Collaborative Zone (Zone 1C: X=28.0, Y=18.0)
    const sample1C = getSampleFromSharedField(field, 28.0, 18.0);
    assert.ok(sample1C);
    assert.strictEqual(sample1C.zoneCode, 'ZN-01C');
    assert.strictEqual(sample1C.isValid, true);
  });

  it('4. Out-of-Bounds Queries: getSampleFromSharedField strictly returns null outside 36m x 24m perimeter', () => {
    const field = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        dataOrigin: 'ESTIMATED',
      }
    );

    assert.strictEqual(getSampleFromSharedField(field, -0.5, 12.0), null, 'Negative X must return null');
    assert.strictEqual(getSampleFromSharedField(field, 36.5, 12.0), null, 'Exceeded X must return null');
    assert.strictEqual(getSampleFromSharedField(field, 18.0, -1.0), null, 'Negative Y must return null');
    assert.strictEqual(getSampleFromSharedField(field, 18.0, 24.5), null, 'Exceeded Y must return null');
  });

  it('5. Zone Masking: Filtered zone field marks non-selected zone samples as invalid with clear provenance', () => {
    // Generate field filtered strictly to Zone 1A (Silent Study Zone)
    const fieldZone1A = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        selectedZoneId: 'zone-1a',
        dataOrigin: 'ESTIMATED',
      }
    );

    // Inside Zone 1A (X=6.0, Y=18.0): Sample must be valid
    const sampleInside = getSampleFromSharedField(fieldZone1A, 6.0, 18.0);
    assert.ok(sampleInside);
    assert.strictEqual(sampleInside.isValid, true);
    assert.strictEqual(sampleInside.zoneCode, 'ZN-01A');

    // Outside Zone 1A (Zone 1C: X=28.0, Y=18.0): Sample must be marked invalid for 3D inspection
    const sampleOutside = getSampleFromSharedField(fieldZone1A, 28.0, 18.0);
    assert.ok(sampleOutside);
    assert.strictEqual(sampleOutside.isValid, false);
    assert.strictEqual(sampleOutside.sourceProvenance, 'Filtered by zone selection');
  });

  it('6. Hardware Standby Enforcement: Uncalibrated physical sensor enforces standby state in shared contract', () => {
    const fieldHw = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        dataOrigin: 'HARDWARE',
      }
    );

    assert.strictEqual(fieldHw.dataOrigin, 'HARDWARE');
    assert.strictEqual(fieldHw.isHardwareConfigured, false, 'Uncalibrated hardware cannot claim configured status');
    assert.strictEqual(fieldHw.samples.length, 0, 'No false spatial field may be generated in standby');
    assert.strictEqual(getSampleFromSharedField(fieldHw, 6.0, 18.0), null, 'Standby field query must return null');
  });

  it('7. Demo Synthetic Field: DEMO origin isolates synthetic demo sources and tags provenance', () => {
    const fieldDemo = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        dataOrigin: 'DEMO',
      }
    );

    assert.strictEqual(fieldDemo.dataOrigin, 'DEMO');
    assert.strictEqual(fieldDemo.isHardwareConfigured, true);
    assert.ok(fieldDemo.samples.length > 0);

    const sample = getSampleFromSharedField(fieldDemo, 28.0, 18.0);
    assert.ok(sample);
    assert.strictEqual(sample.dataOrigin, 'DEMO');
    assert.ok(sample.sourceProvenance.includes('Synthetic demonstration'));
  });

});
