/**
 * SILENTRA — Zone Acoustic Configuration & Threshold Registry
 * 
 * Configurable Initial Project Values (as specified in SILENTRA specifications):
 * - ZN-01A (Quiet Study Carrels): Warning 55 dB, Critical 60 dB
 * - ZN-01B (Central Stacks & Reference Desks): Warning 62 dB, Critical 67 dB
 * - ZN-01C (Collaborative Study Pods): Warning 68 dB, Critical 73 dB
 * 
 * Wall Transmission Loss (Sound Reduction Index Rw approximation):
 * - Glass partition: 10.0 dB
 * - Interior acoustic partition: 16.0 dB
 * - Concrete exterior wall: 35.0 dB
 * - Interior solid partition: 18.0 dB
 * - Flanking limit: 50.0 dB (maximum indirect sound path attenuation)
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
};

export const INITIAL_ZONE_ACOUSTIC_CONFIGS: Record<string, AcousticZoneConfiguration> = {
  'zone-1a': {
    zoneId: 'zone-1a',
    zoneCode: 'ZN-01A',
    warningThresholdDb: 55.0,
    criticalThresholdDb: 60.0,
    requiredExceedanceDurationMs: 3000, // 3 seconds continuous exceedance required
    ambientNoiseFloorDb: 32.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  },
  'zone-1b': {
    zoneId: 'zone-1b',
    zoneCode: 'ZN-01B',
    warningThresholdDb: 62.0,
    criticalThresholdDb: 67.0,
    requiredExceedanceDurationMs: 5000, // 5 seconds continuous exceedance required
    ambientNoiseFloorDb: 38.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  },
  'zone-1c': {
    zoneId: 'zone-1c',
    zoneCode: 'ZN-01C',
    warningThresholdDb: 68.0,
    criticalThresholdDb: 73.0,
    requiredExceedanceDurationMs: 8000, // 8 seconds continuous exceedance required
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
    criticalThresholdDb: 65.0,
    requiredExceedanceDurationMs: 5000,
    ambientNoiseFloorDb: 35.0,
    wallAttenuationConfiguration: { ...DEFAULT_WALL_ATTENUATION_CONFIG },
  };
}
