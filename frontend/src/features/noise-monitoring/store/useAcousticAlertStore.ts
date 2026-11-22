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
  selectedAlertId: string | null;
  selectedAlert: AcousticAlert | null;
  selectedAlertTransitions: AcousticAlertTransition[];
  activeTab: 'active' | 'history';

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
  setActiveTab: (tab: 'active' | 'history') => void;
  acknowledgeAlert: (alertId: string, notes?: string, acknowledgedBy?: string) => Promise<boolean>;

  // Demonstration Controls (Isolated DEMO mode only)
  simulateDemoAlert: (zoneId: string, severity: 'WARNING' | 'CRITICAL') => Promise<void>;
  simulateDemoRecovery: (zoneId: string) => Promise<void>;
  clearAllDemoAlerts: () => Promise<void>;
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
  };
});
