/**
 * SILENTRA — Zone Acoustic Comparison Matrix
 * 
 * Provides architectural comparison across configured library zones:
 * - ZN-01A (Quiet Study Carrels)
 * - ZN-01B (Central Stacks & Reference Desks)
 * - ZN-01C (Collaborative Study Pods)
 * 
 * Displays:
 * - Total events, Critical vs Warning distribution
 * - Average exceedance duration
 * - Maximum observed sound pressure level
 * - Clean zero-event baseline states for zones with zero violations
 */

import React from 'react';
import { ZoneAnalyticsSummary } from './types.ts';
import { Volume2, Clock, ShieldCheck } from 'lucide-react';
import { cn } from '../../../lib/utils';

interface ZoneComparisonMatrixProps {
  zoneSummaries: ZoneAnalyticsSummary[];
  onSelectZone?: (zoneId: string) => void;
  selectedZoneId?: string;
}

export const ZoneComparisonMatrix: React.FC<ZoneComparisonMatrixProps> = ({
  zoneSummaries,
  onSelectZone,
  selectedZoneId,
}) => {
  const maxZoneEvents = Math.max(1, ...zoneSummaries.map((z) => z.totalEvents));

  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm p-4 space-y-3">
      <div className="flex items-center justify-between pb-2 border-b border-surface-border">
        <div>
          <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
            Zone Acoustic Compliance Comparison
          </h3>
          <p className="text-[11px] text-surface-charcoal/60 mt-0.5">
            Architectural breakdown of acoustic threshold breaches across Floor 1 zones.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {zoneSummaries.map((zone) => {
          const isSelected = selectedZoneId === zone.zoneId;
          const critPct = zone.totalEvents > 0 ? (zone.criticalEvents / zone.totalEvents) * 100 : 0;
          const warnPct = zone.totalEvents > 0 ? (zone.warningEvents / zone.totalEvents) * 100 : 0;
          const barWidthPct = (zone.totalEvents / maxZoneEvents) * 100;

          return (
            <div
              key={zone.zoneId}
              onClick={() => onSelectZone && onSelectZone(isSelected ? 'ALL' : zone.zoneId)}
              className={cn(
                "p-3.5 rounded-lg border transition-all text-xs flex flex-col justify-between space-y-3",
                onSelectZone && "cursor-pointer",
                isSelected
                  ? "bg-forest/5 border-forest shadow-sm"
                  : "bg-surface-warm/50 border-surface-border hover:border-surface-charcoal/30 hover:bg-surface-warm"
              )}
            >
              {/* Top: Zone Header */}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold font-mono text-surface-charcoal">{zone.zoneCode}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-grey border border-surface-border text-surface-charcoal/70">
                      Floor 1
                    </span>
                  </div>
                  <h4 className="text-[11px] font-medium text-surface-charcoal/80 mt-0.5">
                    {zone.zoneName}
                  </h4>
                </div>

                <div className="text-right">
                  <span className="text-base font-bold text-surface-charcoal">
                    {zone.totalEvents}
                  </span>
                  <div className="text-[10px] text-surface-charcoal/60 -mt-0.5">
                    {zone.totalEvents === 1 ? 'event' : 'events'}
                  </div>
                </div>
              </div>

              {/* Middle: Event Status or Zero State */}
              {!zone.hasEvents ? (
                <div className="py-3 px-2 rounded bg-surface-grey/50 border border-surface-border/50 flex items-center justify-center gap-1.5 text-surface-charcoal/60">
                  <ShieldCheck className="w-4 h-4 text-forest" />
                  <span className="text-[11px] font-medium">Zero Recorded Breaches</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Proportional bar */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-surface-charcoal/60">
                      <span>Severity Mix</span>
                      <span>{zone.criticalEvents} Crit · {zone.warningEvents} Warn</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface-grey overflow-hidden flex">
                      <div
                        style={{ width: `${critPct}%` }}
                        className="bg-[#D95757] h-full"
                        title={`${zone.criticalEvents} Critical (${critPct.toFixed(0)}%)`}
                      />
                      <div
                        style={{ width: `${warnPct}%` }}
                        className="bg-[#D9A441] h-full"
                        title={`${zone.warningEvents} Warning (${warnPct.toFixed(0)}%)`}
                      />
                    </div>
                  </div>

                  {/* Volume Relative Meter */}
                  <div className="space-y-0.5">
                    <div className="flex justify-between text-[10px] text-surface-charcoal/50">
                      <span>Relative Facility Share</span>
                      <span>{barWidthPct.toFixed(0)}% of max</span>
                    </div>
                    <div className="w-full h-1 rounded-full bg-surface-grey overflow-hidden">
                      <div
                        style={{ width: `${barWidthPct}%` }}
                        className="bg-forest h-full"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Bottom: Detailed Stats */}
              <div className="pt-2 border-t border-surface-border/60 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <div className="text-[10px] text-surface-charcoal/50 flex items-center gap-1">
                    <Volume2 className="w-3 h-3 text-forest" />
                    <span>Peak SPL</span>
                  </div>
                  <div className="font-bold text-surface-charcoal mt-0.5">
                    {zone.hasEvents ? `${zone.maxObservedDb.toFixed(1)} dB` : 'Ambient'}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-surface-charcoal/50 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-surface-charcoal/40" />
                    <span>Avg Duration</span>
                  </div>
                  <div className="font-bold font-mono text-surface-charcoal mt-0.5">
                    {zone.hasEvents ? zone.formattedAvgDuration : '0s'}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
