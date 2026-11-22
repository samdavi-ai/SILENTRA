/**
 * SILENTRA — Acoustic Alert Evaluation Engine with Hysteresis
 * 
 * Deterministic Noise Violation Evaluator with Hysteresis:
 * - Dual-threshold state machine:
 *     - Warning: Trigger at warningThresholdDb (e.g. 55 dB), Recovery at warningRecoveryThresholdDb (e.g. 52 dB).
 *     - Critical: Trigger at criticalThresholdDb (e.g. 60 dB), Recovery at criticalRecoveryThresholdDb (e.g. 58 dB).
 * - Enforces continuous exceedance duration before triggering (suppressing transient spikes).
 * - Enforces continuous recovery duration before resolving or de-escalating (preventing chattering/flapping).
 * - Deadband stability: Fluctuations between recovery and trigger thresholds maintain active state.
 * - Canonical alert ID preservation across continuous event lifecycle (escalation, deadband updates, de-escalation).
 * - Preserves acknowledgement status (ACKNOWLEDGED alerts remain acknowledged until recovered).
 * - Preserves data origin (HARDWARE vs DEMO vs ESTIMATED).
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
  recoveryStartTimestampMs: number | null;
  recoveryDurationMs: number;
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
        state.recoveryStartTimestampMs = null;
        state.recoveryDurationMs = 0;
        return true;
      }
    }
    return false;
  }

  /**
   * Deterministically evaluate an acoustic reading with full dual-threshold hysteresis.
   */
  public evaluateReading(
    reading: AcousticReading,
    config: AcousticZoneConfiguration,
    currentTimestampMs: number
  ): AcousticAlert | null {
    // Strict data provenance check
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
        recoveryStartTimestampMs: null,
        recoveryDurationMs: 0,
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

    // Derived thresholds with safe defaults
    const warnTrigger = config.warningThresholdDb;
    const warnRecovery = config.warningRecoveryThresholdDb ?? (warnTrigger - 3.0);
    const critTrigger = config.criticalThresholdDb;
    const critRecovery = config.criticalRecoveryThresholdDb ?? (critTrigger - 2.0);
    const requiredExceedanceMs = config.requiredExceedanceDurationMs;
    const requiredRecoveryMs = config.requiredRecoveryDurationMs ?? 2000;

    // ==============================================================================
    // STATE 1: CURRENTLY NORMAL (No Active Alert)
    // ==============================================================================
    if (state.currentAlertLevel === 'NORMAL') {
      state.recoveryStartTimestampMs = null;
      state.recoveryDurationMs = 0;

      if (observedDb >= critTrigger) {
        // Exceeds critical trigger
        if (state.exceedanceStartTimestampMs === null) {
          state.exceedanceStartTimestampMs = currentTimestampMs;
          state.exceedanceDurationMs = 0;
        } else {
          state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
        }

        if (state.exceedanceDurationMs >= requiredExceedanceMs) {
          // Trigger CRITICAL alert
          return this.createAlert(state, config, 'CRITICAL', critTrigger, observedDb, currentTimestampMs, reading.dataOrigin);
        }
        return null;
      }

      if (observedDb >= warnTrigger) {
        // Exceeds warning trigger
        if (state.exceedanceStartTimestampMs === null) {
          state.exceedanceStartTimestampMs = currentTimestampMs;
          state.exceedanceDurationMs = 0;
        } else {
          state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
        }

        if (state.exceedanceDurationMs >= requiredExceedanceMs) {
          // Trigger WARNING alert
          return this.createAlert(state, config, 'WARNING', warnTrigger, observedDb, currentTimestampMs, reading.dataOrigin);
        }
        return null;
      }

      // Below warning trigger: reset exceedance timer
      state.exceedanceStartTimestampMs = null;
      state.exceedanceDurationMs = 0;
      return null;
    }

    // ==============================================================================
    // STATE 2: CURRENTLY IN WARNING
    // ==============================================================================
    if (state.currentAlertLevel === 'WARNING') {
      // Check 2A: Escalation to CRITICAL
      if (observedDb >= critTrigger) {
        state.recoveryStartTimestampMs = null;
        state.recoveryDurationMs = 0;

        if (state.exceedanceStartTimestampMs === null) {
          state.exceedanceStartTimestampMs = currentTimestampMs;
          state.exceedanceDurationMs = 0;
        } else {
          state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
        }

        if (state.exceedanceDurationMs >= requiredExceedanceMs && state.activeAlert) {
          // Escalate existing alert to CRITICAL
          state.currentAlertLevel = 'CRITICAL';
          state.activeAlert.alertLevel = 'CRITICAL';
          state.activeAlert.thresholdDb = critTrigger;
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
          state.activeAlert.notes = `Escalated to CRITICAL after sustained exceedance (${state.exceedanceDurationMs}ms)`;
          return state.activeAlert;
        }

        // Updating in warning while tracking critical threshold
        if (state.activeAlert) {
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
        }
        return state.activeAlert;
      }

      // Check 2B: Full Recovery below warning recovery threshold
      if (observedDb <= warnRecovery) {
        state.exceedanceStartTimestampMs = null;
        state.exceedanceDurationMs = 0;

        if (state.recoveryStartTimestampMs === null) {
          state.recoveryStartTimestampMs = currentTimestampMs;
          state.recoveryDurationMs = 0;
        } else {
          state.recoveryDurationMs = Math.max(0, currentTimestampMs - state.recoveryStartTimestampMs);
        }

        if (state.recoveryDurationMs >= requiredRecoveryMs && state.activeAlert) {
          // Sustained recovery duration satisfied -> Resolve alert
          return this.resolveActiveAlert(state, currentTimestampMs);
        }

        // In recovery countdown: maintain active alert
        if (state.activeAlert) {
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
        }
        return state.activeAlert;
      }

      // Check 2C: Hysteresis Deadband (warnRecovery < observedDb < critTrigger)
      // Level is fluctuating between 52 dB and 60 dB. IT REMAINS IN WARNING!
      state.recoveryStartTimestampMs = null;
      state.recoveryDurationMs = 0;
      if (state.activeAlert) {
        state.activeAlert.observedDb = observedDb;
        state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
      }
      return state.activeAlert;
    }

    // ==============================================================================
    // STATE 3: CURRENTLY IN CRITICAL
    // ==============================================================================
    if (state.currentAlertLevel === 'CRITICAL') {
      // Check 3A: Direct full recovery below warning recovery threshold
      if (observedDb <= warnRecovery) {
        state.exceedanceStartTimestampMs = null;
        state.exceedanceDurationMs = 0;

        if (state.recoveryStartTimestampMs === null) {
          state.recoveryStartTimestampMs = currentTimestampMs;
          state.recoveryDurationMs = 0;
        } else {
          state.recoveryDurationMs = Math.max(0, currentTimestampMs - state.recoveryStartTimestampMs);
        }

        if (state.recoveryDurationMs >= requiredRecoveryMs && state.activeAlert) {
          return this.resolveActiveAlert(state, currentTimestampMs);
        }

        if (state.activeAlert) {
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
        }
        return state.activeAlert;
      }

      // Check 3B: De-escalation from CRITICAL to WARNING (below critRecovery and above warnRecovery)
      if (observedDb <= critRecovery) {
        if (state.recoveryStartTimestampMs === null) {
          state.recoveryStartTimestampMs = currentTimestampMs;
          state.recoveryDurationMs = 0;
        } else {
          state.recoveryDurationMs = Math.max(0, currentTimestampMs - state.recoveryStartTimestampMs);
        }

        if (state.recoveryDurationMs >= requiredRecoveryMs && state.activeAlert) {
          // De-escalate to WARNING
          state.currentAlertLevel = 'WARNING';
          state.activeAlert.alertLevel = 'WARNING';
          state.activeAlert.thresholdDb = warnTrigger;
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
          state.activeAlert.notes = `De-escalated to WARNING after sustained recovery (${state.recoveryDurationMs}ms <= ${critRecovery} dB)`;
          state.recoveryStartTimestampMs = null;
          state.recoveryDurationMs = 0;
          return state.activeAlert;
        }

        if (state.activeAlert) {
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
        }
        return state.activeAlert;
      }

      // Check 3C: Critical Deadband (critRecovery < observedDb)
      // Small fluctuations near critical threshold maintain CRITICAL state
      state.recoveryStartTimestampMs = null;
      state.recoveryDurationMs = 0;
      if (state.activeAlert) {
        state.activeAlert.observedDb = observedDb;
        state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
      }
      return state.activeAlert;
    }

    return null;
  }

  /**
   * Helper: instantiate and register a new alert.
   */
  private createAlert(
    state: ZoneAlertState,
    config: AcousticZoneConfiguration,
    level: AlertLevel,
    thresholdDb: number,
    observedDb: number,
    currentTimestampMs: number,
    dataOrigin: AcousticDataOrigin
  ): AcousticAlert {
    const startMs = state.exceedanceStartTimestampMs ?? currentTimestampMs;
    const alert: AcousticAlert = {
      alertId: `alert-${config.zoneId}-${startMs}`,
      zoneId: config.zoneId,
      zoneCode: config.zoneCode,
      alertLevel: level,
      thresholdDb,
      observedDb,
      startTimestamp: new Date(startMs).toISOString(),
      durationMs: Math.max(0, currentTimestampMs - startMs),
      dataOrigin,
      acknowledgementStatus: 'UNACKNOWLEDGED',
      notes: `Sustained noise violation in ${config.zoneCode} (${state.exceedanceDurationMs}ms >= ${config.requiredExceedanceDurationMs}ms threshold)`,
    };

    state.currentAlertLevel = level;
    state.activeAlert = alert;
    return alert;
  }

  /**
   * Helper: resolve an active alert and return it.
   */
  private resolveActiveAlert(state: ZoneAlertState, currentTimestampMs: number): AcousticAlert {
    const resolvedAlert = state.activeAlert!;
    resolvedAlert.acknowledgementStatus = 'RESOLVED';
    resolvedAlert.resolvedAt = new Date(currentTimestampMs).toISOString();
    resolvedAlert.durationMs = Math.max(
      resolvedAlert.durationMs,
      currentTimestampMs - new Date(resolvedAlert.startTimestamp).getTime()
    );
    this.alertHistory.push({ ...resolvedAlert });
    state.activeAlert = null;
    state.currentAlertLevel = 'NORMAL';
    state.exceedanceStartTimestampMs = null;
    state.exceedanceDurationMs = 0;
    state.recoveryStartTimestampMs = null;
    state.recoveryDurationMs = 0;
    return resolvedAlert;
  }
}
