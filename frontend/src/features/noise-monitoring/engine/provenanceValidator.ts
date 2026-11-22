/**
 * SILENTRA — Acoustic Data Provenance & Calibration Validator
 * 
 * Strict Integrity Guards:
 * - Raw uncalibrated ADC/RMS values cannot be represented as calibrated dB SPL.
 * - An uncalibrated sensor cannot set isVerifiedSpl = true.
 * - Measured and estimated decibel values are mutually exclusive.
 * - Provenance transitions between HARDWARE, DEMO, and ESTIMATED are rejected.
 * - Verified SPL status strictly requires formal calibration metadata.
 */

import { AcousticReading } from '../../../types/acoustic.ts';

export interface ProvenanceValidationResult {
  isValid: boolean;
  errors: string[];
}

/**
 * Validate an AcousticReading against strict SILENTRA domain integrity rules.
 */
export function validateReadingProvenance(reading: AcousticReading): ProvenanceValidationResult {
  const errors: string[] = [];

  // Rule 1: Mutual exclusivity between measuredDb and estimatedDb
  if (reading.measuredDb !== null && reading.estimatedDb !== null) {
    errors.push('Mutual exclusivity violation: a reading cannot have both measuredDb and estimatedDb.');
  }

  if (reading.measuredDb === null && reading.estimatedDb === null) {
    errors.push('Value missing: a reading must have either measuredDb or estimatedDb.');
  }

  // Rule 2: Decibel physical range check [0.0, 140.0]
  const val = reading.measuredDb !== null ? reading.measuredDb : reading.estimatedDb;
  if (val !== null) {
    if (!Number.isFinite(val) || val < 0.0 || val > 140.0) {
      errors.push(`Acoustic level out of physical audible range [0, 140] dB SPL: ${val}`);
    }
  }

  // Rule 3: HARDWARE readings
  if (reading.dataOrigin === 'HARDWARE') {
    if (reading.measuredDb === null) {
      errors.push('Hardware readings must provide measuredDb, never estimatedDb.');
    }
    if (reading.estimatedDb !== null) {
      errors.push('Hardware readings must have estimatedDb set to null.');
    }
    // Calibration validation
    if (reading.calibrationStatus === 'UNCALIBRATED' && reading.isVerifiedSpl) {
      errors.push('Integrity breach: uncalibrated hardware sensor cannot claim verified dB SPL status.');
    }
    if (reading.isVerifiedSpl) {
      if (reading.calibrationStatus !== 'FIELD_CALIBRATED' && reading.calibrationStatus !== 'FACTORY') {
        errors.push(`Verified dB SPL status requires FIELD_CALIBRATED or FACTORY status; received ${reading.calibrationStatus}`);
      }
      if (!reading.calibrationMetadata || !Number.isFinite(reading.calibrationMetadata.rawAdcOffsetDb)) {
        errors.push('Verified dB SPL status requires calibrationMetadata with a finite rawAdcOffsetDb.');
      }
    }
  }

  // Rule 4: ESTIMATED readings
  if (reading.dataOrigin === 'ESTIMATED') {
    if (reading.estimatedDb === null) {
      errors.push('Estimated readings must provide estimatedDb, never measuredDb.');
    }
    if (reading.measuredDb !== null) {
      errors.push('Estimated readings must have measuredDb set to null.');
    }
    if (reading.calibrationStatus !== 'DERIVED') {
      errors.push(`Estimated readings must have calibrationStatus DERIVED; received ${reading.calibrationStatus}`);
    }
    if (reading.isVerifiedSpl) {
      errors.push('Model-estimated propagation readings cannot claim verified dB SPL status.');
    }
  }

  // Rule 5: DEMO readings
  if (reading.dataOrigin === 'DEMO') {
    if (reading.calibrationStatus !== 'SYNTHETIC') {
      errors.push(`Demo readings must have calibrationStatus SYNTHETIC; received ${reading.calibrationStatus}`);
    }
    if (reading.isVerifiedSpl) {
      errors.push('Demo readings cannot claim verified dB SPL status.');
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}
