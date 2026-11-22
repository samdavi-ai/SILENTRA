/**
 * SILENTRA — Acoustic Alert Analytics & Historical Intelligence View
 * 
 * Enterprise analytical workspace:
 * - Dynamic summary KPIs calculated directly from canonical AlertRepository records.
 * - Time-series trend analysis (hourly/daily alert frequency & peak SPL).
 * - Zone-by-zone architectural comparison across ZN-01A, ZN-01B, and ZN-01C.
 * - Exceedance duration, recovery, escalation, and operator acknowledgement analytics.
 * - Strict Data Origin partitioning (HARDWARE, DEMO, ESTIMATED).
 * - Interactive chart bucket selection with underlying alert record drill-down.
 * - Deep navigation into the existing alert details inspector.
 */

import React, { useState, useMemo } from 'react';
import { 
  BarChart3, 
  Calendar, 
  Filter, 
  RotateCcw, 
  Volume2, 
  AlertOctagon, 
  AlertTriangle, 
  CheckCircle2, 
  Clock, 
  Layers, 
  Cpu, 
  Sparkles, 
  ExternalLink,
  Info
} from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';
import { 
  AlertAnalyticsFilter, 
  AnalyticsTimeRange, 
  TimeSeriesBucket 
} from './types.ts';
import { calculateAlertAnalytics } from './alertAnalyticsEngine.ts';
import { TimeSeriesAlertTrendChart } from './TimeSeriesAlertTrendChart';
import { ZoneComparisonMatrix } from './ZoneComparisonMatrix';
import { DurationSeverityMetricsCard } from './DurationSeverityMetricsCard';
import { 
  AlertSeverity, 
  AcousticDataOrigin 
} from '../../../types/acoustic.ts';
import { cn } from '../../../lib/utils';

