/**
 * SILENTRA — Isolated In-Memory Alert Repository (Development & Test Adapter)
 * 
 * Strict Domain & Architectural Boundary:
 * - This adapter satisfies the AlertRepository contract for local development,
 *   offline testing, and client-side reactive monitoring.
 * - Active alerts, historical alerts, and transitions are held in memory.
 * - Enforces optimistic concurrency checks via monotonically increasing version counters.
 * - Enforces idempotent transition recording and duplicate suppression.
 * - Implements multi-parameter query filtering and retention policy pruning.
 * - Active alerts are NEVER purged by retention pruning.
 * - This is an isolated development adapter and does not claim distributed ACID guarantees.
 */

import { 
  AcousticAlert, 
  AcousticAlertTransition, 
  AlertFilter, 
  AlertRetentionPolicy 
} from '../../../types/acoustic.ts';
import { 
  AlertRepository, 
  AlertConcurrencyConflictError, 
  DEFAULT_ALERT_RETENTION_POLICY 
} from './alertRepository.ts';

export class InMemoryAlertRepository implements AlertRepository {
  private activeAlerts: Map<string, AcousticAlert> = new Map();
  private historicalAlerts: AcousticAlert[] = [];
  private transitions: AcousticAlertTransition[] = [];
  private transitionKeys: Set<string> = new Set(); // alertId + '#' + sequenceNumber

  /**
   * Helper: Deep clone to prevent external mutation.
   */
  private clone<T>(obj: T): T {
    return JSON.parse(JSON.stringify(obj));
  }

  /**
   * Reset repository state (testing convenience).
   */
  public clear(): void {
    this.activeAlerts.clear();
    this.historicalAlerts = [];
    this.transitions = [];
    this.transitionKeys.clear();
  }

  /**
   * Persist a newly created alert.
   */
  public async createAlert(alert: AcousticAlert): Promise<AcousticAlert> {
    if (this.activeAlerts.has(alert.alertId)) {
      throw new Error(`Alert with ID '${alert.alertId}' already exists in active alerts.`);
    }

    // Check if an alert with same alertId exists in history
    const existsInHistory = this.historicalAlerts.some((a) => a.alertId === alert.alertId);
    if (existsInHistory) {
      throw new Error(`Cannot recreate resolved alert '${alert.alertId}'. A new eventId and alertId must be generated.`);
    }

    const cloned = this.clone(alert);
    this.activeAlerts.set(cloned.alertId, cloned);
    return this.clone(cloned);
  }

  /**
   * Update an existing active alert with optimistic concurrency checking.
   */
  public async updateAlert(alert: AcousticAlert): Promise<AcousticAlert> {
    const existing = this.activeAlerts.get(alert.alertId);
    if (!existing) {
      throw new Error(`Active alert with ID '${alert.alertId}' not found for update.`);
    }

    // Concurrency check: incoming version must be strictly greater than existing version
    if (alert.version <= existing.version) {
      throw new AlertConcurrencyConflictError(
        alert.alertId,
        existing.version + 1,
        alert.version
      );
    }

    const cloned = this.clone(alert);
    this.activeAlerts.set(cloned.alertId, cloned);
    return this.clone(cloned);
  }

  /**
   * Append an immutable transition record to the audit log.
   * Suppresses duplicates based on transitionId or (alertId + '#' + sequenceNumber).
   */
  public async recordTransition(transition: AcousticAlertTransition): Promise<AcousticAlertTransition> {
    const dedupKey = `${transition.alertId}#${transition.sequenceNumber}`;
    if (this.transitionKeys.has(dedupKey) || this.transitions.some((t) => t.transitionId === transition.transitionId)) {
      // Duplicate transition received: return existing without corrupting audit log
      const existing = this.transitions.find(
        (t) => t.transitionId === transition.transitionId || `${t.alertId}#${t.sequenceNumber}` === dedupKey
      );
      return this.clone(existing || transition);
    }

    const cloned = this.clone(transition);
    this.transitions.push(cloned);
    this.transitionKeys.add(dedupKey);
    return this.clone(cloned);
  }

