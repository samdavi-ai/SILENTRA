/**
 * SILENTRA — Acoustic Alert Evaluation Engine
 * 
 * Deterministic Noise Violation Evaluator:
 * - Evaluates acoustic readings against zone thresholds (Warning & Critical).
 * - Enforces continuous duration requirements before triggering alerts.
 * - Resets duration counters when readings fall below threshold.
 * - Prevents duplicate alerts for the same ongoing continuous violation event.
 * - Tracks alert lifecycle (UNACKNOWLEDGED -> ACKNOWLEDGED -> RESOLVED).
 * - Preserves data origin (HARDWARE vs DEMO vs ESTIMATED).
 * - Zero alerts from static or isolated spikes that do not meet the duration requirement.
 */

import { 
  AcousticReading, 
  AcousticAlert, 
  AcousticZoneConfiguration, 
  AlertLevel, 
  AcousticDataOrigin 
} from '../../../types/acoustic.ts';

export interface ZoneAlertState {
  zoneId: string;
  zoneCode: string;
  currentAlertLevel: 'NORMAL' | AlertLevel;
  exceedanceStartTimestampMs: number | null;
  exceedanceDurationMs: number;
  activeAlert: AcousticAlert | null;
  lastObservedDb: number;
  dataOrigin: AcousticDataOrigin;
  lastEvaluationTimestampMs: number;
}

export class AcousticAlertEngine {
  private zoneStates: Map<string, ZoneAlertState> = new Map();
  private alertHistory: AcousticAlert[] = [];

  /**
   * Reset all internal zone states and alert history.
   */
  public resetAll(): void {
    this.zoneStates.clear();
    this.alertHistory = [];
  }

  /**
   * Reset state for a specific zone.
   */
  public resetZone(zoneId: string): void {
    this.zoneStates.delete(zoneId);
  }

  /**
   * Retrieve current evaluation state for a zone.
   */
  public getZoneState(zoneId: string): ZoneAlertState | undefined {
    return this.zoneStates.get(zoneId);
  }

  /**
   * Retrieve all currently active (unresolved) alerts.
   */
  public getActiveAlerts(): AcousticAlert[] {
    const active: AcousticAlert[] = [];
    for (const state of this.zoneStates.values()) {
      if (state.activeAlert && state.activeAlert.acknowledgementStatus !== 'RESOLVED') {
        active.push(state.activeAlert);
      }
    }
    return active;
  }

  /**
   * Retrieve archived alert history.
   */
  public getAlertHistory(): AcousticAlert[] {
    return [...this.alertHistory];
  }

