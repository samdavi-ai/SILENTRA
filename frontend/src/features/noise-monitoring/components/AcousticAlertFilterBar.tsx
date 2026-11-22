/**
 * SILENTRA — Acoustic Alert Dashboard Filter & Sort Toolbar
 * 
 * Provides responsive, multi-parameter filtering across:
 * - Severity (ALL | CRITICAL | WARNING)
 * - Zone (ALL | ZN-01A | ZN-01B | ZN-01C)
 * - Status (ALL | WARNING | CRITICAL | ACKNOWLEDGED | ESCALATED | DE_ESCALATED)
 * - Data Origin (ALL | HARDWARE | DEMO | ESTIMATED)
 * - Text search (Alert ID, Event ID, Notes)
 * - Deterministic sorting by severity, timestamp, or acoustic level
 */

import React from 'react';
import { Search, Filter, RotateCcw, ArrowUpDown, BarChart3 } from 'lucide-react';
import { useAcousticAlertStore, AlertSortField } from '../store/useAcousticAlertStore';
import { AlertSeverity, AlertLifecycleStatus, AcousticDataOrigin } from '../../../types/acoustic.ts';

export const AcousticAlertFilterBar: React.FC = () => {
  const { 
    filter, 
    setFilter, 
    resetFilter, 
    sortField, 
    sortDirection, 
    setSort,
    activeTab,
    setActiveTab,
    activeAlerts,
    historicalAlerts
  } = useAcousticAlertStore();

  return (
    <div className="bg-white p-3 rounded-lg border border-surface-border shadow-sm space-y-3">
      {/* Top Row: Tab Selector & Search */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        {/* Active vs History Tab Pills */}
        <div className="flex items-center p-1 bg-surface-grey rounded-lg border border-surface-border">
          <button
            onClick={() => setActiveTab('active')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'active'
                ? 'bg-white text-forest shadow-sm'
                : 'text-surface-charcoal/70 hover:text-surface-charcoal'
            }`}
          >
            <span>Active Queue</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-forest/10 text-forest font-bold">
              {activeAlerts.length}
            </span>
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'history'
                ? 'bg-white text-forest shadow-sm'
                : 'text-surface-charcoal/70 hover:text-surface-charcoal'
            }`}
          >
            <span>Resolved History</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-surface-charcoal/10 text-surface-charcoal/70 font-bold">
              {historicalAlerts.length}
            </span>
          </button>
          <button
            onClick={() => setActiveTab('analytics')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'analytics'
                ? 'bg-white text-forest shadow-sm'
                : 'text-surface-charcoal/70 hover:text-surface-charcoal'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 text-forest" />
            <span>Analytics & Trends</span>
          </button>
        </div>

        {/* Search Input */}
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-surface-charcoal/50" />
          <input
            type="text"
            placeholder="Search alerts, zones, notes..."
            value={filter.searchQuery}
            onChange={(e) => setFilter({ searchQuery: e.target.value })}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-surface-warm border border-surface-border rounded-md text-surface-charcoal placeholder:text-surface-charcoal/40 focus:outline-none focus:ring-1 focus:ring-forest focus:border-forest"
          />
        </div>
      </div>

      {/* Bottom Row: Multi-parameter Dropdown Filters & Sort */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-surface-border/60 text-xs">
        <div className="flex items-center gap-1 text-surface-charcoal/60 text-[11px] font-medium mr-1">
          <Filter className="w-3 h-3" />
          <span>Filters:</span>
        </div>

        {/* Severity Filter */}
        <select
          value={filter.severity}
          onChange={(e) => setFilter({ severity: e.target.value as 'ALL' | AlertSeverity })}
          className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
        >
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">Critical Only</option>
          <option value="WARNING">Warning Only</option>
        </select>

        {/* Zone Filter */}
        <select
          value={filter.zoneId}
          onChange={(e) => setFilter({ zoneId: e.target.value })}
          className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
        >
          <option value="ALL">All Zones</option>
          <option value="zone-1a">ZN-01A (Quiet Study)</option>
          <option value="zone-1b">ZN-01B (Main Stacks)</option>
          <option value="zone-1c">ZN-01C (Collaborative Pods)</option>
        </select>

        {/* Status Filter */}
        <select
          value={filter.status}
          onChange={(e) => setFilter({ status: e.target.value as 'ALL' | AlertLifecycleStatus })}
          className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
        >
          <option value="ALL">All Lifecycle Statuses</option>
          <option value="WARNING">Warning</option>
          <option value="CRITICAL">Critical</option>
          <option value="ACKNOWLEDGED">Acknowledged</option>
          <option value="ESCALATED">Escalated</option>
          <option value="DE_ESCALATED">De-escalated</option>
          <option value="RESOLVED">Resolved</option>
        </select>

        {/* Data Origin Filter */}
        <select
          value={filter.dataOrigin}
          onChange={(e) => setFilter({ dataOrigin: e.target.value as 'ALL' | AcousticDataOrigin })}
          className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
        >
          <option value="ALL">All Provenance Origins</option>
          <option value="HARDWARE">Physical HARDWARE Only</option>
          <option value="DEMO">Synthetic DEMO Only</option>
          <option value="ESTIMATED">Model ESTIMATED Only</option>
        </select>

        {/* Sort Selector */}
        <div className="flex items-center gap-1 ml-auto">
          <span className="text-surface-charcoal/60 text-[11px] flex items-center gap-0.5">
            <ArrowUpDown className="w-3 h-3" />
            Sort:
          </span>
          <select
            value={sortField}
            onChange={(e) => setSort(e.target.value as AlertSortField)}
            className="px-2.5 py-1 bg-surface-warm border border-surface-border rounded text-xs text-surface-charcoal focus:outline-none focus:border-forest"
          >
            <option value="severity">Severity (High to Low)</option>
            <option value="timestamp">Event Time ({sortDirection === 'desc' ? 'Newest' : 'Oldest'})</option>
            <option value="observedDb">Sound Level (dB)</option>
          </select>
          <button
            onClick={() => setSort(sortField, sortDirection === 'desc' ? 'asc' : 'desc')}
            title="Toggle sort direction"
            className="p-1 rounded bg-surface-warm border border-surface-border hover:bg-surface-grey text-surface-charcoal/70"
          >
            {sortDirection === 'desc' ? '↓' : '↑'}
          </button>
        </div>

        {/* Reset Filter Button */}
        <button
          onClick={resetFilter}
          title="Reset all filters"
          className="px-2 py-1 text-[11px] text-surface-charcoal/60 hover:text-surface-charcoal hover:bg-surface-grey rounded border border-transparent hover:border-surface-border transition-colors flex items-center gap-1"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
};
