/**
 * SILENTRA — Acoustic Alert Repository Interface & Persistence Contracts
 * 
 * Defines the clean architectural boundary between the acoustic alert domain
 * and physical persistence implementations (In-Memory Development Adapter,
 * future PostgreSQL/FastAPI REST/WebSocket persistence).
 * 
 * STRICT CONTRACT RULES:
 * - Active alerts and resolved historical alerts are strictly partitioned.
 * - Resolved alerts are immutable; subsequent violations generate new events.
 * - Transitions are append-only audit records.
 * - Concurrency control is enforced via monotonic version checks.
 * - Hardware, demo, and estimated data origins are strictly preserved.
 */

import { 
  AcousticAlert, 
  AcousticAlertTransition, 
  AlertFilter, 
  AlertRetentionPolicy 
} from '../../../types/acoustic.ts';

/**
 * Concurrency conflict error thrown when an update encounters a version mismatch.
 */
export class AlertConcurrencyConflictError extends Error {
  constructor(
    public readonly alertId: string,
    public readonly expectedVersion: number,
    public readonly actualVersion: number,
    message?: string
  ) {
    super(
      message ??
      `Alert concurrency conflict on alert '${alertId}': expected version ${expectedVersion}, but current version is ${actualVersion}.`
    );
    this.name = 'AlertConcurrencyConflictError';
  }
}

/**
 * Default conservative retention policy.
 */
export const DEFAULT_ALERT_RETENTION_POLICY: AlertRetentionPolicy = {
  maxResolvedAlertsAgeDays: 30, // Retain resolved alerts for 30 days
  maxHistoricalAlertsCount: 1000, // Maximum historical alerts in buffer
  maxTransitionsPerAlert: 100, // Maximum transition records per alert
  autoPurgeResolved: false, // Default: manual purge trigger
};

/**
 * Alert Repository Interface.
 * 
 * Future FastAPI/SQLAlchemy implementations will implement this exact interface
 * without altering the acoustic intelligence domain or frontend state layer.
 */
export interface AlertRepository {
  /**
   * Persist a newly created alert. Fails if alert with same alertId already exists.
   */
  createAlert(alert: AcousticAlert): Promise<AcousticAlert>;

  /**
   * Update an existing active alert with optimistic concurrency check.
   */
  updateAlert(alert: AcousticAlert): Promise<AcousticAlert>;

  /**
   * Append an immutable transition record to the audit log.
   * Duplicate transitions (same transitionId or matching alertId + sequenceNumber) are ignored.
   */
  recordTransition(transition: AcousticAlertTransition): Promise<AcousticAlertTransition>;

  /**
   * Acknowledge an active alert by alertId.
   */
  acknowledgeAlert(
    alertId: string, 
    acknowledgedBy?: string, 
    notes?: string, 
    timestampMs?: number
  ): Promise<AcousticAlert | null>;

  /**
   * Resolve an active alert by alertId, archiving it to history.
   */
  resolveAlert(
    alertId: string, 
    reason?: string, 
    timestampMs?: number
  ): Promise<AcousticAlert | null>;

  /**
   * Retrieve an alert by its unique alertId (searches active and historical).
   */
  getAlertById(alertId: string): Promise<AcousticAlert | null>;

  /**
   * Retrieve an alert by its stable eventId.
   */
  getAlertByEventId(eventId: string): Promise<AcousticAlert | null>;

  /**
   * Retrieve currently active (unresolved) alerts matching optional filter criteria.
   */
  getActiveAlerts(filter?: AlertFilter): Promise<AcousticAlert[]>;

  /**
   * Retrieve resolved historical alerts matching optional filter criteria.
   */
  getHistoricalAlerts(filter?: AlertFilter): Promise<AcousticAlert[]>;

  /**
   * Retrieve audit transition records for a specific alert.
   */
  getTransitionsForAlert(alertId: string): Promise<AcousticAlertTransition[]>;

  /**
   * Retrieve all transition records matching optional filter criteria.
   */
  getAllTransitions(filter?: AlertFilter): Promise<AcousticAlertTransition[]>;

  /**
   * Prune resolved historical alerts and audit records based on retention policy.
   * Active alerts are NEVER purged.
   */
  applyRetentionPolicy(
    policy?: Partial<AlertRetentionPolicy>, 
    currentTimestampMs?: number
  ): Promise<{ purgedAlertsCount: number; purgedTransitionsCount: number }>;
}
