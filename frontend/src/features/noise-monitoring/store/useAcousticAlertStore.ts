/**
 * SILENTRA — Acoustic Alert Dashboard Reactive Store (Zustand)
 * 
 * Central reactive state for the Phase 4.3.1 Acoustic Alert Dashboard:
 * - Backed by the canonical AlertRepository interface and AcousticAlertEngine.
 * - Computes all dashboard metrics dynamically from actual repository data.
 * - Manages active and historical alert queries, filtering, sorting, and pagination.
 * - Handles alert selection and loads complete auditable transition histories.
 * - Executes lifecycle actions (acknowledgement) without stopping monitoring.
 * - Strictly isolates DEMO simulation from physical HARDWARE telemetry.
 */

import { create } from 'zustand';
import { 
  AcousticAlert, 
  AcousticAlertTransition, 
  AlertSeverity, 
  AlertLifecycleStatus,
  AcousticDataOrigin,
  AcousticReading 
} from '../../../types/acoustic.ts';
import { InMemoryAlertRepository } from '../domain/inMemoryAlertRepository.ts';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import {
  AlertCreatedPayload,
  AlertUpdatedPayload,
  AlertTransitionPayload,
} from '../../../services/realtime/types.ts';

export interface AlertSummaryMetrics {
  totalActive: number;
  criticalCount: number;
  warningCount: number;
  acknowledgedCount: number;
  resolvedRecentCount: number;
}

export interface AlertDashboardFilter {
  severity: 'ALL' | AlertSeverity;
  zoneId: 'ALL' | string;
  floorId: 'ALL' | string;
  status: 'ALL' | AlertLifecycleStatus;
  dataOrigin: 'ALL' | AcousticDataOrigin;
  searchQuery: string;
}

export type AlertSortField = 'severity' | 'timestamp' | 'observedDb';
export type AlertSortDirection = 'asc' | 'desc';

interface AcousticAlertState {
  // Underlying domain engines
  repository: InMemoryAlertRepository;
  engine: AcousticAlertEngine;

  // UI State
  activeAlerts: AcousticAlert[];
  historicalAlerts: AcousticAlert[];
  allTransitions: AcousticAlertTransition[];
  selectedAlertId: string | null;
  selectedAlert: AcousticAlert | null;
  selectedAlertTransitions: AcousticAlertTransition[];
  activeTab: 'active' | 'history' | 'analytics';

  // Metrics
  metrics: AlertSummaryMetrics;

  // Filtering & Sorting
  filter: AlertDashboardFilter;
  sortField: AlertSortField;
  sortDirection: AlertSortDirection;

  // Actions
  refreshAlerts: () => Promise<void>;
  selectAlert: (alertId: string | null) => Promise<void>;
  setFilter: (filter: Partial<AlertDashboardFilter>) => void;
  resetFilter: () => void;
  setSort: (field: AlertSortField, direction?: AlertSortDirection) => void;
  setActiveTab: (tab: 'active' | 'history' | 'analytics') => void;
  acknowledgeAlert: (alertId: string, notes?: string, acknowledgedBy?: string) => Promise<boolean>;

  // Demonstration Controls (Isolated DEMO mode only)
  simulateDemoAlert: (zoneId: string, severity: 'WARNING' | 'CRITICAL') => Promise<void>;
  simulateDemoRecovery: (zoneId: string) => Promise<void>;
  clearAllDemoAlerts: () => Promise<void>;

  // Real-Time Event Handlers
  handleRealtimeAlertCreated: (payload: AlertCreatedPayload, eventId: string, dataOrigin: string) => Promise<void>;
  handleRealtimeAlertUpdated: (payload: AlertUpdatedPayload, eventId: string) => Promise<void>;
  handleRealtimeAlertTransition: (payload: AlertTransitionPayload, eventId: string, eventType?: string) => Promise<void>;
}

// Global singleton repository and engine instance for frontend application lifecycle
export const alertRepositoryInstance = new InMemoryAlertRepository();
export const alertEngineInstance = new AcousticAlertEngine(alertRepositoryInstance);

