/**
 * SILENTRA — Acoustic Intelligence Data Model
 * 
 * Strict Domain & Data Integrity:
 * - HARDWARE: Only actual verified physical sensor readings (e.g. INMP441 on ESP32 DevKit V1).
 * - DEMO: Simulated acoustic values.
 * - ESTIMATED: Values produced by spatial acoustic propagation model.
 * - Measured and estimated values are NEVER mixed.
 * - Uncalibrated sensors are explicitly flagged as UNCALIBRATED.
 */

import { WallType } from './spatial.ts';

export type CalibrationStatus = 
  | 'UNCALIBRATED' 
  | 'FACTORY' 
  | 'FIELD_CALIBRATED' 
  | 'SYNTHETIC' 
  | 'DERIVED';

export type AcousticSourceStatus = 
  | 'ACTIVE' 
  | 'STANDBY' 
  | 'FAULT' 
  | 'OFFLINE';

export type AcousticDataOrigin = 
  | 'HARDWARE' 
  | 'DEMO' 
  | 'ESTIMATED';

export type AlertLevel = 
  | 'WARNING' 
  | 'CRITICAL';

export type AlertAcknowledgementStatus = 
  | 'UNACKNOWLEDGED' 
  | 'ACKNOWLEDGED' 
  | 'RESOLVED';

/**
 * Physical or simulated acoustic emitter or measurement point
 */
export interface AcousticSource {
  sourceId: string;
  floorId: string;
  zoneId: string;
  x: number; // World X in metric meters from floor origin
  y: number; // World Y in metric meters from floor origin
  measurementLevelDb: number; // Reference Sound Pressure Level in dB SPL (at reference distance, typically 1.0m)
  measurementTimestamp: string; // ISO 8601 string
  dataOrigin: 'HARDWARE' | 'DEMO';
  calibrationStatus: CalibrationStatus;
  sourceStatus: AcousticSourceStatus;
  referenceDistanceMeters?: number; // Distance at which measurementLevelDb was established (default: 1.0m)
  label?: string;
  description?: string;
}

/**
 * Discrete point or spatial acoustic reading.
 * Strict Integrity Rule: measuredDb and estimatedDb are mutually exclusive.
 * Physical hardware readings have measuredDb != null and estimatedDb == null.
 * Propagated model outputs have estimatedDb != null and measuredDb == null.
 */
export interface AcousticReading {
  readingId: string;
  sourceId: string | null; // null if spatial synthesis or zone-aggregated
  floorId: string;
  zoneId: string;
  x: number; // World coordinate in meters
  y: number; // World coordinate in meters
  measuredDb: number | null; // Strictly null for estimated readings
  estimatedDb: number | null; // Strictly null for direct physical measurements
  timestamp: string; // ISO 8601 string
  dataOrigin: AcousticDataOrigin;
  calibrationStatus: CalibrationStatus;
  confidence?: number; // 0.0 to 1.0 confidence score
  notes?: string;
}

/**
 * Wall sound transmission loss configuration by wall type
 */
export interface WallAttenuationConfiguration {
  defaultAttenuationDb: number;
  byWallType: Record<WallType, number>;
  maxCumulativeAttenuationDb?: number; // Maximum transmission loss before flanking paths dominate (default: 50.0 dB)
}

/**
 * Zone-specific acoustic thresholds and policy
 */
export interface AcousticZoneConfiguration {
  zoneId: string;
  zoneCode: string;
  warningThresholdDb: number;
  criticalThresholdDb: number;
  requiredExceedanceDurationMs: number;
  ambientNoiseFloorDb: number;
  wallAttenuationConfiguration: WallAttenuationConfiguration;
}

/**
 * Acoustic violation alert with full provenance and duration tracking
 */
export interface AcousticAlert {
  alertId: string;
  zoneId: string;
  zoneCode: string;
  alertLevel: AlertLevel;
  thresholdDb: number;
  observedDb: number;
  startTimestamp: string; // ISO 8601 string
  durationMs: number;
  dataOrigin: AcousticDataOrigin;
  acknowledgementStatus: AlertAcknowledgementStatus;
  acknowledgedAt?: string;
  resolvedAt?: string;
  notes?: string;
}