  /**
   * Acknowledge an active alert by alertId.
   */
  public acknowledgeAlert(alertId: string, timestampMs: number = Date.now()): boolean {
    for (const state of this.zoneStates.values()) {
      if (state.activeAlert && state.activeAlert.alertId === alertId) {
        if (state.activeAlert.acknowledgementStatus === 'UNACKNOWLEDGED') {
          state.activeAlert.acknowledgementStatus = 'ACKNOWLEDGED';
          state.activeAlert.acknowledgedAt = new Date(timestampMs).toISOString();
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Resolve an alert manually by alertId.
   */
  public resolveAlert(alertId: string, timestampMs: number = Date.now()): boolean {
    for (const state of this.zoneStates.values()) {
      if (state.activeAlert && state.activeAlert.alertId === alertId) {
        state.activeAlert.acknowledgementStatus = 'RESOLVED';
        state.activeAlert.resolvedAt = new Date(timestampMs).toISOString();
        this.alertHistory.push({ ...state.activeAlert });
        state.activeAlert = null;
        state.currentAlertLevel = 'NORMAL';
        state.exceedanceStartTimestampMs = null;
        state.exceedanceDurationMs = 0;
        return true;
      }
    }
    return false;
  }

  /**
   * Deterministically evaluate a single acoustic reading against its zone configuration.
   * 
   * Returns:
   * - Triggered or updated AcousticAlert if threshold and duration criteria are met.
   * - Resolved AcousticAlert if an ongoing alert was closed because level fell below threshold.
   * - null if normal operating conditions or duration threshold not yet reached.
   */
  public evaluateReading(
    reading: AcousticReading,
    config: AcousticZoneConfiguration,
    currentTimestampMs: number
  ): AcousticAlert | null {
    // Strict data provenance check: reading must have either measuredDb or estimatedDb
    const observedDb = reading.measuredDb !== null ? reading.measuredDb : reading.estimatedDb;
    if (observedDb === null || !Number.isFinite(observedDb)) {
      return null;
    }

    // Get or initialize zone state
    let state = this.zoneStates.get(config.zoneId);
    if (!state) {
      state = {
        zoneId: config.zoneId,
        zoneCode: config.zoneCode,
        currentAlertLevel: 'NORMAL',
        exceedanceStartTimestampMs: null,
        exceedanceDurationMs: 0,
        activeAlert: null,
        lastObservedDb: observedDb,
        dataOrigin: reading.dataOrigin,
        lastEvaluationTimestampMs: currentTimestampMs,
      };
      this.zoneStates.set(config.zoneId, state);
    }

    state.lastObservedDb = observedDb;
    state.dataOrigin = reading.dataOrigin;
    state.lastEvaluationTimestampMs = currentTimestampMs;

    // Determine target violation severity based on zone thresholds
    let targetLevel: 'NORMAL' | AlertLevel = 'NORMAL';
    let targetThresholdDb = config.warningThresholdDb;

    if (observedDb >= config.criticalThresholdDb) {
      targetLevel = 'CRITICAL';
      targetThresholdDb = config.criticalThresholdDb;
    } else if (observedDb >= config.warningThresholdDb) {
      targetLevel = 'WARNING';
      targetThresholdDb = config.warningThresholdDb;
    }

    // CASE 1: Level is below warning threshold (Normal state)
    if (targetLevel === 'NORMAL') {
      state.exceedanceStartTimestampMs = null;
      state.exceedanceDurationMs = 0;
      state.currentAlertLevel = 'NORMAL';

      // If an alert was active, resolve it
      if (state.activeAlert) {
        const resolvedAlert = state.activeAlert;
        resolvedAlert.acknowledgementStatus = 'RESOLVED';
        resolvedAlert.resolvedAt = new Date(currentTimestampMs).toISOString();
        resolvedAlert.durationMs = Math.max(
          resolvedAlert.durationMs,
          currentTimestampMs - new Date(resolvedAlert.startTimestamp).getTime()
        );
        this.alertHistory.push({ ...resolvedAlert });
        state.activeAlert = null;
        return resolvedAlert;
      }

      return null;
    }

    // CASE 2: Level is in violation (WARNING or CRITICAL)
    if (state.exceedanceStartTimestampMs === null) {
      // First tick of exceedance
      state.exceedanceStartTimestampMs = currentTimestampMs;
      state.exceedanceDurationMs = 0;
    } else {
      // Continuous exceedance
      state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
    }

    // Check if continuous exceedance duration satisfies the required threshold
    const durationSatisfied = state.exceedanceDurationMs >= config.requiredExceedanceDurationMs;

    if (!durationSatisfied) {
      // Sustained condition not met yet: suppress false alarm from transient noise
      return null;
    }

    // Duration is satisfied: emit or update alert
    state.currentAlertLevel = targetLevel;

    if (state.activeAlert) {
      // PREVENT DUPLICATES: Update existing continuous alert
      state.activeAlert.observedDb = observedDb;
      state.activeAlert.durationMs = state.exceedanceDurationMs;
      state.activeAlert.dataOrigin = reading.dataOrigin;

      // Handle escalation from WARNING to CRITICAL
      if (targetLevel === 'CRITICAL' && state.activeAlert.alertLevel === 'WARNING') {
        state.activeAlert.alertLevel = 'CRITICAL';
        state.activeAlert.thresholdDb = config.criticalThresholdDb;
        state.activeAlert.notes = `Escalated to CRITICAL after sustained exceedance (${state.exceedanceDurationMs}ms)`;
      }

      return state.activeAlert;
    }

    // Create new continuous alert for this event
    const startIso = new Date(state.exceedanceStartTimestampMs).toISOString();
    const newAlert: AcousticAlert = {
      alertId: `alert-${config.zoneId}-${state.exceedanceStartTimestampMs}`,
      zoneId: config.zoneId,
      zoneCode: config.zoneCode,
      alertLevel: targetLevel,
      thresholdDb: targetThresholdDb,
      observedDb,
      startTimestamp: startIso,
      durationMs: state.exceedanceDurationMs,
      dataOrigin: reading.dataOrigin,
      acknowledgementStatus: 'UNACKNOWLEDGED',
      notes: `Sustained noise exceedance in ${config.zoneCode} (${state.exceedanceDurationMs}ms >= ${config.requiredExceedanceDurationMs}ms threshold)`,
    };

    state.activeAlert = newAlert;
    return newAlert;
  }
}
