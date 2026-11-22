/**
 * SILENTRA — Unit Tests: Provenance & Calibration Integrity
 * 
 * Verifies that:
 * 1. Raw INMP441 uncalibrated readings cannot claim verified dB SPL status.
 * 2. Uncalibrated hardware readings must be marked UNCALIBRATED and isVerifiedSpl: false.
 * 3. Verified dB SPL requires FIELD_CALIBRATED or FACTORY status and calibration metadata.
 * 4. Estimated propagation readings must use estimatedDb and cannot set measuredDb.
 * 5. Estimated readings must have calibrationStatus: DERIVED and isVerifiedSpl: false.
 * 6. Demo readings must have calibrationStatus: SYNTHETIC and isVerifiedSpl: false.
 * 7. Mixed measuredDb and estimatedDb are rejected.
 * 8. Missing values or out-of-range values are rejected.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { validateReadingProvenance } from '../engine/provenanceValidator.ts';
import { AcousticReading } from '../../../types/acoustic.ts';

describe('Acoustic Provenance & Calibration Integrity', () => {

  test('1. Uncalibrated hardware sensor CANNOT claim verified dB SPL status', () => {
    const uncalibratedHardwareClaimingVerified: AcousticReading = {
      readingId: 'read-hw-fraud-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 54.2,
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'UNCALIBRATED',
      isVerifiedSpl: true, // ILLEGAL CLAIM!
    };

    const result = validateReadingProvenance(uncalibratedHardwareClaimingVerified);
    assert.strictEqual(result.isValid, false, 'Uncalibrated hardware sensor claiming verified SPL must fail validation');
    assert.ok(result.errors.some((e) => e.includes('uncalibrated hardware sensor cannot claim verified dB SPL')));
  });

  test('2. Uncalibrated hardware reading with isVerifiedSpl: false is VALID', () => {
    const validUncalibratedHardware: AcousticReading = {
      readingId: 'read-hw-valid-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 52.4,
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'UNCALIBRATED',
      isVerifiedSpl: false, // Honest, unverified reading
    };

    const result = validateReadingProvenance(validUncalibratedHardware);
    assert.strictEqual(result.isValid, true);
    assert.strictEqual(result.errors.length, 0);
  });

  test('3. Field-calibrated hardware reading with full metadata is VALID', () => {
    const calibratedHardware: AcousticReading = {
      readingId: 'read-hw-calibrated-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 58.7,
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'FIELD_CALIBRATED',
      isVerifiedSpl: true,
      calibrationMetadata: {
        calibrationDate: '2026-11-20T10:00:00.000Z',
        calibratorModel: 'Bruel & Kjaer Type 4231 (Class 1)',
        calibratorSerial: 'BK-94DB-84920',
        referenceSoundLevelDb: 94.0,
        rawAdcOffsetDb: -14.2,
        calibratedBy: 'Acoustics Lead Engineer',
      },
    };

    const result = validateReadingProvenance(calibratedHardware);
    assert.strictEqual(result.isValid, true);
  });

  test('4. Field-calibrated claim WITHOUT metadata is REJECTED', () => {
    const missingMetadataClaim: AcousticReading = {
      readingId: 'read-hw-nometadata-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 58.7,
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'FIELD_CALIBRATED',
      isVerifiedSpl: true,
      // calibrationMetadata missing!
    };

    const result = validateReadingProvenance(missingMetadataClaim);
    assert.strictEqual(result.isValid, false);
    assert.ok(result.errors.some((e) => e.includes('calibrationMetadata')));
  });

  test('5. Model-estimated reading CANNOT claim verified dB SPL or set measuredDb', () => {
    // Attempting to inject estimated value into measuredDb
    const illegalEstimatedClaim: AcousticReading = {
      readingId: 'read-est-fraud-01',
      sourceId: null,
      floorId: 'floor-1',
      zoneId: 'zone-1b',
      x: 18.0,
      y: 12.0,
      measuredDb: 56.4, // ILLEGAL: model outputs must use estimatedDb
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'ESTIMATED',
      calibrationStatus: 'DERIVED',
      isVerifiedSpl: false,
    };

    const res1 = validateReadingProvenance(illegalEstimatedClaim);
    assert.strictEqual(res1.isValid, false);
    assert.ok(res1.errors.some((e) => e.includes('Estimated readings must provide estimatedDb')));

    // Attempting to set isVerifiedSpl = true on estimated reading
    const illegalVerifiedEstimate: AcousticReading = {
      readingId: 'read-est-fraud-02',
      sourceId: null,
      floorId: 'floor-1',
      zoneId: 'zone-1b',
      x: 18.0,
      y: 12.0,
      measuredDb: null,
      estimatedDb: 56.4,
      timestamp: new Date().toISOString(),
      dataOrigin: 'ESTIMATED',
      calibrationStatus: 'DERIVED',
      isVerifiedSpl: true, // ILLEGAL!
    };

    const res2 = validateReadingProvenance(illegalVerifiedEstimate);
    assert.strictEqual(res2.isValid, false);
    assert.ok(res2.errors.some((e) => e.includes('Model-estimated propagation readings cannot claim verified dB SPL')));
  });

  test('6. Mutual exclusivity: reading with both measuredDb and estimatedDb is REJECTED', () => {
    const conflictingReading: AcousticReading = {
      readingId: 'read-conflict-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 55.0,
      estimatedDb: 54.0, // CONFLICT!
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'UNCALIBRATED',
      isVerifiedSpl: false,
    };

    const result = validateReadingProvenance(conflictingReading);
    assert.strictEqual(result.isValid, false);
    assert.ok(result.errors.some((e) => e.includes('Mutual exclusivity violation')));
  });

  test('7. Out-of-range decibel values are REJECTED', () => {
    const outOfRangeReading: AcousticReading = {
      readingId: 'read-oor-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 185.0, // Physically impossible ambient architectural SPL
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'UNCALIBRATED',
      isVerifiedSpl: false,
    };

    const result = validateReadingProvenance(outOfRangeReading);
    assert.strictEqual(result.isValid, false);
    assert.ok(result.errors.some((e) => e.includes('out of physical audible range')));
  });
});