// Initial demonstration seed (isolated DEMO data only)
let isDemoInitialized = false;
async function seedInitialDemoAlerts(_repo: InMemoryAlertRepository, engine: AcousticAlertEngine) {
  if (isDemoInitialized) return;
  isDemoInitialized = true;

  const now = Date.now();

  // 1. Demo Warning Alert in Zone 1A (Quiet Study)
  const z1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!;
  const r1: AcousticReading = {
    readingId: 'demo-read-init-01',
    sourceId: 'src-demo-01',
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    x: 6.0,
    y: 18.0,
    measuredDb: null,
    estimatedDb: 56.4,
    timestamp: new Date(now - 180000).toISOString(),
    dataOrigin: 'DEMO',
    calibrationStatus: 'SYNTHETIC',
    isVerifiedSpl: false,
  };
  engine.evaluateReading(r1, z1aConfig, now - 180000);
  engine.evaluateReading(r1, z1aConfig, now - 177000); // 3000ms duration -> triggers

  // 2. Demo Critical Alert in Zone 1B (Central Stacks)
  const z1bConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1b']!;
  const r2: AcousticReading = {
    readingId: 'demo-read-init-02',
    sourceId: 'src-demo-02',
    floorId: 'floor-1',
    zoneId: 'zone-1b',
    x: 18.0,
    y: 12.0,
    measuredDb: null,
    estimatedDb: 68.2,
    timestamp: new Date(now - 300000).toISOString(),
    dataOrigin: 'DEMO',
    calibrationStatus: 'SYNTHETIC',
    isVerifiedSpl: false,
  };
  engine.evaluateReading(r2, z1bConfig, now - 300000);
  engine.evaluateReading(r2, z1bConfig, now - 295000); // 5000ms duration -> triggers

  // Acknowledge the Zone 1B alert for operational realism
  const activeAlerts = engine.getActiveAlerts();
  const z1bAlert = activeAlerts.find((a) => a.zoneId === 'zone-1b');
  if (z1bAlert) {
    engine.acknowledgeAlert(z1bAlert.alertId, now - 200000, 'LIBRARIAN-02', 'Librarian investigating noise in stacks');
  }

  // 3. Demo Resolved Alert in Zone 1C (Collaborative Study Pods)
  const z1cConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1c']!;
  const r3: AcousticReading = {
    readingId: 'demo-read-init-03',
    sourceId: 'src-demo-03',
    floorId: 'floor-1',
    zoneId: 'zone-1c',
    x: 30.0,
    y: 10.0,
    measuredDb: null,
    estimatedDb: 70.0,
    timestamp: new Date(now - 600000).toISOString(),
    dataOrigin: 'DEMO',
    calibrationStatus: 'SYNTHETIC',
    isVerifiedSpl: false,
  };
  engine.evaluateReading(r3, z1cConfig, now - 600000);
  engine.evaluateReading(r3, z1cConfig, now - 592000); // triggers
  const z1cAlert = engine.getActiveAlerts().find((a) => a.zoneId === 'zone-1c');
  if (z1cAlert) {
    engine.resolveAlert(z1cAlert.alertId, now - 450000, 'Group presentation completed; noise returned to ambient level');
  }

  // 4. Demo Historical Alert from 1 day ago (Zone 1A)
  const past1Ms = now - 86400000;
  const histAlert1: AcousticAlert = {
    alertId: 'demo-alert-hist-01',
    eventId: 'demo-event-hist-01',
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    zoneCode: 'ZN-01A',
    alertLevel: 'WARNING',
    alertSeverity: 'WARNING',
    lifecycleStatus: 'RESOLVED',
    thresholdDb: 55.0,
    triggerThresholdDb: 55.0,
    recoveryThresholdDb: 52.0,
    observedDb: 51.5,
    maxObservedDb: 57.2,
    startTimestamp: new Date(past1Ms).toISOString(),
    lastUpdateTimestamp: new Date(past1Ms + 180000).toISOString(),
    durationMs: 180000,
    cumulativeExceedanceDurationMs: 120000,
    recoveryDurationMs: 60000,
    dataOrigin: 'DEMO',
    isVerifiedSpl: false,
    calibrationStatus: 'SYNTHETIC',
    measurementProvenance: {
      dataOrigin: 'DEMO',
      calibrationStatus: 'SYNTHETIC',
      isVerifiedSpl: false,
      sourceId: 'src-demo-01',
    },
    sourceIds: ['src-demo-01'],
    acknowledgementStatus: 'UNACKNOWLEDGED',
    resolvedAt: new Date(past1Ms + 180000).toISOString(),
    version: 3,
    sequenceNumber: 3,
    notes: 'Brief conversation in Quiet Study carrels resolved naturally',
  };
  await _repo.createAlert(histAlert1);
  await _repo.resolveAlert(histAlert1.alertId, 'Hysteresis recovery duration met', past1Ms + 180000);

  // 5. Demo Historical Alert from 3 days ago (Zone 1B - escalated to critical then resolved)
  const past3Ms = now - 3 * 86400000;
  const histAlert2: AcousticAlert = {
    alertId: 'demo-alert-hist-02',
    eventId: 'demo-event-hist-02',
    floorId: 'floor-1',
    zoneId: 'zone-1b',
    zoneCode: 'ZN-01B',
    alertLevel: 'CRITICAL',
    alertSeverity: 'CRITICAL',
    lifecycleStatus: 'RESOLVED',
    thresholdDb: 67.0,
    triggerThresholdDb: 67.0,
    recoveryThresholdDb: 65.0,
    observedDb: 58.0,
    maxObservedDb: 71.4,
    startTimestamp: new Date(past3Ms).toISOString(),
    lastUpdateTimestamp: new Date(past3Ms + 420000).toISOString(),
    durationMs: 420000,
    cumulativeExceedanceDurationMs: 360000,
    recoveryDurationMs: 60000,
    dataOrigin: 'DEMO',
    isVerifiedSpl: false,
    calibrationStatus: 'SYNTHETIC',
    measurementProvenance: {
      dataOrigin: 'DEMO',
      calibrationStatus: 'SYNTHETIC',
      isVerifiedSpl: false,
      sourceId: 'src-demo-02',
    },
    sourceIds: ['src-demo-02'],
    acknowledgementStatus: 'ACKNOWLEDGED',
    acknowledgedAt: new Date(past3Ms + 120000).toISOString(),
    acknowledgedBy: 'LIBRARIAN-01',
    resolvedAt: new Date(past3Ms + 420000).toISOString(),
    version: 4,
    sequenceNumber: 4,
    notes: 'Heavy book cart transit in main aisle',
  };
  await _repo.createAlert(histAlert2);
  await _repo.recordTransition({
    transitionId: 'demo-trans-hist-02-esc',
    alertId: histAlert2.alertId,
    eventId: histAlert2.eventId,
    floorId: 'floor-1',
    zoneId: 'zone-1b',
    zoneCode: 'ZN-01B',
    previousStatus: 'WARNING',
    newStatus: 'ESCALATED',
    previousSeverity: 'WARNING',
    newSeverity: 'CRITICAL',
    triggeringReadingId: 'demo-read-hist-02',
    observedDb: 71.4,
    thresholdDb: 67.0,
    transitionTimestamp: new Date(past3Ms + 60000).toISOString(),
    transitionTimestampMs: past3Ms + 60000,
    dataOrigin: 'DEMO',
    reason: 'Sustained exceedance above critical threshold',
    sequenceNumber: 2,
    version: 2,
  });
  await _repo.resolveAlert(histAlert2.alertId, 'Book cart relocated to storage', past3Ms + 420000);

  // 6. Demo Historical Alert from 5 days ago (Zone 1A)
  const past5Ms = now - 5 * 86400000;
  const histAlert3: AcousticAlert = {
    alertId: 'demo-alert-hist-03',
    eventId: 'demo-event-hist-03',
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    zoneCode: 'ZN-01A',
    alertLevel: 'WARNING',
    alertSeverity: 'WARNING',
    lifecycleStatus: 'RESOLVED',
    thresholdDb: 55.0,
    triggerThresholdDb: 55.0,
    recoveryThresholdDb: 52.0,
    observedDb: 50.8,
    maxObservedDb: 56.8,
    startTimestamp: new Date(past5Ms).toISOString(),
    lastUpdateTimestamp: new Date(past5Ms + 240000).toISOString(),
    durationMs: 240000,
    cumulativeExceedanceDurationMs: 180000,
    recoveryDurationMs: 60000,
    dataOrigin: 'DEMO',
    isVerifiedSpl: false,
    calibrationStatus: 'SYNTHETIC',
    measurementProvenance: {
      dataOrigin: 'DEMO',
      calibrationStatus: 'SYNTHETIC',
      isVerifiedSpl: false,
      sourceId: 'src-demo-01',
    },
    sourceIds: ['src-demo-01'],
    acknowledgementStatus: 'UNACKNOWLEDGED',
    resolvedAt: new Date(past5Ms + 240000).toISOString(),
    version: 3,
    sequenceNumber: 3,
    notes: 'Mobile phone ringtone in carrels',
  };
  await _repo.createAlert(histAlert3);
  await _repo.resolveAlert(histAlert3.alertId, 'Call silenced by user', past5Ms + 240000);
}

