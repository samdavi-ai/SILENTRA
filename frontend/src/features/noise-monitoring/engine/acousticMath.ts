/**
 * SILENTRA — Acoustic Mathematical Modeling Utilities
 * 
 * Approximate Indoor Acoustic Propagation & Sound Level Mathematics:
 * - Free-field point-source logarithmic distance attenuation (Inverse-Square Law).
 * - Energetic logarithmic source combination (Log-Sum-Exp).
 * - Numerical stability guards against overflow, underflow, and singularity at r -> 0.
 * - Validation of inputs and boundary values.
 * 
 * DISCLAIMER:
 * This is an engineering approximation of indoor acoustic decay for facility
 * monitoring and visualization, not a certified boundary-element wave simulator.
 */

/**
 * Euclidean distance in meters between two 2D points.
 */
export function calculateDistance(x1: number, y1: number, x2: number, y2: number): number {
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
    throw new TypeError(`calculateDistance: all coordinates must be finite numbers. Received (${x1}, ${y1}) and (${x2}, ${y2})`);
  }
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Validate that a decibel value represents a physically plausible Sound Pressure Level (SPL).
 * SILENTRA operates across the audible architectural range: 0.0 dB (threshold of hearing) to 140.0 dB (threshold of pain).
 */
export function validateAcousticInput(db: number): boolean {
  return Number.isFinite(db) && db >= 0.0 && db <= 140.0;
}

/**
 * Round a decibel value to a deterministic decimal precision.
 */
export function roundAcousticDb(db: number, decimals: number = 1): number {
  if (!Number.isFinite(db)) return 0.0;
  const factor = Math.pow(10, decimals);
  return Math.round(db * factor) / factor;
}

/**
 * Point Source Free-Field Distance Attenuation:
 * 
 * L2 = L1 - 20 * log10(r2 / r1)
 * 
 * Parameters:
 * - referenceDb (L1): Sound pressure level in dB at reference distance r1.
 * - distanceMeters (r2): Target distance from source in meters.
 * - referenceDistanceMeters (r1): Reference distance in meters (default: 1.0m).
 * - minDistanceMeters (r_min): Near-field clamp distance to prevent singularity at r -> 0 (default: 0.5m).
 * 
 * Properties:
 * - Doubling distance (r2 = 2 * r1) produces: 20 * log10(2) = 6.0206 dB attenuation.
 * - Clamped at near-field boundary minDistanceMeters.
 */
export function freeFieldAttenuation(
  referenceDb: number,
  distanceMeters: number,
  referenceDistanceMeters: number = 1.0,
  minDistanceMeters: number = 0.5
): number {
  if (!Number.isFinite(referenceDb)) {
    throw new TypeError(`freeFieldAttenuation: referenceDb must be a finite number. Received: ${referenceDb}`);
  }
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new TypeError(`freeFieldAttenuation: distanceMeters must be a non-negative finite number. Received: ${distanceMeters}`);
  }

  const validRefDb = Math.max(0.0, Math.min(140.0, referenceDb));
  const validRefDist = Math.max(0.05, referenceDistanceMeters);
  const effectiveMinDist = Math.max(0.05, minDistanceMeters);

  // Near-field clamp: sound pressure level does not tend to infinity as distance approaches 0
  const effectiveDistance = Math.max(distanceMeters, effectiveMinDist);

  const geometricDecayDb = 20.0 * Math.log10(effectiveDistance / validRefDist);
  const estimatedLevelDb = validRefDb - geometricDecayDb;

  return roundAcousticDb(estimatedLevelDb, 2);
}

/**
 * Logarithmic Energetic Combination of Uncorrelated Sound Sources:
 * 
 * L_total = 10 * log10( SUM( 10^(L_i / 10) ) )
 * 
 * Numerical Stability:
 * Uses the Log-Sum-Exp transformation to prevent IEEE-754 floating-point overflow
 * or underflow when aggregating widely divergent sound levels:
 * 
 * Let M = max(L_1, L_2, ..., L_N)
 * L_total = M + 10 * log10( SUM( 10^((L_i - M) / 10) ) )
 * 
 * Properties:
 * - Two equal sources (e.g. 60 dB + 60 dB): 60 + 10 * log10(2) = 63.01 dB.
 * - Single dominant source (e.g. 70 dB + 45 dB): 70.01 dB (dominant source dominates).
 * - Empty source set returns ambientFloorDb.
 */
export function combineAcousticSources(
  levelsDb: number[],
  ambientFloorDb: number = 30.0
): number {
  const validAmbient = Number.isFinite(ambientFloorDb) ? Math.max(0.0, ambientFloorDb) : 30.0;

  // Filter valid finite levels
  const validLevels = levelsDb.filter((lvl) => Number.isFinite(lvl) && lvl >= 0.0);

  if (validLevels.length === 0) {
    return roundAcousticDb(validAmbient, 2);
  }

  // Find maximum level for Log-Sum-Exp normalization
  const maxLevel = Math.max(...validLevels);

  let energySumNormalized = 0.0;
  for (const lvl of validLevels) {
    energySumNormalized += Math.pow(10.0, (lvl - maxLevel) / 10.0);
  }

  if (energySumNormalized <= 0.0 || !Number.isFinite(energySumNormalized)) {
    return roundAcousticDb(validAmbient, 2);
  }

  const combinedDb = maxLevel + 10.0 * Math.log10(energySumNormalized);
  const boundedDb = Math.max(validAmbient, Math.min(140.0, combinedDb));

  return roundAcousticDb(boundedDb, 2);
}

/**
 * Apply wall transmission loss (attenuation in dB) to an incident sound wave.
 * Clamps result to the ambient noise floor to avoid unphysical silent vacuums.
 */
export function applyWallTransmissionLoss(
  initialLevelDb: number,
  totalAttenuationDb: number,
  ambientFloorDb: number = 30.0
): number {
  if (!Number.isFinite(initialLevelDb)) {
    throw new TypeError(`applyWallTransmissionLoss: initialLevelDb must be finite. Received: ${initialLevelDb}`);
  }
  const validAttenuation = Number.isFinite(totalAttenuationDb) ? Math.max(0.0, totalAttenuationDb) : 0.0;
  const validAmbient = Number.isFinite(ambientFloorDb) ? Math.max(0.0, ambientFloorDb) : 30.0;

  const result = Math.max(validAmbient, initialLevelDb - validAttenuation);
  return roundAcousticDb(result, 2);
}