export const AcousticAlertAnalyticsView: React.FC = () => {
  const { 
    activeAlerts, 
    historicalAlerts, 
    allTransitions,
    selectAlert,
    selectedAlertId
  } = useAcousticAlertStore();

  // Combine active and historical alerts
  const combinedAlerts = useMemo(() => {
    return [...activeAlerts, ...historicalAlerts];
  }, [activeAlerts, historicalAlerts]);

  // Analytics filter state
  const [filter, setFilter] = useState<AlertAnalyticsFilter>({
    timeRange: '7d',
    floorId: 'ALL',
    zoneId: 'ALL',
    severity: 'ALL',
    dataOrigin: 'ALL',
    status: 'ALL',
    searchQuery: '',
  });

  // Selected chart bucket for drill-down inspection
  const [selectedBucket, setSelectedBucket] = useState<TimeSeriesBucket | null>(null);

  // Compute analytics deterministically
  const analyticsResult = useMemo(() => {
    return calculateAlertAnalytics(
      combinedAlerts,
      allTransitions,
      filter,
      Date.now()
    );
  }, [combinedAlerts, allTransitions, filter]);

  const { metrics, timeSeriesBuckets, zoneSummaries, durationSeverity } = analyticsResult;

  // Filter alerts for the drill-down table
  const drillDownAlerts = useMemo(() => {
    if (selectedBucket) {
      return selectedBucket.events;
    }
    return analyticsResult.matchingAlerts;
  }, [selectedBucket, analyticsResult.matchingAlerts]);

  // Reset filters
  const handleResetFilter = () => {
    setFilter({
      timeRange: '7d',
      floorId: 'ALL',
      zoneId: 'ALL',
      severity: 'ALL',
      dataOrigin: 'ALL',
      status: 'ALL',
      searchQuery: '',
    });
    setSelectedBucket(null);
  };

  return (
    <div className="space-y-4">
      {/* 1. Analytics Filter & Preset Toolbar */}
      <div className="bg-white p-3.5 rounded-lg border border-surface-border shadow-sm space-y-3">
        {/* Top: Provenance Notice & Time Range Selector */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Provenance Badge */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-surface-charcoal/70 uppercase tracking-wider">
              Data Provenance Scope:
            </span>
            {filter.dataOrigin === 'HARDWARE' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-forest/10 text-forest border border-forest/30">
                <Cpu className="w-3 h-3 text-forest" />
                <span>PHYSICAL HARDWARE (CALIBRATED ONLY)</span>
              </span>
            ) : filter.dataOrigin === 'DEMO' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-[#D9A441]/10 text-[#D9A441] border border-[#D9A441]/30">
                <Sparkles className="w-3 h-3 text-[#D9A441]" />
                <span>SYNTHETIC DEMO SIMULATION</span>
              </span>
            ) : filter.dataOrigin === 'ESTIMATED' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-surface-charcoal/10 text-surface-charcoal border border-surface-border">
                <Info className="w-3 h-3 text-surface-charcoal/70" />
                <span>SPATIAL MODEL ESTIMATION</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-surface-grey text-surface-charcoal/80 border border-surface-border">
                <Layers className="w-3 h-3 text-surface-charcoal/60" />
                <span>ALL DATA ORIGINS</span>
              </span>
            )}
          </div>

          {/* Time Range Selector Pills */}
          <div className="flex items-center p-1 bg-surface-grey rounded-lg border border-surface-border">
            {(['24h', '7d', '30d', 'custom'] as AnalyticsTimeRange[]).map((range) => {
              const labelMap: Record<AnalyticsTimeRange, string> = {
                '24h': 'Last 24 Hours',
                '7d': 'Last 7 Days',
                '30d': 'Last 30 Days',
                'custom': 'Custom Range',
              };
              const isSelected = filter.timeRange === range;
              return (
                <button
                  key={range}
                  onClick={() => {
                    setFilter((prev) => ({ ...prev, timeRange: range }));
                    setSelectedBucket(null);
                  }}
                  className={cn(
                    "px-2.5 py-1 text-xs font-semibold rounded-md transition-colors",
                    isSelected
                      ? "bg-white text-forest shadow-sm"
                      : "text-surface-charcoal/70 hover:text-surface-charcoal"
                  )}
                >
                  {labelMap[range]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Date Range Picker (if custom selected) */}
        {filter.timeRange === 'custom' && (
          <div className="pt-2 border-t border-surface-border/60 flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1 text-surface-charcoal/70">
              <Calendar className="w-3.5 h-3.5 text-forest" />
              <span>Custom Date Range:</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-surface-charcoal/60">From:</label>
              <input
                type="datetime-local"
                value={filter.customStartDate || ''}
                onChange={(e) => setFilter((prev) => ({ ...prev, customStartDate: e.target.value }))}
                className="px-2 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-surface-charcoal/60">To:</label>
              <input
                type="datetime-local"
                value={filter.customEndDate || ''}
                onChange={(e) => setFilter((prev) => ({ ...prev, customEndDate: e.target.value }))}
                className="px-2 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal"
              />
            </div>
          </div>
        )}

        {/* Dropdown Filters */}
        <div className="pt-2 border-t border-surface-border/60 flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 text-surface-charcoal/60 text-[11px] font-medium mr-1">
            <Filter className="w-3 h-3" />
            <span>Filters:</span>
          </div>

          {/* Severity */}
          <select
            value={filter.severity}
            onChange={(e) => {
              setFilter((prev) => ({ ...prev, severity: e.target.value as 'ALL' | AlertSeverity }));
              setSelectedBucket(null);
            }}
            className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
          >
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">Critical Only</option>
            <option value="WARNING">Warning Only</option>
          </select>

          {/* Zone */}
          <select
            value={filter.zoneId}
            onChange={(e) => {
              setFilter((prev) => ({ ...prev, zoneId: e.target.value }));
              setSelectedBucket(null);
            }}
            className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
          >
            <option value="ALL">All Monitored Zones</option>
            <option value="zone-1a">ZN-01A (Quiet Study)</option>
            <option value="zone-1b">ZN-01B (Central Stacks)</option>
            <option value="zone-1c">ZN-01C (Collaborative Pods)</option>
          </select>

          {/* Data Origin */}
          <select
            value={filter.dataOrigin}
            onChange={(e) => {
              setFilter((prev) => ({ ...prev, dataOrigin: e.target.value as 'ALL' | AcousticDataOrigin }));
              setSelectedBucket(null);
            }}
            className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest font-medium"
          >
            <option value="ALL">All Origins (Unified)</option>
            <option value="HARDWARE">Physical HARDWARE Only</option>
            <option value="DEMO">Synthetic DEMO Only</option>
            <option value="ESTIMATED">Model ESTIMATED Only</option>
          </select>

          {/* Status */}
          <select
            value={filter.status}
            onChange={(e) => {
              setFilter((prev) => ({ ...prev, status: e.target.value as any }));
              setSelectedBucket(null);
            }}
            className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active Incidents</option>
            <option value="RESOLVED">Resolved Archive</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
          </select>

          {/* Reset Action */}
          <button
            onClick={handleResetFilter}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-surface-grey border border-surface-border text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-warm transition-colors ml-auto text-[11px]"
            title="Reset all analytics filters"
          >
            <RotateCcw className="w-3 h-3 text-forest" />
            <span>Reset Filters</span>
          </button>
        </div>
      </div>

      {/* 2. Uncalibrated Hardware Standby Notice (if HARDWARE selected) */}
      {filter.dataOrigin === 'HARDWARE' && (
        <div className="p-4 rounded-lg bg-surface-warm border border-surface-border flex items-start gap-3 shadow-sm">
          <div className="p-2 rounded bg-surface-charcoal/10 text-surface-charcoal">
            <Cpu className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold text-surface-charcoal uppercase tracking-wider">
                Physical Hardware in Uncalibrated Standby
              </h4>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-surface-charcoal/10 text-surface-charcoal font-semibold">
                isVerifiedSpl = false
              </span>
            </div>
            <p className="text-xs text-surface-charcoal/70">
              The physical INMP441 microphone has not undergone NIST-traceable in-situ acoustic calibration.
              In strict adherence to SILENTRA data integrity protocols, uncalibrated hardware readings cannot formulate
              verified sound pressure level (dB SPL) alert events or contaminate compliance analytics.
            </p>
          </div>
        </div>
      )}

      {/* 3. Summary KPI Metrics (8 Cards) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {/* Total Events */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1">
          <div className="text-[10px] uppercase font-semibold text-surface-charcoal/60 tracking-wider">
            Total Events
          </div>
          <div className="text-xl font-bold text-surface-charcoal">
            {metrics.totalEvents}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            {metrics.activeEvents} Active · {metrics.resolvedEvents} Resolved
          </div>
        </div>

        {/* Critical Events */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1 border-l-4 border-l-[#D95757]">
          <div className="text-[10px] uppercase font-semibold text-[#D95757] tracking-wider flex items-center gap-1">
            <AlertOctagon className="w-3 h-3" />
            <span>Critical</span>
          </div>
          <div className="text-xl font-bold text-surface-charcoal">
            {metrics.criticalEvents}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            High severity violations
          </div>
        </div>

        {/* Warning Events */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1 border-l-4 border-l-[#D9A441]">
          <div className="text-[10px] uppercase font-semibold text-[#D9A441] tracking-wider flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />
            <span>Warning</span>
          </div>
          <div className="text-xl font-bold text-surface-charcoal">
            {metrics.warningEvents}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            Moderate threshold breaches
          </div>
        </div>

        {/* Resolved Events */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1 border-l-4 border-l-forest">
          <div className="text-[10px] uppercase font-semibold text-forest tracking-wider flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" />
            <span>Resolved</span>
          </div>
          <div className="text-xl font-bold text-surface-charcoal">
            {metrics.resolvedEvents}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            Hysteresis cleared
          </div>
        </div>

        {/* Avg Exceedance Duration */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1">
          <div className="text-[10px] uppercase font-semibold text-surface-charcoal/60 tracking-wider flex items-center gap-1">
            <Clock className="w-3 h-3 text-forest" />
            <span>Avg Duration</span>
          </div>
          <div className="text-lg font-bold font-mono text-surface-charcoal">
            {metrics.formattedAvgExceedanceDuration}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            Mean breach span
          </div>
        </div>

        {/* Max Observed Decibels */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1">
          <div className="text-[10px] uppercase font-semibold text-surface-charcoal/60 tracking-wider flex items-center gap-1">
            <Volume2 className="w-3 h-3 text-[#D95757]" />
            <span>Peak SPL</span>
          </div>
          <div className="text-lg font-bold text-surface-charcoal">
            {metrics.maxObservedDb > 0 ? `${metrics.maxObservedDb.toFixed(1)} dB` : 'N/A'}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            Maximum observed level
          </div>
        </div>

        {/* Avg Resolution Duration */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1">
          <div className="text-[10px] uppercase font-semibold text-surface-charcoal/60 tracking-wider flex items-center gap-1">
            <Clock className="w-3 h-3 text-forest" />
            <span>Avg Resolve</span>
          </div>
          <div className="text-lg font-bold font-mono text-surface-charcoal">
            {metrics.formattedAvgResolutionDuration}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            Time to resolution
          </div>
        </div>

        {/* Most Frequently Affected Zone */}
        <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-1">
          <div className="text-[10px] uppercase font-semibold text-surface-charcoal/60 tracking-wider flex items-center gap-1">
            <Layers className="w-3 h-3 text-forest" />
            <span>Top Zone</span>
          </div>
          <div className="text-lg font-bold font-mono text-surface-charcoal truncate">
            {metrics.mostFrequentlyAffectedZone?.zoneCode || 'None'}
          </div>
          <div className="text-[10px] text-surface-charcoal/50">
            {metrics.mostFrequentlyAffectedZone ? `${metrics.mostFrequentlyAffectedZone.count} breaches` : '0 breaches'}
          </div>
        </div>
      </div>

      {/* 4. Time-Series Timeline Chart */}
      <TimeSeriesAlertTrendChart
        buckets={timeSeriesBuckets}
        selectedBucket={selectedBucket}
        onSelectBucket={setSelectedBucket}
        timeRangeLabel={
          filter.timeRange === '24h'
            ? 'Last 24 Hours'
            : filter.timeRange === '7d'
            ? 'Last 7 Days'
            : filter.timeRange === '30d'
            ? 'Last 30 Days'
            : 'Custom Range'
        }
      />

      {/* 5. Zone Comparison Matrix & Duration/Severity Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <ZoneComparisonMatrix
            zoneSummaries={zoneSummaries}
            onSelectZone={(zId) => setFilter((prev) => ({ ...prev, zoneId: zId }))}
            selectedZoneId={filter.zoneId}
          />
        </div>
        <div className="lg:col-span-5">
          <DurationSeverityMetricsCard
            durationSeverity={durationSeverity}
            totalEvents={metrics.totalEvents}
          />
        </div>
      </div>

      {/* 6. Drill-Down Underlying Alert Records Table */}
      <div className="bg-white rounded-lg border border-surface-border shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-surface-border bg-surface-warm/40 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-forest" />
            <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
              Underlying Incident Records
            </h3>
            <span className="text-[11px] text-surface-charcoal/60">
              ({drillDownAlerts.length} {drillDownAlerts.length === 1 ? 'record' : 'records'} matching criteria)
            </span>
          </div>

          {selectedBucket && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="font-semibold text-forest">
                Filtered to interval: {selectedBucket.displayLabel}
              </span>
              <button
                onClick={() => setSelectedBucket(null)}
                className="text-[10px] text-surface-charcoal/60 underline hover:text-surface-charcoal"
              >
                Show All Intervals
              </button>
            </div>
          )}
        </div>

        {drillDownAlerts.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Volume2 className="w-8 h-8 text-surface-charcoal/30 mx-auto" />
            <h4 className="text-xs font-semibold text-surface-charcoal">No Matching Records</h4>
            <p className="text-[11px] text-surface-charcoal/60 max-w-sm mx-auto">
              No alert records match the selected time boundary, zone, and data origin filter.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-grey border-b border-surface-border text-surface-charcoal/70 uppercase text-[10px] tracking-wider font-semibold">
                  <th className="py-2.5 px-3">Alert ID / Event ID</th>
                  <th className="py-2.5 px-3">Zone</th>
                  <th className="py-2.5 px-3">Severity</th>
                  <th className="py-2.5 px-3">Peak Level</th>
                  <th className="py-2.5 px-3">Duration</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Provenance</th>
                  <th className="py-2.5 px-3">Timestamp (UTC)</th>
                  <th className="py-2.5 px-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {drillDownAlerts.map((alert) => {
                  const isSelected = selectedAlertId === alert.alertId;
                  const isCritical = alert.alertSeverity === 'CRITICAL' || alert.alertLevel === 'CRITICAL';

                  return (
                    <tr
                      key={alert.alertId}
                      className={cn(
                        "transition-colors hover:bg-surface-warm/80",
                        isSelected && "bg-forest/5 font-medium border-l-4 border-l-forest"
                      )}
                    >
                      {/* ID */}
                      <td className="py-2.5 px-3 font-mono text-xs whitespace-nowrap">
                        <div className="font-semibold text-surface-charcoal truncate max-w-[140px]" title={alert.alertId}>
                          {alert.alertId}
                        </div>
                        <div className="text-[10px] text-surface-charcoal/50 truncate max-w-[140px]" title={alert.eventId}>
                          {alert.eventId}
                        </div>
                      </td>

                      {/* Zone */}
                      <td className="py-2.5 px-3 font-semibold text-surface-charcoal whitespace-nowrap">
                        {alert.zoneCode}
                      </td>

                      {/* Severity */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1",
                            isCritical
                              ? "bg-[#D95757]/10 text-[#D95757] border border-[#D95757]/30"
                              : "bg-[#D9A441]/10 text-[#D9A441] border border-[#D9A441]/30"
                          )}
                        >
                          {isCritical ? <AlertOctagon className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                          <span>{alert.alertSeverity}</span>
                        </span>
                      </td>

                      {/* Peak Level */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="font-bold text-surface-charcoal">
                          {(alert.maxObservedDb || alert.observedDb || 0).toFixed(1)} dB
                        </span>
                      </td>

                      {/* Duration */}
                      <td className="py-2.5 px-3 font-mono text-surface-charcoal whitespace-nowrap">
                        {Math.round(alert.durationMs / 1000)}s
                      </td>

                      {/* Status */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-surface-grey border border-surface-border text-surface-charcoal/80">
                          {alert.lifecycleStatus}
                        </span>
                      </td>

                      {/* Provenance */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-surface-warm border border-surface-border text-surface-charcoal/70">
                          {alert.dataOrigin}
                        </span>
                      </td>

                      {/* Timestamp */}
                      <td className="py-2.5 px-3 font-mono text-[11px] text-surface-charcoal/70 whitespace-nowrap">
                        {new Date(alert.startTimestamp).toLocaleDateString()} {new Date(alert.startTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>

                      {/* Inspect Button */}
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          onClick={() => selectAlert(alert.alertId)}
                          className="px-2 py-1 rounded text-[11px] font-semibold bg-white border border-surface-border text-forest hover:bg-forest hover:text-white transition-colors shadow-sm inline-flex items-center gap-1"
                        >
                          <span>Inspect</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
