/**
 * SILENTRA — Acoustic Intelligence Data Model
 * 
 * Strict Domain & Data Integrity:
 * - HARDWARE: Only actual verified physical sensor readings (e.g. INMP441 on ESP32 DevKit V1).
 * - DEMO: Simulated acoustic values.
 * - ESTIMATED: Values produced by spatial acoustic propagation model.
 * - Measured and estimated values are NEVER mixed.
 * - Uncalibrated sensors are explicitly flagged as UNCALIBRATED.
 * - Wall attenuation coefficients are qualified by source (PROVISIONAL until calibrated).
 * - Alerts implement dual-threshold hysteresis (trigger + recovery) to eliminate chattering.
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

export type AlertSeverity =
  | 'WARNING'
  | 'CRITICAL';

export type AlertLifecycleStatus =
  | 'NORMAL'
  | 'WARNING'
  | 'CRITICAL'
  | 'ACKNOWLEDGED'
  | 'ESCALATED'
  | 'DE_ESCALATED'
  | 'RESOLVED';

export type AlertAcknowledgementStatus =
  | 'UNACKNOWLEDGED'
  | 'ACKNOWLEDGED'
  | 'RESOLVED';

export type AttenuationSourceClassification =
  | 'MEASURED'
  | 'MANUFACTURER_SPECIFIED'
  | 'LITERATURE_DERIVED'
  | 'PROVISIONAL_ASSUMPTION';

/**
 * Calibration metadata required before any reading can claim calibrated dB SPL status.
 */
export interface CalibrationMetadata {
  calibrationDate?: string;
  calibratorModel?: string; // e.g. "Class 1 Acoustic Calibrator (94.0 dB @ 1 kHz)"
  calibratorSerial?: string;
  referenceSoundLevelDb?: number; // Reference SPL level (e.g. 94.0 dB)
  rawAdcOffsetDb?: number; // Sensitivity offset calibrated in dB
  calibratedBy?: string;
}

/**
 * Structured acoustic measurement provenance details.
 */
export interface AcousticMeasurementProvenance {
  dataOrigin: AcousticDataOrigin;
  calibrationStatus: CalibrationStatus;
  isVerifiedSpl: boolean;
  confidence?: number;
  sourceId: string | null;
  rawSensorDetails?: string;
  calibrationMetadata?: CalibrationMetadata;
}

/**
 * Physical or simulated acoustic emitter or measurement point
 */
export interface AcousticSource {
  sourceId: string;
  floorId: string;
  zoneId: string;
  x: number; // World X in metric meters from floor origin
  y: number; // World Y in metric meters from floor origin
  measurementLevelDb: number; // Reference Sound Pressure Level in dB (at reference distance, typically 1.0m)
  measurementTimestamp: string; // ISO 8601 string
  dataOrigin: 'HARDWARE' | 'DEMO';
  calibrationStatus: CalibrationStatus;
  sourceStatus: AcousticSourceStatus;
  isVerifiedSpl?: boolean; // Strictly false if UNCALIBRATED or SYNTHETIC
  calibrationMetadata?: CalibrationMetadata;
  referenceDistanceMeters?: number; // Distance at which measurementLevelDb was established (default: 1.0m)
  label?: string;
  description?: string;
  pinoutVerificationStatus?: 'VERIFIED' | 'UNVERIFIED'; // Documented wiring verification status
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
  isVerifiedSpl: boolean; // Strictly false if UNCALIBRATED, SYNTHETIC, or DERIVED
  calibrationMetadata?: CalibrationMetadata;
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
  classification: Record<WallType, AttenuationSourceClassification>;
  qualificationNotes: string;
}

/**
 * Zone-specific acoustic thresholds and hysteresis policy
 */
export interface AcousticZoneConfiguration {
  zoneId: string;
  zoneCode: string;
  warningThresholdDb: number; // Warning Trigger Threshold (e.g. 55.0 dB)
  warningRecoveryThresholdDb: number; // Warning Recovery Threshold (e.g. 52.0 dB) - must drop below this to clear
  criticalThresholdDb: number; // Critical Trigger Threshold (e.g. 60.0 dB)
  criticalRecoveryThresholdDb: number; // Critical Recovery Threshold (e.g. 58.0 dB) - must drop below this to de-escalate
  requiredExceedanceDurationMs: number; // Sustained duration above trigger required to activate (e.g. 3000 ms)
  requiredRecoveryDurationMs: number; // Sustained duration below recovery required to resolve/de-escalate (e.g. 2000 ms)
  ambientNoiseFloorDb: number;
  wallAttenuationConfiguration: WallAttenuationConfiguration;
}

