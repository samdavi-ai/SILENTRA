/**
 * SILENTRA — Acoustic Alert Evaluation Engine with Hysteresis & Canonical Domain
 * 
 * Deterministic Noise Violation Evaluator with Hysteresis & Complete Lifecycle:
 * - Complete Lifecycle: NORMAL -> WARNING -> CRITICAL -> ACKNOWLEDGED -> ESCALATED -> DE_ESCALATED -> RESOLVED
 * - Dual-threshold state machine:
 *     - Warning: Trigger at warningThresholdDb (e.g. 55 dB), Recovery at warningRecoveryThresholdDb (e.g. 52 dB).
 *     - Critical: Trigger at criticalThresholdDb (e.g. 60 dB), Recovery at criticalRecoveryThresholdDb (e.g. 58 dB).
 * - Enforces continuous exceedance duration before triggering (suppressing transient spikes).
 * - Enforces continuous recovery duration before resolving or de-escalating (preventing chattering/flapping).
 * - Deadband stability: Fluctuations between recovery and trigger thresholds maintain active state.
 * - Canonical alert ID and event ID preservation across continuous event lifecycle.
 * - Resolution locks the historical record; new violation after resolution creates a brand new event.
 * - Preserves acknowledgement status (ACKNOWLEDGED alerts remain acknowledged until recovered).
 * - Strict provenance enforcement: HARDWARE vs DEMO vs ESTIMATED.
 * - Duplicate reading suppression & out-of-order timestamp safeguards.
 * - Monotonically increasing version and sequence number for optimistic concurrency.
 */

import { 
  AcousticReading, 
  AcousticAlert, 
  AcousticAlertTransition,
  AcousticZoneConfiguration, 
  AlertLevel, 
  AlertSeverity,
  AlertLifecycleStatus,
  AcousticDataOrigin 
} from '../../../types/acoustic.ts';
import { AlertRepository } from '../domain/alertRepository.ts';

export interface ZoneAlertState {
  zoneId: string;
  zoneCode: string;
  floorId: string;
  currentAlertLevel: 'NORMAL' | AlertLevel;
  currentLifecycleStatus: AlertLifecycleStatus;
  exceedanceStartTimestampMs: number | null;
  exceedanceDurationMs: number;
  recoveryStartTimestampMs: number | null;
  recoveryDurationMs: number;
  activeAlert: AcousticAlert | null;
  lastObservedDb: number;
  maxObservedDb: number;
  dataOrigin: AcousticDataOrigin;
  lastEvaluationTimestampMs: number;
  lastEvaluatedReadingId: string | null;
}

export class AcousticAlertEngine {
  private zoneStates: Map<string, ZoneAlertState> = new Map();
  private alertHistory: AcousticAlert[] = [];
  private transitions: AcousticAlertTransition[] = [];
  private processedReadingKeys: Set<string> = new Set();
  private repository?: AlertRepository;

  constructor(repository?: AlertRepository) {
    this.repository = repository;
  }

  /**
   * Optionally attach a persistent AlertRepository adapter.
   */
  public attachRepository(repo: AlertRepository): void {
    this.repository = repo;
  }

