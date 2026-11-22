/**
 * SILENTRA — Unit Tests: Spatial Acoustic Propagation Engine
 * 
 * Tests for:
 * 4. Wall attenuation (Ray-wall intersection and transmission loss across CAD walls).
 * 5. Minimum distance handling in spatial 2D space.
 * 11. Hardware vs Demo vs Estimated isolation and provenance.
 * 12. Spatial numerical stability and zone containment.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { FLOOR_1_CAD_DATA } from '../../../data/floorLayoutL1.ts';
import { INITIAL_ACOUSTIC_SOURCES } from '../data/demoAcousticSources.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS, DEFAULT_WALL_ATTENUATION_CONFIG } from '../data/acousticZoneConfig.ts';
import { 
  lineSegmentsIntersect, 
  findIntersectingWalls, 
  computeRayWallAttenuation, 
  estimateSoundLevelFromSource, 
  estimateTotalSoundLevelAtPoint, 
  calculatePolygonCentroid, 
  estimateZoneAcousticReading 
} from '../engine/propagationModel.ts';
import { 
  isPointInPolygon, 
  findZoneForPoint, 
  generateFloorSamplingGrid, 
  computeSpatialAcousticGrid 
} from '../engine/acousticSampling.ts';

describe('Spatial Acoustic Propagation & Geometry Engine', () => {

  test('4. Line-segment intersection correctly identifies intersecting and non-intersecting rays', () => {
    // Intersecting horizontal and vertical segments
    // Segment A: (0, 5) -> (10, 5)
    // Segment B: (5, 0) -> (5, 10)
    assert.strictEqual(
      lineSegmentsIntersect(0, 5, 10, 5, 5, 0, 5, 10),
      true,
      'Perpendicular crossing segments must intersect'
    );

    // Parallel non-intersecting segments
    // Segment A: (0, 0) -> (10, 0)
    // Segment B: (0, 5) -> (10, 5)
    assert.strictEqual(
      lineSegmentsIntersect(0, 0, 10, 0, 0, 5, 10, 5),
      false,
      'Parallel segments must not intersect'
    );

    // Non-overlapping skew segments
    assert.strictEqual(
      lineSegmentsIntersect(0, 0, 2, 2, 5, 5, 8, 8),
      false,
      'Disjoint segments must not intersect'
    );
  });

  test('4. Ray-wall attenuation across architectural CAD walls', () => {
    // Floor 1 has an interior acoustic partition at Y=13.5 dividing Quiet Zone 1A (Y > 13.5) from South (Y < 13.5)
    // Wall w-int-q1: (0, 13.5) -> (9, 13.5), thickness 0.15, PARTITION
    const sourceInQuietZone = { x: 5.0, y: 18.0 };
    const targetInService = { x: 5.0, y: 2.0 };

    const hitWalls = findIntersectingWalls(sourceInQuietZone, targetInService, FLOOR_1_CAD_DATA.walls);
    assert.ok(hitWalls.length >= 1, 'Ray crossing from Y=18 to Y=2 at X=5 must intersect at least one partition wall');

    const partitionHit = hitWalls.find((w) => w.wallType === 'PARTITION');
    assert.ok(partitionHit, 'Must intersect a PARTITION wall');

    // Attenuation calculation
    const attenuationDb = computeRayWallAttenuation(
      sourceInQuietZone,
      targetInService,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG
    );

    // Partition wall attenuation is 16.0 dB in config
    assert.ok(attenuationDb >= 16.0, `Expected at least 16.0 dB partition attenuation, got ${attenuationDb}`);
  });

  test('4b. Multiple wall intersections and cumulative attenuation cap (maxCumulativeAttenuationDb)', () => {
    // Ray from Collaborative Pod 2 (X=32, Y=18) to Circulation Office (X=5, Y=2)
    // Crosses: Glass wall (Y=13.5), Partition wall (Y=4.5), and diagonal corridor
    const source = { x: 32.0, y: 18.0 };
    const receiver = { x: 5.0, y: 2.0 };

    const hitWalls = findIntersectingWalls(source, receiver, FLOOR_1_CAD_DATA.walls);
    assert.ok(hitWalls.length >= 2, `Ray must cross at least 2 walls, found ${hitWalls.length}`);

    // Compute cumulative attenuation
    const multiWallLoss = computeRayWallAttenuation(
      source,
      receiver,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG
    );
    assert.ok(multiWallLoss >= 26.0, `Multi-wall loss must be >= 26 dB (glass 10 + partition 16), got ${multiWallLoss}`);

    // Test cumulative attenuation cap with synthetic high-loss walls
    const syntheticWalls = [
      { id: 'w1', startX: 0, startY: 10, endX: 20, endY: 10, thickness: 0.3, wallType: 'EXTERIOR' as const },
      { id: 'w2', startX: 0, startY: 12, endX: 20, endY: 12, thickness: 0.3, wallType: 'EXTERIOR' as const },
    ];
    // Each exterior wall is 35 dB -> sum = 70 dB, but capped at maxCumulativeAttenuationDb (50.0 dB)
    const cappedLoss = computeRayWallAttenuation(
      { x: 10, y: 5 },
      { x: 10, y: 15 },
      syntheticWalls,
      DEFAULT_WALL_ATTENUATION_CONFIG
    );
    assert.strictEqual(cappedLoss, 50.0, 'Cumulative wall attenuation must be capped at 50.0 dB to account for acoustic flanking paths');
  });

  test('4c. Wall attenuation coefficients are qualified as PROVISIONAL_ASSUMPTION', () => {
    assert.strictEqual(DEFAULT_WALL_ATTENUATION_CONFIG.classification.GLASS, 'PROVISIONAL_ASSUMPTION');
    assert.strictEqual(DEFAULT_WALL_ATTENUATION_CONFIG.classification.PARTITION, 'PROVISIONAL_ASSUMPTION');
    assert.strictEqual(DEFAULT_WALL_ATTENUATION_CONFIG.classification.INTERIOR, 'PROVISIONAL_ASSUMPTION');
    assert.strictEqual(DEFAULT_WALL_ATTENUATION_CONFIG.classification.EXTERIOR, 'PROVISIONAL_ASSUMPTION');
    assert.ok(DEFAULT_WALL_ATTENUATION_CONFIG.qualificationNotes.includes('PROVISIONAL MODELING ASSUMPTIONS'));
  });

  test('5. Single source spatial estimation accounts for distance decay and barriers', () => {
    const demoCollabSource = INITIAL_ACOUSTIC_SOURCES.find((s) => s.sourceId === 'src-demo-collab-01')!;
    assert.ok(demoCollabSource, 'demoCollabSource must exist');

    // Close receiver in same zone without wall (at 2m distance)
    const nearTarget = { x: demoCollabSource.x + 2.0, y: demoCollabSource.y };
    const nearLevel = estimateSoundLevelFromSource(
      nearTarget,
      demoCollabSource,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      30.0
    );

    // Far receiver across room with intervening walls
    const farTarget = { x: 5.0, y: 18.0 }; // Across in Zone 1A
    const farLevel = estimateSoundLevelFromSource(
      farTarget,
      demoCollabSource,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      30.0
    );

    // Near level must be significantly louder than distant level across walls
    assert.ok(nearLevel > farLevel, `Near level (${nearLevel} dB) must be louder than distant wall-attenuated level (${farLevel} dB)`);

    // Total multi-source estimation combining all active sources
    const totalLevel = estimateTotalSoundLevelAtPoint(
      nearTarget,
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      DEFAULT_WALL_ATTENUATION_CONFIG,
      30.0
    );
    assert.ok(Number.isFinite(totalLevel), 'Total multi-source level must be finite');
    assert.ok(totalLevel >= nearLevel, 'Total level from multiple sources must be >= single source level');
  });

  test('11. Data origin integrity: Hardware vs Demo vs Estimated values strictly partitioned', () => {
    // 1. Hardware prototype mic
    const hwMic = INITIAL_ACOUSTIC_SOURCES.find((s) => s.dataOrigin === 'HARDWARE')!;
    assert.ok(hwMic, 'Hardware source must exist');
    assert.strictEqual(hwMic.dataOrigin, 'HARDWARE');
    assert.strictEqual(hwMic.calibrationStatus, 'UNCALIBRATED', 'Physical INMP441 must be marked UNCALIBRATED');
    assert.strictEqual(hwMic.sourceStatus, 'STANDBY');
    assert.strictEqual(hwMic.isVerifiedSpl, false, 'Uncalibrated hardware mic cannot claim verified dB SPL');
    assert.strictEqual(hwMic.pinoutVerificationStatus, 'UNVERIFIED', 'Hardware mic pinout must be marked UNVERIFIED pending bench testing');

    // 2. Demo sources
    const demoSources = INITIAL_ACOUSTIC_SOURCES.filter((s) => s.dataOrigin === 'DEMO');
    assert.strictEqual(demoSources.length, 2);
    for (const ds of demoSources) {
      assert.strictEqual(ds.dataOrigin, 'DEMO');
      assert.strictEqual(ds.calibrationStatus, 'SYNTHETIC');
    }

    // 3. Zone-estimated reading
    const zone1a = FLOOR_1_CAD_DATA.zones.find((z) => z.id === 'zone-1a')!;
    const zone1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!;
    const reading = estimateZoneAcousticReading(
      zone1a,
      'floor-1',
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      zone1aConfig
    );

    // Strict provenance check: estimated readings MUST NOT set measuredDb
    assert.strictEqual(reading.dataOrigin, 'ESTIMATED');
    assert.strictEqual(reading.calibrationStatus, 'DERIVED');
    assert.strictEqual(reading.measuredDb, null, 'Estimated reading measuredDb MUST be null');
    assert.strictEqual(reading.isVerifiedSpl, false, 'Estimated reading cannot claim verified SPL');
    assert.ok(reading.estimatedDb !== null && Number.isFinite(reading.estimatedDb), 'Estimated reading must have finite estimatedDb');
  });

  test('12. Spatial sampling and zone containment (Jordan curve point-in-polygon)', () => {
    const zone1a = FLOOR_1_CAD_DATA.zones.find((z) => z.id === 'zone-1a')!;
    const zone1c = FLOOR_1_CAD_DATA.zones.find((z) => z.id === 'zone-1c')!;

    // Point clearly inside Zone 1A (e.g. X=5.0, Y=18.0)
    assert.strictEqual(isPointInPolygon({ x: 5.0, y: 18.0 }, zone1a.polygon), true);
    assert.strictEqual(isPointInPolygon({ x: 5.0, y: 18.0 }, zone1c.polygon), false);
    const foundZone1a = findZoneForPoint({ x: 5.0, y: 18.0 }, FLOOR_1_CAD_DATA.zones);
    assert.strictEqual(foundZone1a?.id, 'zone-1a', 'findZoneForPoint must identify zone-1a');

    // Point clearly inside Zone 1C (e.g. X=25.0, Y=18.0)
    assert.strictEqual(isPointInPolygon({ x: 25.0, y: 18.0 }, zone1c.polygon), true);
    assert.strictEqual(isPointInPolygon({ x: 25.0, y: 18.0 }, zone1a.polygon), false);

    // Polygon centroid calculation
    const centroid1a = calculatePolygonCentroid(zone1a.polygon);
    assert.ok(isPointInPolygon(centroid1a, zone1a.polygon), 'Centroid of convex zone 1A must lie inside polygon');

    // Sampling grid generator: 36m x 24m with 2m resolution -> 18 x 12 = 216 points
    const grid2m = generateFloorSamplingGrid({ widthMeters: 36.0, lengthMeters: 24.0 }, 2.0);
    assert.strictEqual(grid2m.length, 216);

    // Compute spatial acoustic grid test
    const spatialGrid = computeSpatialAcousticGrid(
      FLOOR_1_CAD_DATA,
      INITIAL_ACOUSTIC_SOURCES,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      4.0 // 4m coarse grid for test speed: 9 x 6 = 54 points
    );
    assert.strictEqual(spatialGrid.length, 54);
    for (const cell of spatialGrid) {
      assert.strictEqual(cell.dataOrigin, 'ESTIMATED');
      assert.strictEqual(cell.measuredDb, null);
      assert.ok(Number.isFinite(cell.estimatedDb));
    }
  });
});
