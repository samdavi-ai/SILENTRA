/**
 * SILENTRA — Zone Acoustic Configuration & Threshold Registry
 * 
 * Configurable Initial Project Values (as specified in SILENTRA specifications):
 * - ZN-01A (Quiet Study Carrels): Warning 55 dB (Recovery: 52 dB), Critical 60 dB (Recovery: 58 dB)
 * - ZN-01B (Central Stacks & Reference Desks): Warning 62 dB (Recovery: 59 dB), Critical 67 dB (Recovery: 65 dB)
 * - ZN-01C (Collaborative Study Pods): Warning 68 dB (Recovery: 65 dB), Critical 73 dB (Recovery: 71 dB)
 * 
 * Wall Sound Transmission Loss (Sound Reduction Index Rw):
 * - Glass partition: 10.0 dB
 * - Interior acoustic partition: 16.0 dB
 * - Concrete exterior wall: 35.0 dB
 * - Interior solid partition: 18.0 dB
 * - Flanking limit: 50.0 dB (maximum indirect sound path attenuation)
 * 
 * AESTHETIC / SCIENTIFIC QUALIFICATION:
 * All wall attenuation values are strictly PROVISIONAL_ASSUMPTION. They represent uncalibrated
 * engineering estimates based on typical architectural literature values and have NOT been
 * experimentally verified through in-situ acoustic impulse or sound transmission tests.
 */

import { AcousticZoneConfiguration, WallAttenuationConfiguration } from '../../../types/acoustic.ts';

export const DEFAULT_WALL_ATTENUATION_CONFIG: WallAttenuationConfiguration = {
  defaultAttenuationDb: 15.0,
  maxCumulativeAttenuationDb: 50.0,
  byWallType: {
    GLASS: 10.0,
    PARTITION: 16.0,
    EXTERIOR: 35.0,
    INTERIOR: 18.0,
  },
  classification: {
    GLASS: 'PROVISIONAL_ASSUMPTION',
    PARTITION: 'PROVISIONAL_ASSUMPTION',
    EXTERIOR: 'PROVISIONAL_ASSUMPTION',
    INTERIOR: 'PROVISIONAL_ASSUMPTION',
  },
  qualificationNotes: 'PROVISIONAL MODELING ASSUMPTIONS: Coefficients represent uncalibrated engineering estimates based on typical architectural literature values (ASTM E90/ISO 10140 reference archetypes adjusted for open library flanking paths). They have NOT been experimentally verified through in-situ acoustic impulse or sound transmission suite measurements.',
};

export const INITIAL_ZONE_ACOUSTIC_CONFIGS: Record<string, AcousticZoneConfiguration> = {
  'zone-1a': {
    zoneId: 'zone-1a',
    zoneCode: 'ZN-01A',
    warningThresholdDb: 55.0,
    warningRecoveryThresholdDb: 52.0, // 3 dB hysteresis deadband
    criticalThresholdDb: 60.0,
    criticalRecoveryThresholdDb: 58.0, // 2 dB hysteresis deadband
    requiredExceedanceDurationMs: 3000, // 3 seconds continuous exceedance required
    requiredRecoveryDurationMs: 2000, // 2 seconds continuous quiet required to resolve
    ambientNoiseFloorDb: 32.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  },
  'zone-1b': {
    zoneId: 'zone-1b',
    zoneCode: 'ZN-01B',
    warningThresholdDb: 62.0,
    warningRecoveryThresholdDb: 59.0, // 3 dB hysteresis deadband
    criticalThresholdDb: 67.0,
    criticalRecoveryThresholdDb: 65.0, // 2 dB hysteresis deadband
    requiredExceedanceDurationMs: 5000, // 5 seconds continuous exceedance required
    requiredRecoveryDurationMs: 3000, // 3 seconds continuous quiet required to resolve
    ambientNoiseFloorDb: 38.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  },
  'zone-1c': {
    zoneId: 'zone-1c',
    zoneCode: 'ZN-01C',
    warningThresholdDb: 68.0,
    warningRecoveryThresholdDb: 65.0, // 3 dB hysteresis deadband
    criticalThresholdDb: 73.0,
    criticalRecoveryThresholdDb: 71.0, // 2 dB hysteresis deadband
    requiredExceedanceDurationMs: 8000, // 8 seconds continuous exceedance required
    requiredRecoveryDurationMs: 4000, // 4 seconds continuous quiet required to resolve
    ambientNoiseFloorDb: 42.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  },
};

/**
 * Retrieve acoustic configuration for a given zone ID.
 * Returns default conservative fallback if zone ID is unconfigured.
 */
export function getZoneAcousticConfig(zoneId: string): AcousticZoneConfiguration {
  const existing = INITIAL_ZONE_ACOUSTIC_CONFIGS[zoneId];
  if (existing) {
    return existing;
  }
  return {
    zoneId,
    zoneCode: zoneId.toUpperCase(),
    warningThresholdDb: 60.0,
    warningRecoveryThresholdDb: 57.0,
    criticalThresholdDb: 65.0,
    criticalRecoveryThresholdDb: 63.0,
    requiredExceedanceDurationMs: 5000,
    requiredRecoveryDurationMs: 3000,
    ambientNoiseFloorDb: 35.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  };
}