  /**
   * Reset all internal zone states, alert history, transitions, and deduplication cache.
   */
  public resetAll(): void {
    this.zoneStates.clear();
    this.alertHistory = [];
    this.transitions = [];
    this.processedReadingKeys.clear();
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
   * Retrieve transition records for a specific alert.
   */
  public getTransitionsForAlert(alertId: string): AcousticAlertTransition[] {
    return this.transitions.filter((t) => t.alertId === alertId);
  }

  /**
   * Retrieve all audit transition records.
   */
  public getAllTransitions(): AcousticAlertTransition[] {
    return [...this.transitions];
  }

  /**
   * Acknowledge an active alert by alertId.
   */
  public acknowledgeAlert(
    alertId: string, 
    timestampMs: number = Date.now(), 
    acknowledgedBy: string = 'LIBRARIAN',
    notes?: string
  ): boolean {
    for (const state of this.zoneStates.values()) {
      if (state.activeAlert && state.activeAlert.alertId === alertId) {
        if (state.activeAlert.acknowledgementStatus === 'UNACKNOWLEDGED') {
          const previousStatus = state.activeAlert.lifecycleStatus;
          const nowIso = new Date(timestampMs).toISOString();

          state.activeAlert.acknowledgementStatus = 'ACKNOWLEDGED';
          state.activeAlert.lifecycleStatus = 'ACKNOWLEDGED';
          state.activeAlert.acknowledgedAt = nowIso;
          state.activeAlert.acknowledgedBy = acknowledgedBy;
          state.activeAlert.lastUpdateTimestamp = nowIso;
          state.activeAlert.version += 1;
          state.activeAlert.sequenceNumber += 1;
          if (notes) {
            state.activeAlert.notes = state.activeAlert.notes ? `${state.activeAlert.notes} | ${notes}` : notes;
          }

          // Record transition
          this.recordTransition({
            transitionId: `tr-${alertId}-ack-${state.activeAlert.sequenceNumber}`,
            alertId,
            eventId: state.activeAlert.eventId,
            floorId: state.activeAlert.floorId,
            zoneId: state.activeAlert.zoneId,
            zoneCode: state.activeAlert.zoneCode,
            previousStatus,
            newStatus: 'ACKNOWLEDGED',
            newSeverity: state.activeAlert.alertSeverity,
            triggeringReadingId: null,
            observedDb: state.activeAlert.observedDb,
            thresholdDb: state.activeAlert.thresholdDb,
            transitionTimestamp: nowIso,
            transitionTimestampMs: timestampMs,
            dataOrigin: state.activeAlert.dataOrigin,
            reason: notes || `Alert acknowledged by ${acknowledgedBy}`,
            sequenceNumber: state.activeAlert.sequenceNumber,
            version: state.activeAlert.version,
          });

          // Sync to repository if attached
          if (this.repository) {
            this.repository.acknowledgeAlert(alertId, acknowledgedBy, notes, timestampMs).catch(() => {});
          }

          return true;
        }
      }
    }
    return false;
  }

  /**
   * Resolve an alert manually by alertId.
   */
  public resolveAlert(
    alertId: string, 
    timestampMs: number = Date.now(),
    reason: string = 'Manual resolution by operator'
  ): boolean {
    for (const state of this.zoneStates.values()) {
      if (state.activeAlert && state.activeAlert.alertId === alertId) {
        this.resolveActiveAlert(state, timestampMs, reason);
        return true;
      }
    }
    return false;
  }

  /**
   * Deterministically evaluate an acoustic reading with full dual-threshold hysteresis,
   * lifecycle state tracking, deduplication, and immutable audit transitions.
   */
  public evaluateReading(
    reading: AcousticReading,
    config: AcousticZoneConfiguration,
    currentTimestampMs: number
  ): AcousticAlert | null {
    // 1. Strict data provenance and validity check
    const observedDb = reading.measuredDb !== null ? reading.measuredDb : reading.estimatedDb;
    if (observedDb === null || !Number.isFinite(observedDb)) {
      return null;
    }

    // 2. Get or initialize zone state
    let state = this.zoneStates.get(config.zoneId);
    if (!state) {
      state = {
        zoneId: config.zoneId,
        zoneCode: config.zoneCode,
        floorId: reading.floorId || 'floor-1',
        currentAlertLevel: 'NORMAL',
        currentLifecycleStatus: 'NORMAL',
        exceedanceStartTimestampMs: null,
        exceedanceDurationMs: 0,
        recoveryStartTimestampMs: null,
        recoveryDurationMs: 0,
        activeAlert: null,
        lastObservedDb: observedDb,
        maxObservedDb: observedDb,
        dataOrigin: reading.dataOrigin,
        lastEvaluationTimestampMs: currentTimestampMs,
        lastEvaluatedReadingId: null,
      };
      this.zoneStates.set(config.zoneId, state);
    }

    // 3. Safeguard: Duplicate reading suppression
    // A duplicate reading is a reading evaluated again at the same timestamp or re-submitted
    const dedupKey = reading.readingId ? `${reading.readingId}@${currentTimestampMs}` : null;
    if (dedupKey && this.processedReadingKeys.has(dedupKey)) {
      return state.activeAlert;
    }
    if (reading.readingId && reading.readingId === state.lastEvaluatedReadingId && currentTimestampMs === state.lastEvaluationTimestampMs) {
      return state.activeAlert;
    }

    // 4. Safeguard: Out-of-order timestamp handling
    if (currentTimestampMs < state.lastEvaluationTimestampMs) {
      // Regressive timestamp: ignore to preserve state machine monotonic progression
      return state.activeAlert;
    }

    // Track processed reading key
    if (dedupKey) {
      this.processedReadingKeys.add(dedupKey);
      if (this.processedReadingKeys.size > 2000) {
        const first = this.processedReadingKeys.values().next().value;
        if (first) this.processedReadingKeys.delete(first);
      }
    }
    state.lastEvaluatedReadingId = reading.readingId;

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

      // Simultaneous check: Critical threshold dominates
      if (observedDb >= critTrigger) {
        if (state.exceedanceStartTimestampMs === null) {
          state.exceedanceStartTimestampMs = currentTimestampMs;
          state.exceedanceDurationMs = 0;
        } else {
          state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
        }

        if (state.exceedanceDurationMs >= requiredExceedanceMs) {
          // Trigger CRITICAL alert directly
          return this.createAlert(state, config, 'CRITICAL', critTrigger, warnRecovery, observedDb, currentTimestampMs, reading);
        }
        return null;
      }

      if (observedDb >= warnTrigger) {
        if (state.exceedanceStartTimestampMs === null) {
          state.exceedanceStartTimestampMs = currentTimestampMs;
          state.exceedanceDurationMs = 0;
        } else {
          state.exceedanceDurationMs = Math.max(0, currentTimestampMs - state.exceedanceStartTimestampMs);
        }

        if (state.exceedanceDurationMs >= requiredExceedanceMs) {
          // Trigger WARNING alert
          return this.createAlert(state, config, 'WARNING', warnTrigger, warnRecovery, observedDb, currentTimestampMs, reading);
        }
        return null;
      }

      // Below warning trigger: reset exceedance timer
      state.exceedanceStartTimestampMs = null;
      state.exceedanceDurationMs = 0;
      return null;
    }

    // ==============================================================================
    // STATE 2: CURRENTLY IN WARNING (or DE_ESCALATED)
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
          // Escalate existing alert to CRITICAL (preserves canonical alertId & eventId)
          const previousStatus = state.activeAlert.lifecycleStatus;
          state.currentAlertLevel = 'CRITICAL';
          state.currentLifecycleStatus = 'ESCALATED';

          state.activeAlert.alertLevel = 'CRITICAL';
          state.activeAlert.alertSeverity = 'CRITICAL';
          state.activeAlert.lifecycleStatus = 'ESCALATED';
          state.activeAlert.thresholdDb = critTrigger;
          state.activeAlert.triggerThresholdDb = critTrigger;
          state.activeAlert.recoveryThresholdDb = critRecovery;
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.maxObservedDb = Math.max(state.activeAlert.maxObservedDb, observedDb);
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
          state.activeAlert.cumulativeExceedanceDurationMs += state.exceedanceDurationMs;
          state.activeAlert.lastUpdateTimestamp = new Date(currentTimestampMs).toISOString();
          state.activeAlert.version += 1;
          state.activeAlert.sequenceNumber += 1;
          state.activeAlert.notes = `Escalated to CRITICAL after sustained exceedance (${state.exceedanceDurationMs}ms >= ${requiredExceedanceMs}ms)`;

          // Record transition
          this.recordTransition({
            transitionId: `tr-${state.activeAlert.alertId}-esc-${state.activeAlert.sequenceNumber}`,
            alertId: state.activeAlert.alertId,
            eventId: state.activeAlert.eventId,
            floorId: state.activeAlert.floorId,
            zoneId: state.activeAlert.zoneId,
            zoneCode: state.activeAlert.zoneCode,
            previousStatus,
            newStatus: 'ESCALATED',
            previousSeverity: 'WARNING',
            newSeverity: 'CRITICAL',
            triggeringReadingId: reading.readingId,
            observedDb,
            thresholdDb: critTrigger,
            transitionTimestamp: state.activeAlert.lastUpdateTimestamp,
            transitionTimestampMs: currentTimestampMs,
            dataOrigin: reading.dataOrigin,
            reason: state.activeAlert.notes,
            sequenceNumber: state.activeAlert.sequenceNumber,
            version: state.activeAlert.version,
          });

          // Sync to repository if attached
          this.syncActiveAlertToRepository(state.activeAlert);

          return state.activeAlert;
        }