// Compute metrics from actual alert collections
function calculateMetrics(active: AcousticAlert[], historical: AcousticAlert[]): AlertSummaryMetrics {
  const criticalCount = active.filter((a) => a.alertSeverity === 'CRITICAL' || a.alertLevel === 'CRITICAL').length;
  const warningCount = active.filter((a) => a.alertSeverity === 'WARNING' || a.alertLevel === 'WARNING').length;
  const acknowledgedCount = active.filter((a) => a.acknowledgementStatus === 'ACKNOWLEDGED').length;
  const resolvedRecentCount = historical.length;

  return {
    totalActive: active.length,
    criticalCount,
    warningCount,
    acknowledgedCount,
    resolvedRecentCount,
  };
}

const DEFAULT_FILTER: AlertDashboardFilter = {
  severity: 'ALL',
  zoneId: 'ALL',
  floorId: 'ALL',
  status: 'ALL',
  dataOrigin: 'ALL',
  searchQuery: '',
};

export const useAcousticAlertStore = create<AcousticAlertState>((set, get) => {
  // Self-initialize demo seed
  seedInitialDemoAlerts(alertRepositoryInstance, alertEngineInstance);

  return {
    repository: alertRepositoryInstance,
    engine: alertEngineInstance,

    activeAlerts: [],
    historicalAlerts: [],
    allTransitions: [],
    selectedAlertId: null,
    selectedAlert: null,
    selectedAlertTransitions: [],
    activeTab: 'active',

    metrics: {
      totalActive: 0,
      criticalCount: 0,
      warningCount: 0,
      acknowledgedCount: 0,
      resolvedRecentCount: 0,
    },

    filter: { ...DEFAULT_FILTER },
    sortField: 'severity',
    sortDirection: 'desc',

    refreshAlerts: async () => {
      const { repository } = get();
      const active = await repository.getActiveAlerts();
      const historical = await repository.getHistoricalAlerts();
      const allTransitions = await repository.getAllTransitions();
      const metrics = calculateMetrics(active, historical);

      const { selectedAlertId } = get();
      let selectedAlert = null;
      let selectedAlertTransitions: AcousticAlertTransition[] = [];

      if (selectedAlertId) {
        selectedAlert = await repository.getAlertById(selectedAlertId);
        if (selectedAlert) {
          selectedAlertTransitions = await repository.getTransitionsForAlert(selectedAlertId);
        }
      }

      set({
        activeAlerts: active,
        historicalAlerts: historical,
        allTransitions,
        metrics,
        selectedAlert,
        selectedAlertTransitions,
      });
    },

    selectAlert: async (alertId) => {
      if (!alertId) {
        set({ selectedAlertId: null, selectedAlert: null, selectedAlertTransitions: [] });
        return;
      }

      const { repository } = get();
      const alert = await repository.getAlertById(alertId);
      const transitions = await repository.getTransitionsForAlert(alertId);

      set({
        selectedAlertId: alertId,
        selectedAlert: alert,
        selectedAlertTransitions: transitions,
      });
    },

    setFilter: (newFilter) => {
      set((state) => ({
        filter: { ...state.filter, ...newFilter },
      }));
    },

    resetFilter: () => {
      set({ filter: { ...DEFAULT_FILTER } });
    },

    setSort: (field, direction) => {
      set((state) => {
        const nextDirection = direction || (state.sortField === field && state.sortDirection === 'desc' ? 'asc' : 'desc');
        return {
          sortField: field,
          sortDirection: nextDirection,
        };
      });
    },

    setActiveTab: (tab) => {
      set({ activeTab: tab });
    },

    acknowledgeAlert: async (alertId, notes = 'Acknowledged via Dashboard', acknowledgedBy = 'LIBRARIAN') => {
      const { engine, refreshAlerts } = get();
      const success = engine.acknowledgeAlert(alertId, Date.now(), acknowledgedBy, notes);
      if (success) {
        await refreshAlerts();
      }
      return success;
    },

    simulateDemoAlert: async (zoneId, severity) => {
      const { engine, refreshAlerts } = get();
      const config = INITIAL_ZONE_ACOUSTIC_CONFIGS[zoneId];
      if (!config) return;

      const now = Date.now();
      const targetDb = severity === 'CRITICAL' ? config.criticalThresholdDb + 2.5 : config.warningThresholdDb + 1.8;

      const reading: AcousticReading = {
        readingId: `sim-demo-${zoneId}-${now}`,
        sourceId: `src-demo-${zoneId}`,
        floorId: 'floor-1',
        zoneId,
        x: 10.0,
        y: 10.0,
        measuredDb: null,
        estimatedDb: targetDb,
        timestamp: new Date(now).toISOString(),
        dataOrigin: 'DEMO',
        calibrationStatus: 'SYNTHETIC',
        isVerifiedSpl: false,
      };

      // Sustained exceedance: call twice to meet required duration
      engine.evaluateReading(reading, config, now);
      engine.evaluateReading(reading, config, now + config.requiredExceedanceDurationMs);

      await refreshAlerts();
    },

    simulateDemoRecovery: async (zoneId) => {
      const { engine, refreshAlerts } = get();
      const config = INITIAL_ZONE_ACOUSTIC_CONFIGS[zoneId];
      if (!config) return;

      const now = Date.now();
      const recoveryDb = config.warningRecoveryThresholdDb - 3.0; // Well below recovery

      const reading: AcousticReading = {
        readingId: `sim-rec-${zoneId}-${now}`,
        sourceId: `src-demo-${zoneId}`,
        floorId: 'floor-1',
        zoneId,
        x: 10.0,
        y: 10.0,
        measuredDb: null,
        estimatedDb: recoveryDb,
        timestamp: new Date(now).toISOString(),
        dataOrigin: 'DEMO',
        calibrationStatus: 'SYNTHETIC',
        isVerifiedSpl: false,
      };

      engine.evaluateReading(reading, config, now);
      engine.evaluateReading(reading, config, now + config.requiredRecoveryDurationMs);

      await refreshAlerts();
    },

    clearAllDemoAlerts: async () => {
      const { repository, engine, refreshAlerts } = get();
      repository.clear();
      engine.resetAll();
      await refreshAlerts();
    },

    handleRealtimeAlertCreated: async (payload, eventId, dataOrigin) => {
      const { repository, refreshAlerts } = get();
      const existing = await repository.getAlertById(payload.alert_id);
      if (existing) return;

      const origin = (dataOrigin === 'HARDWARE' ? 'HARDWARE' : 'DEMO') as AcousticDataOrigin;
      const severity = (payload.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING') as AlertSeverity;
      const zoneId = payload.zone_id || 'zone-1a';
      const config = INITIAL_ZONE_ACOUSTIC_CONFIGS[zoneId];
      const thresholdDb = config ? (severity === 'CRITICAL' ? config.criticalThresholdDb : config.warningThresholdDb) : 55.0;

      const alert: AcousticAlert = {
        alertId: payload.alert_id,
        eventId: eventId || payload.alert_id,
        floorId: 'floor-1',
        zoneId,
        zoneCode: zoneId.toUpperCase(),
        alertLevel: severity,
        alertSeverity: severity,
        lifecycleStatus: severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
        thresholdDb,
        triggerThresholdDb: thresholdDb,
        recoveryThresholdDb: thresholdDb - 3.0,
        observedDb: thresholdDb + 2.0,
        maxObservedDb: thresholdDb + 2.0,
        startTimestamp: payload.created_at || new Date().toISOString(),
        lastUpdateTimestamp: payload.created_at || new Date().toISOString(),
        durationMs: 0,
        cumulativeExceedanceDurationMs: 0,
        recoveryDurationMs: 0,
        dataOrigin: origin,
        isVerifiedSpl: origin === 'HARDWARE',
        calibrationStatus: origin === 'HARDWARE' ? 'FIELD_CALIBRATED' : 'SYNTHETIC',
        measurementProvenance: {
          dataOrigin: origin,
          calibrationStatus: origin === 'HARDWARE' ? 'FIELD_CALIBRATED' : 'SYNTHETIC',
          isVerifiedSpl: origin === 'HARDWARE',
          sourceId: payload.device_id || null,
        },
        sourceIds: payload.device_id ? [payload.device_id] : [],
        acknowledgementStatus: 'UNACKNOWLEDGED',
        version: 1,
        sequenceNumber: 1,
        notes: payload.message,
      };

      try {
        await repository.createAlert(alert);
        await refreshAlerts();
      } catch (err) {
        console.warn('[useAcousticAlertStore] Error ingesting realtime alert creation:', err);
      }
    },

    handleRealtimeAlertUpdated: async (payload, _eventId) => {
      const { repository, refreshAlerts } = get();
      const existing = await repository.getAlertById(payload.alert_id);
      if (!existing) return;

      const updated: AcousticAlert = {
        ...existing,
        lastUpdateTimestamp: payload.updated_at || new Date().toISOString(),
        version: existing.version + 1,
        sequenceNumber: existing.sequenceNumber + 1,
        notes: payload.details ? `${existing.notes || ''} | ${payload.details}` : existing.notes,
      };

      try {
        await repository.updateAlert(updated);
        await refreshAlerts();
      } catch (err) {
        console.warn('[useAcousticAlertStore] Error updating realtime alert:', err);
      }
    },

    handleRealtimeAlertTransition: async (payload, _eventId, eventType) => {
      const { repository, refreshAlerts } = get();
      const timestampMs = payload.timestamp ? new Date(payload.timestamp).getTime() : Date.now();
      const action = (payload.action || (eventType === 'alert.acknowledged' ? 'ACKNOWLEDGE' : eventType === 'alert.resolved' ? 'RESOLVE' : '')).toUpperCase();
      if (action === 'ACKNOWLEDGE') {
        await repository.acknowledgeAlert(payload.alert_id, payload.operator || 'OPERATOR', payload.notes, timestampMs);
      } else if (action === 'RESOLVE') {
        await repository.resolveAlert(payload.alert_id, payload.notes || 'Resolved via realtime stream', timestampMs);
      }
      await refreshAlerts();
    },
  };
});