  /**
   * Acknowledge an active alert by alertId.
   */
  public async acknowledgeAlert(
    alertId: string, 
    acknowledgedBy: string = 'LIBRARIAN', 
    notes?: string, 
    timestampMs: number = Date.now()
  ): Promise<AcousticAlert | null> {
    const existing = this.activeAlerts.get(alertId);
    if (!existing) {
      return null;
    }

    if (existing.acknowledgementStatus === 'ACKNOWLEDGED') {
      return this.clone(existing);
    }

    const previousStatus = existing.lifecycleStatus;
    const nowIso = new Date(timestampMs).toISOString();

    existing.acknowledgementStatus = 'ACKNOWLEDGED';
    existing.lifecycleStatus = 'ACKNOWLEDGED';
    existing.acknowledgedAt = nowIso;
    existing.acknowledgedBy = acknowledgedBy;
    existing.lastUpdateTimestamp = nowIso;
    existing.version += 1;
    existing.sequenceNumber += 1;
    if (notes) {
      existing.notes = existing.notes ? `${existing.notes} | ${notes}` : notes;
    }

    // Record transition
    await this.recordTransition({
      transitionId: `tr-${alertId}-ack-${existing.sequenceNumber}`,
      alertId,
      eventId: existing.eventId,
      floorId: existing.floorId,
      zoneId: existing.zoneId,
      zoneCode: existing.zoneCode,
      previousStatus,
      newStatus: 'ACKNOWLEDGED',
      newSeverity: existing.alertSeverity,
      triggeringReadingId: null,
      observedDb: existing.observedDb,
      thresholdDb: existing.thresholdDb,
      transitionTimestamp: nowIso,
      transitionTimestampMs: timestampMs,
      dataOrigin: existing.dataOrigin,
      reason: notes || `Alert acknowledged by ${acknowledgedBy}`,
      sequenceNumber: existing.sequenceNumber,
      version: existing.version,
    });

    return this.clone(existing);
  }

  /**
   * Resolve an active alert by alertId, archiving it to history.
   */
  public async resolveAlert(
    alertId: string, 
    reason: string = 'Acoustic levels recovered below threshold', 
    timestampMs: number = Date.now()
  ): Promise<AcousticAlert | null> {
    const existing = this.activeAlerts.get(alertId);
    if (!existing) {
      return null;
    }

    const previousStatus = existing.lifecycleStatus;
    const nowIso = new Date(timestampMs).toISOString();
    const totalDurationMs = Math.max(
      existing.durationMs,
      timestampMs - new Date(existing.startTimestamp).getTime()
    );

    existing.acknowledgementStatus = 'RESOLVED';
    existing.lifecycleStatus = 'RESOLVED';
    existing.resolvedAt = nowIso;
    existing.lastUpdateTimestamp = nowIso;
    existing.durationMs = totalDurationMs;
    existing.version += 1;
    existing.sequenceNumber += 1;
    if (reason) {
      existing.notes = existing.notes ? `${existing.notes} | ${reason}` : reason;
    }

    // Record transition
    await this.recordTransition({
      transitionId: `tr-${alertId}-res-${existing.sequenceNumber}`,
      alertId,
      eventId: existing.eventId,
      floorId: existing.floorId,
      zoneId: existing.zoneId,
      zoneCode: existing.zoneCode,
      previousStatus,
      newStatus: 'RESOLVED',
      newSeverity: existing.alertSeverity,
      triggeringReadingId: null,
      observedDb: existing.observedDb,
      thresholdDb: existing.thresholdDb,
      transitionTimestamp: nowIso,
      transitionTimestampMs: timestampMs,
      dataOrigin: existing.dataOrigin,
      reason,
      sequenceNumber: existing.sequenceNumber,
      version: existing.version,
    });

    // Move to history
    this.activeAlerts.delete(alertId);
    this.historicalAlerts.push(this.clone(existing));

    return this.clone(existing);
  }

  /**
   * Retrieve an alert by alertId.
   */
  public async getAlertById(alertId: string): Promise<AcousticAlert | null> {
    const active = this.activeAlerts.get(alertId);
    if (active) {
      return this.clone(active);
    }
    const historical = this.historicalAlerts.find((a) => a.alertId === alertId);
    return historical ? this.clone(historical) : null;
  }

  /**
   * Retrieve an alert by eventId.
   */
  public async getAlertByEventId(eventId: string): Promise<AcousticAlert | null> {
    for (const active of this.activeAlerts.values()) {
      if (active.eventId === eventId) {
        return this.clone(active);
      }
    }
    const historical = this.historicalAlerts.find((a) => a.eventId === eventId);
    return historical ? this.clone(historical) : null;
  }

  /**
   * Retrieve active alerts matching filter.
   */
  public async getActiveAlerts(filter?: AlertFilter): Promise<AcousticAlert[]> {
    let results = Array.from(this.activeAlerts.values());
    results = this.filterAlerts(results, filter);
    return results.map((a) => this.clone(a));
  }

  /**
   * Retrieve historical alerts matching filter.
   */
  public async getHistoricalAlerts(filter?: AlertFilter): Promise<AcousticAlert[]> {
    let results = [...this.historicalAlerts];
    results = this.filterAlerts(results, filter);
    return results.map((a) => this.clone(a));
  }

  /**
   * Retrieve audit transitions for a specific alert.
   */
  public async getTransitionsForAlert(alertId: string): Promise<AcousticAlertTransition[]> {
    return this.transitions
      .filter((t) => t.alertId === alertId)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((t) => this.clone(t));
  }