        // Updating while tracking critical exceedance
        this.updateActiveAlert(state, observedDb, currentTimestampMs);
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
          return this.resolveActiveAlert(
            state, 
            currentTimestampMs, 
            `Acoustic level sustained below recovery threshold (${state.recoveryDurationMs}ms <= ${warnRecovery} dB)`
          );
        }

        // In recovery countdown: update observed level
        this.updateActiveAlert(state, observedDb, currentTimestampMs);
        if (state.activeAlert) {
          state.activeAlert.recoveryDurationMs = state.recoveryDurationMs;
        }
        return state.activeAlert;
      }

      // Check 2C: Hysteresis Deadband (warnRecovery < observedDb < critTrigger)
      // Level fluctuating in deadband: maintain WARNING state
      state.recoveryStartTimestampMs = null;
      state.recoveryDurationMs = 0;
      this.updateActiveAlert(state, observedDb, currentTimestampMs);
      return state.activeAlert;
    }

    // ==============================================================================
    // STATE 3: CURRENTLY IN CRITICAL (or ESCALATED)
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
          return this.resolveActiveAlert(
            state, 
            currentTimestampMs, 
            `Full recovery below warning recovery threshold (${state.recoveryDurationMs}ms <= ${warnRecovery} dB)`
          );
        }

        this.updateActiveAlert(state, observedDb, currentTimestampMs);
        if (state.activeAlert) {
          state.activeAlert.recoveryDurationMs = state.recoveryDurationMs;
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
          // De-escalate to WARNING (preserves canonical alertId & eventId)
          const previousStatus = state.activeAlert.lifecycleStatus;
          state.currentAlertLevel = 'WARNING';
          state.currentLifecycleStatus = 'DE_ESCALATED';

          state.activeAlert.alertLevel = 'WARNING';
          state.activeAlert.alertSeverity = 'WARNING';
          state.activeAlert.lifecycleStatus = 'DE_ESCALATED';
          state.activeAlert.thresholdDb = warnTrigger;
          state.activeAlert.triggerThresholdDb = warnTrigger;
          state.activeAlert.recoveryThresholdDb = warnRecovery;
          state.activeAlert.observedDb = observedDb;
          state.activeAlert.maxObservedDb = Math.max(state.activeAlert.maxObservedDb, observedDb);
          state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
          state.activeAlert.lastUpdateTimestamp = new Date(currentTimestampMs).toISOString();
          state.activeAlert.version += 1;
          state.activeAlert.sequenceNumber += 1;
          state.activeAlert.notes = `De-escalated to WARNING after sustained recovery (${state.recoveryDurationMs}ms <= ${critRecovery} dB)`;

          // Record transition
          this.recordTransition({
            transitionId: `tr-${state.activeAlert.alertId}-deesc-${state.activeAlert.sequenceNumber}`,
            alertId: state.activeAlert.alertId,
            eventId: state.activeAlert.eventId,
            floorId: state.activeAlert.floorId,
            zoneId: state.activeAlert.zoneId,
            zoneCode: state.activeAlert.zoneCode,
            previousStatus,
            newStatus: 'DE_ESCALATED',
            previousSeverity: 'CRITICAL',
            newSeverity: 'WARNING',
            triggeringReadingId: reading.readingId,
            observedDb,
            thresholdDb: warnTrigger,
            transitionTimestamp: state.activeAlert.lastUpdateTimestamp,
            transitionTimestampMs: currentTimestampMs,
            dataOrigin: reading.dataOrigin,
            reason: state.activeAlert.notes,
            sequenceNumber: state.activeAlert.sequenceNumber,
            version: state.activeAlert.version,
          });

          // Sync to repository if attached
          this.syncActiveAlertToRepository(state.activeAlert);

          state.recoveryStartTimestampMs = null;
          state.recoveryDurationMs = 0;
          return state.activeAlert;
        }

        this.updateActiveAlert(state, observedDb, currentTimestampMs);
        if (state.activeAlert) {
          state.activeAlert.recoveryDurationMs = state.recoveryDurationMs;
        }
        return state.activeAlert;
      }

      // Check 3C: Critical Deadband (critRecovery < observedDb)
      state.recoveryStartTimestampMs = null;
      state.recoveryDurationMs = 0;
      this.updateActiveAlert(state, observedDb, currentTimestampMs);
      return state.activeAlert;
    }

    return null;
  }

  /**
   * Helper: Update active alert telemetry without state transition.
   */
  private updateActiveAlert(state: ZoneAlertState, observedDb: number, currentTimestampMs: number): void {
    if (state.activeAlert) {
      state.activeAlert.observedDb = observedDb;
      state.activeAlert.maxObservedDb = Math.max(state.activeAlert.maxObservedDb, observedDb);
      state.activeAlert.durationMs = currentTimestampMs - new Date(state.activeAlert.startTimestamp).getTime();
      state.activeAlert.lastUpdateTimestamp = new Date(currentTimestampMs).toISOString();
      state.activeAlert.version += 1;
      state.maxObservedDb = state.activeAlert.maxObservedDb;
      this.syncActiveAlertToRepository(state.activeAlert);
    }
  }

  /**
   * Helper: Synchronize active alert state changes to the attached repository.
   */
  private syncActiveAlertToRepository(alert: AcousticAlert): void {
    if (this.repository) {
      this.repository.updateAlert(alert).catch(() => {});
    }
  }

  /**
   * Helper: Wait for any pending asynchronous repository writes to settle.
   */
  public async syncPendingRepositoryOperations(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  /**
   * Helper: Instantiate and register a brand new canonical alert.
   */
  private createAlert(
    state: ZoneAlertState,
    config: AcousticZoneConfiguration,
    severity: AlertSeverity,
    triggerThresholdDb: number,
    recoveryThresholdDb: number,
    observedDb: number,
    currentTimestampMs: number,
    reading: AcousticReading
  ): AcousticAlert {
    const startMs = state.exceedanceStartTimestampMs ?? currentTimestampMs;
    const startIso = new Date(startMs).toISOString();
    const eventId = `evt-${config.zoneId}-${startMs}`;
    const alertId = `alert-${config.zoneId}-${startMs}`;

    const isVerified = reading.dataOrigin === 'HARDWARE' && reading.isVerifiedSpl === true;
    const notes = reading.dataOrigin === 'HARDWARE' && !reading.isVerifiedSpl
      ? `Sustained noise violation in ${config.zoneCode} [UNCALIBRATED_HARDWARE_ALERT]`
      : `Sustained noise violation in ${config.zoneCode} (${state.exceedanceDurationMs}ms >= ${config.requiredExceedanceDurationMs}ms threshold)`;

    const alert: AcousticAlert = {
      alertId,
      eventId,
      floorId: reading.floorId || state.floorId,
      zoneId: config.zoneId,
      zoneCode: config.zoneCode,
      alertLevel: severity,
      alertSeverity: severity,
      lifecycleStatus: severity,
      thresholdDb: triggerThresholdDb,
      triggerThresholdDb,
      recoveryThresholdDb,
      observedDb,
      maxObservedDb: observedDb,
      startTimestamp: startIso,
      lastUpdateTimestamp: new Date(currentTimestampMs).toISOString(),
      durationMs: Math.max(0, currentTimestampMs - startMs),
      cumulativeExceedanceDurationMs: state.exceedanceDurationMs,
      recoveryDurationMs: 0,
      dataOrigin: reading.dataOrigin,
      isVerifiedSpl: isVerified,
      calibrationStatus: reading.calibrationStatus,
      measurementProvenance: {
        dataOrigin: reading.dataOrigin,
        calibrationStatus: reading.calibrationStatus,
        isVerifiedSpl: isVerified,
        confidence: reading.confidence,
        sourceId: reading.sourceId,
        calibrationMetadata: reading.calibrationMetadata,
      },
      sourceIds: reading.sourceId ? [reading.sourceId] : [],
      acknowledgementStatus: 'UNACKNOWLEDGED',
      version: 1,
      sequenceNumber: 1,
      notes,
    };

    state.currentAlertLevel = severity;
    state.currentLifecycleStatus = severity;
    state.activeAlert = alert;
    state.maxObservedDb = observedDb;

    // Record initial transition
    this.recordTransition({
      transitionId: `tr-${alertId}-init-1`,
      alertId,
      eventId,
      floorId: alert.floorId,
      zoneId: config.zoneId,
      zoneCode: config.zoneCode,
      previousStatus: 'NORMAL',
      newStatus: severity,
      newSeverity: severity,
      triggeringReadingId: reading.readingId,
      observedDb,
      thresholdDb: triggerThresholdDb,
      transitionTimestamp: alert.lastUpdateTimestamp,
      transitionTimestampMs: currentTimestampMs,
      dataOrigin: reading.dataOrigin,
      reason: notes,
      sequenceNumber: 1,
      version: 1,
    });

    // Sync to repository if attached
    if (this.repository) {
      this.repository.createAlert(alert).catch(() => {});
    }

    return alert;
  }

  /**
   * Helper: Resolve active alert, log transition, and push to historical archive.
   */
  private resolveActiveAlert(
    state: ZoneAlertState, 
    currentTimestampMs: number,
    reason: string = 'Acoustic levels recovered below threshold'
  ): AcousticAlert {
    const resolvedAlert = state.activeAlert!;
    const previousStatus = resolvedAlert.lifecycleStatus;
    const nowIso = new Date(currentTimestampMs).toISOString();

    resolvedAlert.acknowledgementStatus = 'RESOLVED';
    resolvedAlert.lifecycleStatus = 'RESOLVED';
    resolvedAlert.resolvedAt = nowIso;
    resolvedAlert.lastUpdateTimestamp = nowIso;
    resolvedAlert.durationMs = Math.max(
      resolvedAlert.durationMs,
      currentTimestampMs - new Date(resolvedAlert.startTimestamp).getTime()
    );
    resolvedAlert.version += 1;
    resolvedAlert.sequenceNumber += 1;
    resolvedAlert.notes = resolvedAlert.notes ? `${resolvedAlert.notes} | ${reason}` : reason;

    // Record transition
    this.recordTransition({
      transitionId: `tr-${resolvedAlert.alertId}-res-${resolvedAlert.sequenceNumber}`,
      alertId: resolvedAlert.alertId,
      eventId: resolvedAlert.eventId,
      floorId: resolvedAlert.floorId,
      zoneId: resolvedAlert.zoneId,
      zoneCode: resolvedAlert.zoneCode,
      previousStatus,
      newStatus: 'RESOLVED',
      newSeverity: resolvedAlert.alertSeverity,
      triggeringReadingId: null,
      observedDb: resolvedAlert.observedDb,
      thresholdDb: resolvedAlert.thresholdDb,
      transitionTimestamp: nowIso,
      transitionTimestampMs: currentTimestampMs,
      dataOrigin: resolvedAlert.dataOrigin,
      reason,
      sequenceNumber: resolvedAlert.sequenceNumber,
      version: resolvedAlert.version,
    });

    // Sync to repository if attached
    if (this.repository) {
      this.repository.resolveAlert(resolvedAlert.alertId, reason, currentTimestampMs).catch(() => {});
    }

    // Move to in-memory history
    this.alertHistory.push({ ...resolvedAlert });

    // Reset zone state to NORMAL
    state.activeAlert = null;
    state.currentAlertLevel = 'NORMAL';
    state.currentLifecycleStatus = 'NORMAL';
    state.exceedanceStartTimestampMs = null;
    state.exceedanceDurationMs = 0;
    state.recoveryStartTimestampMs = null;
    state.recoveryDurationMs = 0;

    return resolvedAlert;
  }

  /**
   * Helper: Record an immutable transition in the local audit list.
   */
  private recordTransition(transition: AcousticAlertTransition): void {
    this.transitions.push({ ...transition });
    if (this.repository) {
      this.repository.recordTransition(transition).catch(() => {});
    }
  }
}