/**
 * Canonical Acoustic Violation Alert domain model with complete lifecycle representation.
 * 
 * Strict Domain & Data Integrity:
 * - alertId: Unique alert entity identifier.
 * - eventId: Stable identity maintained across escalation, de-escalation, and recovery.
 * - lifecycleStatus: Represents complete lifecycle ('NORMAL' | 'WARNING' | 'CRITICAL' | 'ACKNOWLEDGED' | 'ESCALATED' | 'DE_ESCALATED' | 'RESOLVED').
 * - Data origin strictly separated (HARDWARE vs DEMO vs ESTIMATED).
 * - Version & Sequence: Monotonically increasing for optimistic concurrency and duplicate detection.
 */
export interface AcousticAlert {
  alertId: string;
  eventId: string; // Stable event identity across transitions
  floorId: string;
  zoneId: string;
  zoneCode: string;
  alertLevel: AlertLevel; // Backward compatibility
  alertSeverity: AlertSeverity; // 'WARNING' | 'CRITICAL'
  lifecycleStatus: AlertLifecycleStatus;
  thresholdDb: number; // Active threshold
  triggerThresholdDb: number; // Trigger threshold
  recoveryThresholdDb: number; // Recovery threshold
  observedDb: number; // Current observed dB
  maxObservedDb: number; // Peak observed level during event lifecycle
  startTimestamp: string; // ISO 8601 UTC
  lastUpdateTimestamp: string; // ISO 8601 UTC
  durationMs: number; // Total active duration in milliseconds
  cumulativeExceedanceDurationMs: number; // Total sustained exceedance duration
  recoveryDurationMs: number; // Sustained recovery duration
  dataOrigin: AcousticDataOrigin; // 'HARDWARE' | 'DEMO' | 'ESTIMATED'
  isVerifiedSpl: boolean; // Strictly false for uncalibrated hardware, demo, and estimated
  calibrationStatus: CalibrationStatus;
  measurementProvenance: AcousticMeasurementProvenance;
  sourceIds: string[];
  acknowledgementStatus: AlertAcknowledgementStatus; // 'UNACKNOWLEDGED' | 'ACKNOWLEDGED' | 'RESOLVED'
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  resolvedAt?: string;
  version: number; // Monotonically increasing version counter for concurrency safety
  sequenceNumber: number; // Event transition sequence counter
  notes?: string;
}

/**
 * Immutable auditable transition record for acoustic alerts.
 */
export interface AcousticAlertTransition {
  transitionId: string;
  alertId: string;
  eventId: string;
  floorId: string;
  zoneId: string;
  zoneCode: string;
  previousStatus: AlertLifecycleStatus;
  newStatus: AlertLifecycleStatus;
  previousSeverity?: AlertSeverity;
  newSeverity: AlertSeverity;
  triggeringReadingId: string | null;
  observedDb: number;
  thresholdDb: number;
  transitionTimestamp: string; // ISO 8601 UTC
  transitionTimestampMs: number;
  dataOrigin: AcousticDataOrigin;
  reason: string;
  sequenceNumber: number;
  version: number;
}

/**
 * Multi-parameter query filter for active and historical alerts.
 */
export interface AlertFilter {
  floorId?: string;
  zoneId?: string;
  severity?: AlertSeverity;
  status?: AlertLifecycleStatus;
  acknowledgementStatus?: AlertAcknowledgementStatus;
  dataOrigin?: AcousticDataOrigin;
  fromTimestamp?: string;
  toTimestamp?: string;
  limit?: number;
  offset?: number;
}

/**
 * Configurable alert retention policy.
 */
export interface AlertRetentionPolicy {
  maxResolvedAlertsAgeDays: number;
  maxHistoricalAlertsCount: number;
  maxTransitionsPerAlert: number;
  autoPurgeResolved: boolean;
}

/**
 * Discrete spatial sample in the shared acoustic field.
 * Consumed identically by 2D CAD SVG layer and 3D Three.js digital twin.
 */
export interface SpatialAcousticSample {
  x: number; // Floor X in meters [0..36.0]
  y: number; // Floor Y in meters [0..24.0]
  zoneId: string | null;
  zoneCode: string;
  levelDb: number;
  valueType: 'MEASURED' | 'ESTIMATED';
  dataOrigin: AcousticDataOrigin;
  sourceProvenance: string;
  isValid: boolean;
}

/**
 * Canonical Shared Acoustic Field contract.
 * Single source of truth consumed simultaneously by 2D CAD and 3D digital twin.
 */
export interface SharedAcousticField {
  dimensions: {
    widthMeters: number;  // 36.0
    lengthMeters: number; // 24.0
  };
  gridResolutionMeters: number; // e.g. 0.25m
  cols: number; // 144
  rows: number; // 96
  dataOrigin: AcousticDataOrigin;
  selectedZoneId: string | 'ALL';
  opacity: number;
  isHardwareConfigured: boolean;
  unconfiguredReason?: string;
  minObservedDb: number;
  maxObservedDb: number;
  sampleCount: number;
  samples: SpatialAcousticSample[];
  rasterData: Uint8ClampedArray | null;
  dataUrl: string; // Base64 PNG for 2D SVG <image>
  canvas?: HTMLCanvasElement; // Offscreen canvas element for Three.js CanvasTexture
  timestamp: string;
}
