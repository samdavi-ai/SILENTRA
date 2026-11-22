/**
 * SILENTRA — Acoustic Alert Resolved History View
 * 
 * Renders the immutable archive of resolved acoustic violations:
 * - Alert ID & Event ID
 * - Severity
 * - Floor & Zone
 * - Peak & Observed sound level
 * - Resolution timestamp & total duration
 * - Provenance origin
 * - Resolution notes / reason
 */

import React from 'react';
import { 
  CheckCircle2, 
  ChevronRight, 
  Clock, 
  Cpu, 
  Sparkles, 
  Info, 
  History 
} from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';
import { cn } from '../../../lib/utils';

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
}

export const AcousticAlertHistoryView: React.FC = () => {
  const { 
    historicalAlerts, 
    filter, 
    selectedAlertId, 
    selectAlert 
  } = useAcousticAlertStore();

  const filtered = historicalAlerts.filter((alert) => {
    if (filter.severity !== 'ALL' && alert.alertSeverity !== filter.severity && alert.alertLevel !== filter.severity) {
      return false;
    }
    if (filter.zoneId !== 'ALL' && alert.zoneId !== filter.zoneId) {
      return false;
    }
    if (filter.floorId !== 'ALL' && alert.floorId !== filter.floorId) {
      return false;
    }
    if (filter.dataOrigin !== 'ALL' && alert.dataOrigin !== filter.dataOrigin) {
      return false;
    }
    if (filter.searchQuery.trim() !== '') {
      const q = filter.searchQuery.toLowerCase();
      const matchId = alert.alertId.toLowerCase().includes(q) || alert.eventId.toLowerCase().includes(q);
      const matchZone = alert.zoneCode.toLowerCase().includes(q);
      const matchNotes = (alert.notes || '').toLowerCase().includes(q);
      if (!matchId && !matchZone && !matchNotes) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-surface-border bg-surface-warm/40 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-surface-charcoal/70" />
          <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
            Resolved Incident History Archive
          </h3>
          <span className="text-[11px] text-surface-charcoal/60">
            ({filtered.length} historical {filtered.length === 1 ? 'event' : 'events'})
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <div className="w-10 h-10 rounded-full bg-surface-grey text-surface-charcoal/50 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <h4 className="text-sm font-semibold text-surface-charcoal">No Historical Events</h4>
          <p className="text-xs text-surface-charcoal/60 max-w-md mx-auto">
            Resolved noise breach records archived after sustained recovery will appear here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-surface-grey border-b border-surface-border text-surface-charcoal/70 uppercase text-[10px] tracking-wider font-semibold">
                <th className="py-2.5 px-3">Alert ID / Event ID</th>
                <th className="py-2.5 px-3">Zone</th>
                <th className="py-2.5 px-3">Peak Level</th>
                <th className="py-2.5 px-3">Total Duration</th>
                <th className="py-2.5 px-3">Provenance</th>
                <th className="py-2.5 px-3">Resolved At</th>
                <th className="py-2.5 px-3">Resolution Reason / Notes</th>
                <th className="py-2.5 px-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {filtered.map((alert) => {
                const isSelected = selectedAlertId === alert.alertId;
                return (
                  <tr
                    key={alert.alertId}
                    onClick={() => selectAlert(alert.alertId)}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-surface-warm/80",
                      isSelected && "bg-forest/5 font-medium border-l-4 border-l-forest"
                    )}
                  >
                    {/* Alert ID */}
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

                    {/* Peak Level */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-bold text-surface-charcoal">{alert.maxObservedDb.toFixed(1)} dB</span>
                    </td>

                    {/* Duration */}
                    <td className="py-2.5 px-3 font-mono text-surface-charcoal whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-surface-charcoal/40" />
                        <span>{formatDuration(alert.durationMs)}</span>
                      </div>
                    </td>

                    {/* Provenance */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] uppercase font-medium bg-surface-grey text-surface-charcoal/80 border border-surface-border">
                        {alert.dataOrigin === 'HARDWARE' && <Cpu className="w-2.5 h-2.5 text-forest" />}
                        {alert.dataOrigin === 'DEMO' && <Sparkles className="w-2.5 h-2.5 text-[#D9A441]" />}
                        {alert.dataOrigin === 'ESTIMATED' && <Info className="w-2.5 h-2.5 text-forest" />}
                        {alert.dataOrigin}
                      </span>
                    </td>

                    {/* Resolved At */}
                    <td className="py-2.5 px-3 text-surface-charcoal/70 whitespace-nowrap text-[11px]">
                      {alert.resolvedAt ? new Date(alert.resolvedAt).toLocaleTimeString() : 'N/A'}
                    </td>

                    {/* Notes */}
                    <td className="py-2.5 px-3 text-surface-charcoal/70 text-[11px] truncate max-w-[200px]" title={alert.notes}>
                      {alert.notes || 'Hysteresis recovery complete'}
                    </td>

                    {/* Action */}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          selectAlert(isSelected ? null : alert.alertId);
                        }}
                        className="p-1 rounded hover:bg-surface-grey text-surface-charcoal/60 hover:text-surface-charcoal transition-colors"
                      >
                        <ChevronRight className={cn("w-4 h-4 transition-transform", isSelected && "rotate-90 text-forest")} />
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
  );
};
