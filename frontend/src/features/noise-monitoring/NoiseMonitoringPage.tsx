/**
 * SILENTRA — Phase 4.3.1 Acoustic Alert & Noise Monitoring Dashboard
 * 
 * Enterprise facility-management dashboard for acoustic monitoring:
 * - Summary metrics derived from the canonical AlertRepository.
 * - Active alert queue with multi-parameter filtering and sorting.
 * - Deep alert inspector panel with immutable transition audit history.
 * - Resolved incident history view.
 * - Isolated DEMO violation simulation controls.
 * - Strict Data Provenance visibility (HARDWARE vs DEMO vs ESTIMATED).
 */

import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Volume2, RefreshCw, Layers } from 'lucide-react';
import { useAcousticAlertStore } from './store/useAcousticAlertStore';
import { AcousticAlertMetricsSummary } from './components/AcousticAlertMetricsSummary';
import { AcousticAlertFilterBar } from './components/AcousticAlertFilterBar';
import { AcousticAlertTable } from './components/AcousticAlertTable';
import { AcousticAlertDetailsPanel } from './components/AcousticAlertDetailsPanel';
import { AcousticAlertHistoryView } from './components/AcousticAlertHistoryView';
import { DemoAcousticAlertSimulator } from './components/DemoAcousticAlertSimulator';
import { AcousticAlertAnalyticsView } from './analytics/AcousticAlertAnalyticsView';

export const NoiseMonitoringPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const alertParam = searchParams.get('alert');
  const tabParam = searchParams.get('tab');
  const originParam = searchParams.get('origin');

  const { 
    refreshAlerts, 
    selectAlert,
    setActiveTab,
    setFilter,
    activeTab, 
    selectedAlertId 
  } = useAcousticAlertStore();

  useEffect(() => {
    refreshAlerts().then(() => {
      const state = useAcousticAlertStore.getState();
      if (originParam) {
        setFilter({ dataOrigin: originParam as any });
      }
      if (alertParam) {
        const match = state.activeAlerts.find(
          (a) => a.alertId === alertParam || a.alertId.startsWith(alertParam) || a.zoneId === alertParam
        ) || state.historicalAlerts.find(
          (a) => a.alertId === alertParam || a.alertId.startsWith(alertParam) || a.zoneId === alertParam
        );
        if (match) {
          selectAlert(match.alertId);
        } else if (alertParam === 'first' && state.activeAlerts.length > 0) {
          selectAlert(state.activeAlerts[0]!.alertId);
        }
      }
      if (tabParam === 'history') {
        setActiveTab('history');
      } else if (tabParam === 'analytics') {
        setActiveTab('analytics');
      }
    });
  }, [refreshAlerts, selectAlert, setActiveTab, setFilter, alertParam, tabParam, originParam]);

  return (
    <div className="space-y-4 max-w-[1720px] mx-auto pb-12">
      {/* 1. Page Title & Global Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-surface-border">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded bg-forest/10 text-forest">
              <Volume2 className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-surface-charcoal">
              Acoustic Intelligence & Alert Operations
            </h1>
          </div>
          <p className="text-xs text-surface-charcoal/70 mt-0.5">
            Real-time sound pressure level monitoring, zone threshold exceedance evaluation, and auditable incident lifecycle.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-surface-grey border border-surface-border text-xs text-surface-charcoal/70 font-medium">
            <Layers className="w-3.5 h-3.5 text-forest" />
            <span>Floor 1 · 3 Monitored Zones</span>
          </div>

          <button
            onClick={() => refreshAlerts()}
            title="Refresh alert repository data"
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded bg-white border border-surface-border text-surface-charcoal hover:bg-surface-grey transition-colors shadow-sm"
          >
            <RefreshCw className="w-3 h-3 text-forest" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* 2. Top Summary Metrics (5 Cards) */}
      <AcousticAlertMetricsSummary />

      {/* 3. Demonstration Control Bar */}
      <DemoAcousticAlertSimulator />

      {/* 4. Filter & Tab Toolbar */}
      <AcousticAlertFilterBar />

      {/* 5. Main Alert Workspace (Table / History / Analytics + Optional Details Side Panel) */}
      <div className={`grid grid-cols-1 ${selectedAlertId ? 'lg:grid-cols-12 gap-4' : 'gap-4'} items-start`}>
        {/* Left Column: Alerts Table, Resolved History, or Analytics */}
        <div className={selectedAlertId ? 'lg:col-span-7 xl:col-span-8' : 'w-full'}>
          {activeTab === 'active' && <AcousticAlertTable />}
          {activeTab === 'history' && <AcousticAlertHistoryView />}
          {activeTab === 'analytics' && <AcousticAlertAnalyticsView />}
        </div>

        {/* Right Column: Alert Details Inspector Panel */}
        {selectedAlertId && (
          <div className="lg:col-span-5 xl:col-span-4 sticky top-4">
            <AcousticAlertDetailsPanel />
          </div>
        )}
      </div>
    </div>
  );
};
