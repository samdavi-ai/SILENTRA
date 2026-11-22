/**
 * SILENTRA — Acoustic Heatmap Legend Component
 * 
 * Compact, informative legend displaying:
 * - Color-to-decibel gradient mapping.
 * - Current observed decibel range.
 * - Active data origin badge (ESTIMATED, DEMO, HARDWARE).
 * - Provenance quality classification (Provisional, Synthetic, Uncalibrated).
 * - Clear disclosure distinguishing estimated from measured values.
 */

import React from 'react';
import { AcousticDataOrigin } from '../../../types/acoustic.ts';
import { Volume2, Sparkles, Cpu, Calculator } from 'lucide-react';
import { cn } from '../../../lib/utils.ts';

interface AcousticHeatmapLegendProps {
  minDb: number;
  maxDb: number;
  dataOrigin: AcousticDataOrigin;
  opacity: number;
  isHardwareConfigured?: boolean;
  className?: string;
}

export const AcousticHeatmapLegend: React.FC<AcousticHeatmapLegendProps> = ({
  minDb,
  maxDb,
  dataOrigin,
  isHardwareConfigured = true,
  className,
}) => {
  return (
    <div
      className={cn(
        "bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-md p-2.5 text-xs font-sans max-w-[280px]",
        className
      )}
    >
      {/* Header: Title and Provenance Badge */}
      <div className="flex items-center justify-between gap-2 border-b border-surface-border pb-1.5 mb-2">
        <div className="flex items-center gap-1.5 font-semibold text-surface-charcoal">
          <Volume2 className="w-3.5 h-3.5 text-forest" />
          <span>Acoustic Field</span>
        </div>

        {/* Data Origin Pill */}
        <span
          className={cn(
            "text-[9px] font-mono px-1.5 py-0.5 rounded font-semibold uppercase tracking-wider flex items-center gap-1 border",
            dataOrigin === 'ESTIMATED' && "bg-forest/10 text-forest border-forest/20",
            dataOrigin === 'DEMO' && "bg-[#D9A441]/10 text-[#B88728] border-[#D9A441]/30",
            dataOrigin === 'HARDWARE' && "bg-slate-100 text-slate-700 border-slate-300"
          )}
        >
          {dataOrigin === 'ESTIMATED' && <Calculator className="w-2.5 h-2.5" />}
          {dataOrigin === 'DEMO' && <Sparkles className="w-2.5 h-2.5" />}
          {dataOrigin === 'HARDWARE' && <Cpu className="w-2.5 h-2.5" />}
          <span>{dataOrigin}</span>
        </span>
      </div>

      {isHardwareConfigured ? (
        <>
          {/* Continuous Color Gradient Bar */}
          <div className="space-y-1 mb-2">
            <div 
              className="h-2.5 w-full rounded-xs shadow-2xs border border-black/10"
              style={{
                background: 'linear-gradient(to right, #245B45 0%, #85A856 25%, #D9A441 50%, #DE7835 75%, #D95757 100%)',
              }}
            />
            {/* Range Ticks */}
            <div className="flex justify-between text-[10px] font-mono text-surface-charcoal/70">
              <span>&lt;40 dB</span>
              <span>48 dB</span>
              <span>56 dB</span>
              <span>65 dB</span>
              <span>&gt;72 dB</span>
            </div>
          </div>

          {/* Range Summary */}
          <div className="flex justify-between items-center text-[11px] mb-1.5 bg-surface-grey/60 px-2 py-1 rounded border border-surface-border font-mono">
            <span className="text-surface-charcoal/70 font-sans">Field Range:</span>
            <span className="font-bold text-forest">
              {minDb > 0 ? `${minDb.toFixed(1)} dB` : '--'} — {maxDb > 0 ? `${maxDb.toFixed(1)} dB` : '--'}
            </span>
          </div>

          {/* Quality Qualification & Provenance Disclosure */}
          <div className="text-[10px] text-surface-charcoal/60 leading-tight border-t border-surface-border/60 pt-1.5 space-y-0.5">
            <div className="flex justify-between">
              <span>Status:</span>
              <span className="font-medium text-surface-charcoal/80">
                {dataOrigin === 'ESTIMATED' && 'Provisional Simulation'}
                {dataOrigin === 'DEMO' && 'Synthetic Demonstration'}
                {dataOrigin === 'HARDWARE' && 'Hardware Sensor'}
              </span>
            </div>
            <p className="text-[9.5px] italic text-surface-charcoal/50">
              {dataOrigin === 'ESTIMATED' && 'Direct-path free-field decay & provisional wall transmission loss.'}
              {dataOrigin === 'DEMO' && 'Simulated collaborative activity in Zones 1B and 1C.'}
              {dataOrigin === 'HARDWARE' && 'Physical INMP441 telemetry (uncalibrated standby).'}
            </p>
          </div>
        </>
      ) : (
        <div className="py-2 text-[11px] text-surface-charcoal/70 space-y-1">
          <p className="font-semibold text-status-offline flex items-center gap-1">
            <span>Hardware Standby</span>
          </p>
          <p className="text-[10px] text-surface-charcoal/60 leading-snug">
            Single physical microphone (Zone 1A) is uncalibrated. Hardware acoustic field cannot be synthesized without verified multi-point telemetry.
          </p>
        </div>
      )}
    </div>
  );
};
