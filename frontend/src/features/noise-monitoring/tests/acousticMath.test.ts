/**
 * SILENTRA — Unit Tests: Acoustic Mathematics & Stability
 * 
 * Tests for:
 * 1. Free-field distance attenuation (Inverse-Square Law).
 * 2. Doubling distance behavior (-6.02 dB per doubling).
 * 3. Logarithmic source combination (Log-Sum-Exp).
 * 4. Wall attenuation (Transmission loss & floor clamping).
 * 5. Minimum distance handling (Near-field clamp).
 * 6. Invalid input handling (NaN, negative distance, Infinity).
 * 12. Numerical stability (High/low levels, empty sources).
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { 
  calculateDistance, 
  freeFieldAttenuation, 
  combineAcousticSources, 
  applyWallTransmissionLoss, 
  validateAcousticInput, 
  roundAcousticDb 
} from '../engine/acousticMath.ts';

describe('Acoustic Mathematics & Stability Engine', () => {

  test('1. Free-field distance attenuation obeys Inverse-Square Law: L2 = L1 - 20*log10(r2/r1)', () => {
    const referenceDb = 80.0;
    const refDistance = 1.0;

    // At reference distance 1.0m, level should equal referenceDb
    const levelAt1m = freeFieldAttenuation(referenceDb, 1.0, refDistance);
    assert.strictEqual(levelAt1m, 80.0);

    // At 10m: L2 = 80 - 20*log10(10/1) = 80 - 20 = 60.0 dB
    const levelAt10m = freeFieldAttenuation(referenceDb, 10.0, refDistance);
    assert.strictEqual(levelAt10m, 60.0);

    // At 100m: L2 = 80 - 20*log10(100/1) = 80 - 40 = 40.0 dB
    const levelAt100m = freeFieldAttenuation(referenceDb, 100.0, refDistance);
    assert.strictEqual(levelAt100m, 40.0);
  });

  test('2. Doubling distance produces ~6.02 dB attenuation', () => {
    const refDb = 75.0;

    // 1m -> 2m (1 doubling): drop should be 20*log10(2) = 6.0206 dB
    const l1 = freeFieldAttenuation(refDb, 1.0, 1.0);
    const l2 = freeFieldAttenuation(refDb, 2.0, 1.0);
    const drop1 = Math.round((l1 - l2) * 100) / 100;
    assert.strictEqual(drop1, 6.02, `Expected 6.02 dB drop on 1m -> 2m doubling, got ${drop1}`);

    // 2m -> 4m (next doubling): drop should also be 6.02 dB
    const l4 = freeFieldAttenuation(refDb, 4.0, 1.0);
    const drop2 = Math.round((l2 - l4) * 100) / 100;
    assert.strictEqual(drop2, 6.02, `Expected 6.02 dB drop on 2m -> 4m doubling, got ${drop2}`);

    // 5m -> 10m (doubling from 5m): drop should also be 6.02 dB
    const l5 = freeFieldAttenuation(refDb, 5.0, 1.0);
    const l10 = freeFieldAttenuation(refDb, 10.0, 1.0);
    const drop5to10 = Math.round((l5 - l10) * 100) / 100;
    assert.strictEqual(drop5to10, 6.02, `Expected 6.02 dB drop on 5m -> 10m doubling, got ${drop5to10}`);
  });

  test('3. Logarithmic source combination (Energetic Log-Sum-Exp)', () => {
    // Two equal 60.0 dB sources: 10*log10(10^6 + 10^6) = 60 + 10*log10(2) = 63.01 dB
    const twoSources = combineAcousticSources([60.0, 60.0], 30.0);
    assert.strictEqual(twoSources, 63.01);

    // Four equal 50.0 dB sources: 50 + 10*log10(4) = 56.02 dB
    const fourSources = combineAcousticSources([50.0, 50.0, 50.0, 50.0], 30.0);
    assert.strictEqual(fourSources, 56.02);

    // Strongly dominant source (70.0 dB vs 45.0 dB): louder source dominates
    // 10*log10(10^7 + 10^4.5) = 70.0136... dB -> rounded to 70.01 dB
    const dominant = combineAcousticSources([70.0, 45.0], 30.0);
    assert.strictEqual(dominant, 70.01);

    // Empty sources returns ambient floor
    const emptyResult = combineAcousticSources([], 35.0);
    assert.strictEqual(emptyResult, 35.0);
  });

  test('4. Wall attenuation (Transmission Loss subtraction)', () => {
    // 70 dB incident sound with 16 dB partition wall loss -> 54 dB
    const attenuated = applyWallTransmissionLoss(70.0, 16.0, 30.0);
    assert.strictEqual(attenuated, 54.0);

    // High attenuation (45 dB on 60 dB sound with 30 dB ambient floor) -> clamped to floor 30.0 dB
    const clampedToFloor = applyWallTransmissionLoss(60.0, 45.0, 30.0);
    assert.strictEqual(clampedToFloor, 30.0);

    // Zero wall attenuation preserves level
    const zeroLoss = applyWallTransmissionLoss(65.0, 0.0, 30.0);
    assert.strictEqual(zeroLoss, 65.0);
  });

  test('5. Minimum distance handling (Near-field clamp prevents singularity)', () => {
    const refDb = 80.0;
    const minDistance = 0.5;

    // At 0.0m distance, near-field clamp applies at minDistance (0.5m)
    // L2 = 80 - 20*log10(0.5/1.0) = 80 - (-6.02) = 86.02 dB
    const levelAt0m = freeFieldAttenuation(refDb, 0.0, 1.0, minDistance);
    assert.strictEqual(levelAt0m, 86.02);

    // At 0.2m (inside near-field zone < 0.5m), clamp should also evaluate at 0.5m (86.02 dB)
    const levelAtClose = freeFieldAttenuation(refDb, 0.2, 1.0, minDistance);
    assert.strictEqual(levelAtClose, 86.02);

    // Finite output guaranteed
    assert.ok(Number.isFinite(levelAt0m));
  });

  test('6. Invalid input handling & boundary validation', () => {
    // calculateDistance throws on non-finite input
    assert.throws(() => calculateDistance(NaN, 0, 1, 1), TypeError);
    assert.throws(() => calculateDistance(0, Infinity, 1, 1), TypeError);

    // freeFieldAttenuation throws on non-finite referenceDb or negative distance
    assert.throws(() => freeFieldAttenuation(NaN, 5.0), TypeError);
    assert.throws(() => freeFieldAttenuation(60.0, -1.0), TypeError);

    // applyWallTransmissionLoss throws on non-finite initialLevelDb
    assert.throws(() => applyWallTransmissionLoss(NaN, 10.0), TypeError);

    // validateAcousticInput checks realistic audible range [0, 140]
    assert.strictEqual(validateAcousticInput(55.0), true);
    assert.strictEqual(validateAcousticInput(0.0), true);
    assert.strictEqual(validateAcousticInput(140.0), true);
    assert.strictEqual(validateAcousticInput(-5.0), false);
    assert.strictEqual(validateAcousticInput(145.0), false);
    assert.strictEqual(validateAcousticInput(NaN), false);
    assert.strictEqual(validateAcousticInput(Infinity), false);
  });

  test('12. Numerical stability across extreme dynamic ranges', () => {
    // Extreme high levels: 130 dB + 130 dB without NaN or overflow
    const extremeHigh = combineAcousticSources([130.0, 130.0], 30.0);
    assert.strictEqual(extremeHigh, 133.01);
    assert.ok(Number.isFinite(extremeHigh));

    // Large difference between quiet and loud: 120 dB + 20 dB
    const wideRange = combineAcousticSources([120.0, 20.0], 25.0);
    assert.strictEqual(wideRange, 120.0);

    // Multiple sources array with invalid items safely filtered
    const noisyArray = combineAcousticSources([60.0, NaN, -10.0, 60.0], 30.0);
    assert.strictEqual(noisyArray, 63.01);

    // Decimal rounding helper
    assert.strictEqual(roundAcousticDb(55.5555, 1), 55.6);
    assert.strictEqual(roundAcousticDb(55.5555, 2), 55.56);
  });
});
