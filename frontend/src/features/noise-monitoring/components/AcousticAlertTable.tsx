/**
 * SILENTRA — Acoustic Alert Active Table
 * 
 * Renders the active queue of acoustic violation alerts:
 * - Alert ID & Event ID
 * - Severity with visual indicators
 * - Floor & Zone attribution
 * - Observed level vs threshold
 * - Strict Data Provenance badge
 * - Duration & updated timestamp
 * - Status badge
 * - Quick actions (Inspect, Acknowledge)
 */

import React, { useState } from 'react';
import { 
  AlertTriangle, 
  AlertCircle, 
  CheckCircle2, 
  ChevronRight, 
  Info,
  Clock,
  Sparkles,
  Cpu,
  TrendingUp,
  Volume2
} from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';
import { cn } from '../../../lib/utils';

// Helper to format duration in human-readable m:ss format
function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
}

// Helper to format ISO timestamp
function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export const AcousticAlertTable: React.FC = () => {
  const { 
    activeAlerts, 
    filter, 
    sortField, 
    sortDirection, 
    selectedAlertId, 
    selectAlert, 
    acknowledgeAlert 
  } = useAcousticAlertStore();

  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);

  // Apply filters
  const filtered = activeAlerts.filter((alert) => {
    if (filter.severity !== 'ALL' && alert.alertSeverity !== filter.severity && alert.alertLevel !== filter.severity) {
      return false;
    }
    if (filter.zoneId !== 'ALL' && alert.zoneId !== filter.zoneId) {
      return false;
    }
    if (filter.floorId !== 'ALL' && alert.floorId !== filter.floorId) {
      return false;
    }
    if (filter.status !== 'ALL' && alert.lifecycleStatus !== filter.status) {
      return false;
    }
    if (filter.dataOrigin !== 'ALL' && alert.dataOrigin !== filter.dataOrigin) {
      return false;
    }
    if (filter.searchQuery.trim() !== '') {
      const q = filter.searchQuery.toLowerCase();
      const matchId = alert.alertId.toLowerCase().includes(q) || alert.eventId.toLowerCase().includes(q);
      const matchZone = alert.zoneCode.toLowerCase().includes(q) || alert.zoneId.toLowerCase().includes(q);
      const matchNotes = (alert.notes || '').toLowerCase().includes(q);
      if (!matchId && !matchZone && !matchNotes) {
        return false;
      }
    }
    return true;
  });

  // Apply sorting
  const sorted = [...filtered].sort((a, b) => {
    let comparison = 0;
    if (sortField === 'severity') {
      const rankA = (a.alertSeverity === 'CRITICAL' || a.alertLevel === 'CRITICAL') ? 2 : 1;
      const rankB = (b.alertSeverity === 'CRITICAL' || b.alertLevel === 'CRITICAL') ? 2 : 1;
      comparison = rankA - rankB;
    } else if (sortField === 'timestamp') {
      comparison = new Date(a.startTimestamp).getTime() - new Date(b.startTimestamp).getTime();
    } else if (sortField === 'observedDb') {
      comparison = a.observedDb - b.observedDb;
    }

    return sortDirection === 'desc' ? -comparison : comparison;
  });

  const handleQuickAcknowledge = async (e: React.MouseEvent, alertId: string) => {
    e.stopPropagation();
    setAcknowledgingId(alertId);
    try {
      await acknowledgeAlert(alertId, 'Quick acknowledgement from alert queue', 'LIBRARIAN');
    } finally {
      setAcknowledgingId(null);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm overflow-hidden">
      {/* Table Header Controls */}
      <div className="px-4 py-3 border-b border-surface-border bg-surface-warm/40 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-forest" />
          <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
            Active Noise Breach Queue
          </h3>
          <span className="text-[11px] text-surface-charcoal/60">
            ({sorted.length} {sorted.length === 1 ? 'alert' : 'alerts'} shown)
          </span>
        </div>
      </div>

      {/* Table Body */}
      {sorted.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <div className="w-10 h-10 rounded-full bg-forest/10 text-forest mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          {filter.dataOrigin === 'HARDWARE' ? (
            <>
              <h4 className="text-sm font-semibold text-surface-charcoal">No Physical Hardware Alerts</h4>
              <p className="text-xs text-surface-charcoal/60 max-w-md mx-auto">
                The physical INMP441 microphone is uncalibrated in standby mode. No verified hardware noise violations exist.
              </p>
            </>
          ) : activeAlerts.length === 0 ? (
            <>
              <h4 className="text-sm font-semibold text-surface-charcoal">All Library Zones Normal</h4>
              <p className="text-xs text-surface-charcoal/60 max-w-md mx-auto">
                No active noise threshold violations are currently detected across any facility zone.
              </p>
            </>
          ) : (
            <>
              <h4 className="text-sm font-semibold text-surface-charcoal">No Alerts Match Selected Filters</h4>
              <p className="text-xs text-surface-charcoal/60 max-w-md mx-auto">
                Try resetting or adjusting the severity, zone, or status filters in the toolbar above.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-surface-grey border-b border-surface-border text-surface-charcoal/70 uppercase text-[10px] tracking-wider font-semibold">
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-3">Alert ID / Event ID</th>
                <th className="py-2.5 px-3">Location</th>
                <th className="py-2.5 px-3">Observed / Limit</th>
                <th className="py-2.5 px-3">Provenance</th>
                <th className="py-2.5 px-3">Duration</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Updated</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {sorted.map((alert) => {
                const isSelected = selectedAlertId === alert.alertId;
                const isCritical = alert.alertSeverity === 'CRITICAL' || alert.alertLevel === 'CRITICAL';
                const margin = alert.observedDb - alert.thresholdDb;

                return (
                  <tr
                    key={alert.alertId}
                    onClick={() => selectAlert(alert.alertId)}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-surface-warm/80",
                      isSelected && "bg-forest/5 font-medium border-l-4 border-l-forest",
                      !isSelected && isCritical && "border-l-4 border-l-[#D95757]",
                      !isSelected && !isCritical && "border-l-4 border-l-[#D9A441]"
                    )}
                  >
                    {/* Severity */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isCritical ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold bg-[#D95757]/10 text-[#D95757] border border-[#D95757]/30">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          CRITICAL
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold bg-[#D9A441]/10 text-[#D9A441] border border-[#D9A441]/30">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          WARNING
                        </span>
                      )}
                    </td>

                    {/* Alert ID / Event ID */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-surface-charcoal truncate max-w-[140px]" title={alert.alertId}>
                        {alert.alertId}
                      </div>
                      <div className="text-[10px] text-surface-charcoal/50 font-mono truncate max-w-[140px]" title={alert.eventId}>
                        {alert.eventId}
                      </div>
                    </td>

                    {/* Location */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-semibold text-surface-charcoal">{alert.zoneCode}</div>
                      <div className="text-[10px] text-surface-charcoal/60 capitalize">
                        {alert.floorId.replace('-', ' ')}
                      </div>
                    </td>

                    {/* Observed / Threshold */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-baseline gap-1">
                        <span className="font-bold text-surface-charcoal">{alert.observedDb.toFixed(1)} dB</span>
                        <span className="text-[10px] text-surface-charcoal/60">/ {alert.thresholdDb.toFixed(1)}</span>
                      </div>
                      <div className="text-[10px] text-[#D95757] font-medium flex items-center gap-0.5">
                        <TrendingUp className="w-2.5 h-2.5" />
                        <span>+{margin.toFixed(1)} dB breach</span>
                      </div>
                    </td>

                    {/* Data Provenance Badge */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {alert.dataOrigin === 'HARDWARE' ? (
                        <span className={cn(
                          "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold border",
                          alert.isVerifiedSpl
                            ? "bg-[#245B45] text-white border-[#173D30]"
                            : "bg-[#D9A441]/20 text-[#8B6514] border-[#D9A441]/50"
                        )}>
                          <Cpu className="w-2.5 h-2.5" />
                          {alert.isVerifiedSpl ? 'HARDWARE' : 'UNCALIBRATED'}
                        </span>
                      ) : alert.dataOrigin === 'DEMO' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] uppercase font-medium bg-surface-grey text-surface-charcoal/80 border border-surface-border">
                          <Sparkles className="w-2.5 h-2.5 text-[#D9A441]" />
                          DEMO
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] uppercase font-medium bg-surface-grey text-surface-charcoal/70 border border-surface-border">
                          <Info className="w-2.5 h-2.5 text-forest" />
                          ESTIMATED
                        </span>
                      )}
                    </td>

                    {/* Active Duration */}
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs text-surface-charcoal">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-surface-charcoal/50" />
                        <span>{formatDuration(alert.durationMs)}</span>
                      </div>
                    </td>

                    {/* Status Badge */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border",
                        alert.acknowledgementStatus === 'ACKNOWLEDGED'
                          ? "bg-forest/10 text-forest border-forest/30"
                          : alert.lifecycleStatus === 'ESCALATED'
                          ? "bg-[#D95757]/10 text-[#D95757] border-[#D95757]/30"
                          : alert.lifecycleStatus === 'DE_ESCALATED'
                          ? "bg-[#D9A441]/10 text-[#D9A441] border-[#D9A441]/30"
                          : isCritical
                          ? "bg-[#D95757]/10 text-[#D95757] border-[#D95757]/20"
                          : "bg-[#D9A441]/10 text-[#D9A441] border-[#D9A441]/20"
                      )}>
                        {alert.acknowledgementStatus === 'ACKNOWLEDGED' && <CheckCircle2 className="w-2.5 h-2.5" />}
                        {alert.lifecycleStatus}
                      </span>
                    </td>

                    {/* Updated Timestamp */}
                    <td className="py-2.5 px-3 whitespace-nowrap text-surface-charcoal/70 text-[11px]">
                      {formatTimestamp(alert.lastUpdateTimestamp)}
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {alert.acknowledgementStatus === 'UNACKNOWLEDGED' && (
                          <button
                            onClick={(e) => handleQuickAcknowledge(e, alert.alertId)}
                            disabled={acknowledgingId === alert.alertId}
                            title="Acknowledge active alert"
                            className="px-2 py-1 text-[11px] font-semibold rounded bg-forest text-white hover:bg-forest-light transition-colors disabled:opacity-50"
                          >
                            {acknowledgingId === alert.alertId ? '...' : 'Acknowledge'}
                          </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            selectAlert(isSelected ? null : alert.alertId);
                          }}
                          className="p-1 rounded hover:bg-surface-grey text-surface-charcoal/70 transition-colors"
                          title="View Details & Transitions"
                        >
                          <ChevronRight className={cn("w-4 h-4 transition-transform", isSelected && "rotate-90 text-forest")} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