  /**
   * Retrieve all transitions matching filter.
   */
  public async getAllTransitions(filter?: AlertFilter): Promise<AcousticAlertTransition[]> {
    let results = [...this.transitions];

    if (filter?.floorId) {
      results = results.filter((t) => t.floorId === filter.floorId);
    }
    if (filter?.zoneId) {
      results = results.filter((t) => t.zoneId === filter.zoneId);
    }
    if (filter?.severity) {
      results = results.filter((t) => t.newSeverity === filter.severity);
    }
    if (filter?.status) {
      results = results.filter((t) => t.newStatus === filter.status);
    }
    if (filter?.dataOrigin) {
      results = results.filter((t) => t.dataOrigin === filter.dataOrigin);
    }
    if (filter?.fromTimestamp) {
      const fromMs = new Date(filter.fromTimestamp).getTime();
      results = results.filter((t) => t.transitionTimestampMs >= fromMs);
    }
    if (filter?.toTimestamp) {
      const toMs = new Date(filter.toTimestamp).getTime();
      results = results.filter((t) => t.transitionTimestampMs <= toMs);
    }

    results.sort((a, b) => a.transitionTimestampMs - b.transitionTimestampMs);

    if (filter?.offset !== undefined && filter.offset > 0) {
      results = results.slice(filter.offset);
    }
    if (filter?.limit !== undefined && filter.limit > 0) {
      results = results.slice(0, filter.limit);
    }

    return results.map((t) => this.clone(t));
  }

  /**
   * Prune resolved historical alerts and old transitions based on retention policy.
   * Active alerts are NEVER pruned.
   */
  public async applyRetentionPolicy(
    policy: Partial<AlertRetentionPolicy> = {}, 
    currentTimestampMs: number = Date.now()
  ): Promise<{ purgedAlertsCount: number; purgedTransitionsCount: number }> {
    const activePolicy: AlertRetentionPolicy = {
      ...DEFAULT_ALERT_RETENTION_POLICY,
      ...policy,
    };

    const maxAgeMs = activePolicy.maxResolvedAlertsAgeDays * 24 * 60 * 60 * 1000;
    const cutoffMs = currentTimestampMs - maxAgeMs;

    // Prune historical alerts older than cutoff
    const initialHistCount = this.historicalAlerts.length;
    let retainedHistory = this.historicalAlerts.filter((alert) => {
      const resolvedMs = alert.resolvedAt ? new Date(alert.resolvedAt).getTime() : 0;
      return resolvedMs >= cutoffMs;
    });

    // Prune historical alerts beyond maxHistoricalAlertsCount (keep newest)
    if (retainedHistory.length > activePolicy.maxHistoricalAlertsCount) {
      retainedHistory.sort(
        (a, b) => new Date(b.lastUpdateTimestamp).getTime() - new Date(a.lastUpdateTimestamp).getTime()
      );
      retainedHistory = retainedHistory.slice(0, activePolicy.maxHistoricalAlertsCount);
    }

    const purgedAlertsCount = initialHistCount - retainedHistory.length;
    this.historicalAlerts = retainedHistory;

    // Prune transitions belonging to pruned alerts
    const retainedAlertIds = new Set<string>([
      ...Array.from(this.activeAlerts.keys()),
      ...this.historicalAlerts.map((a) => a.alertId),
    ]);

    const initialTransCount = this.transitions.length;
    this.transitions = this.transitions.filter((t) => retainedAlertIds.has(t.alertId));
    this.transitionKeys = new Set(this.transitions.map((t) => `${t.alertId}#${t.sequenceNumber}`));
    const purgedTransitionsCount = initialTransCount - this.transitions.length;

    return { purgedAlertsCount, purgedTransitionsCount };
  }

  /**
   * Helper: Filter acoustic alerts array.
   */
  private filterAlerts(alerts: AcousticAlert[], filter?: AlertFilter): AcousticAlert[] {
    if (!filter) return alerts;

    let res = alerts;

    if (filter.floorId) {
      res = res.filter((a) => a.floorId === filter.floorId);
    }
    if (filter.zoneId) {
      res = res.filter((a) => a.zoneId === filter.zoneId);
    }
    if (filter.severity) {
      res = res.filter((a) => a.alertSeverity === filter.severity || a.alertLevel === filter.severity);
    }
    if (filter.status) {
      res = res.filter((a) => a.lifecycleStatus === filter.status);
    }
    if (filter.acknowledgementStatus) {
      res = res.filter((a) => a.acknowledgementStatus === filter.acknowledgementStatus);
    }
    if (filter.dataOrigin) {
      res = res.filter((a) => a.dataOrigin === filter.dataOrigin);
    }
    if (filter.fromTimestamp) {
      const fromMs = new Date(filter.fromTimestamp).getTime();
      res = res.filter((a) => new Date(a.startTimestamp).getTime() >= fromMs);
    }
    if (filter.toTimestamp) {
      const toMs = new Date(filter.toTimestamp).getTime();
      res = res.filter((a) => new Date(a.startTimestamp).getTime() <= toMs);
    }

    if (filter.offset !== undefined && filter.offset > 0) {
      res = res.slice(filter.offset);
    }
    if (filter.limit !== undefined && filter.limit > 0) {
      res = res.slice(0, filter.limit);
    }

    return res;
  }
}
