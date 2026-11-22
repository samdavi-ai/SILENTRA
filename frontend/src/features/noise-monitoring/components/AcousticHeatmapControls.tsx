/**
 * SILENTRA — Acoustic Heatmap Controls Component
 * 
 * Interactive controls for:
 * - Heatmap layer visibility (On / Off).
 * - Acoustic data origin selection (ESTIMATED, DEMO, HARDWARE).
 * - Opacity adjustment (25%, 45%, 65%, 85%).
 * - Architectural zone filter (All Zones, ZN-01A, ZN-01B, ZN-01C).
 * - Reset visualization settings.
 */

import React from 'react';
import { AcousticDataOrigin } from '../../../types/acoustic.ts';
import { SpatialZone } from '../../../types/spatial.ts';
import { 
  Flame, 
  Eye, 
  EyeOff, 
  Sliders, 
  RotateCcw, 
  Filter 
} from 'lucide-react';
import { cn } from '../../../lib/utils.ts';

interface AcousticHeatmapControlsProps {
  isVisible: boolean;
  onToggleVisible: (visible: boolean) => void;
  dataOrigin: AcousticDataOrigin;
  onChangeDataOrigin: (origin: AcousticDataOrigin) => void;
  opacity: number;
  onChangeOpacity: (opacity: number) => void;
  selectedZoneId: string | 'ALL';
  onChangeSelectedZoneId: (zoneId: string | 'ALL') => void;
  zones: SpatialZone[];
  onReset: () => void;
  className?: string;
}

export const AcousticHeatmapControls: React.FC<AcousticHeatmapControlsProps> = ({
  isVisible,
  onToggleVisible,
  dataOrigin,
  onChangeDataOrigin,
  opacity,
  onChangeOpacity,
  selectedZoneId,
  onChangeSelectedZoneId,
  zones,
  onReset,
  className,
}) => {
  return (
    <div
      className={cn(
        "bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-md p-2.5 text-xs font-sans flex flex-wrap items-center gap-2.5 pointer-events-auto",
        className
      )}
    >
      {/* 1. Main Visibility Toggle */}
      <button
        onClick={() => onToggleVisible(!isVisible)}
        className={cn(
          "px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs",
          isVisible
            ? "bg-forest text-white"
            : "bg-surface-grey text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-border"
        )}
        title={isVisible ? "Hide Acoustic Heatmap Layer" : "Show Acoustic Heatmap Layer"}
      >
        <Flame className={cn("w-3.5 h-3.5", isVisible ? "text-amber-300" : "text-surface-charcoal/50")} />
        <span>Heatmap</span>
        {isVisible ? <Eye className="w-3 h-3 ml-0.5 opacity-80" /> : <EyeOff className="w-3 h-3 ml-0.5 opacity-60" />}
      </button>

      {isVisible && (
        <>
          <div className="w-[1px] h-4 bg-surface-border my-auto" />

          {/* 2. Data Origin Selector */}
          <div className="flex items-center gap-1">
            <span className="text-[10px] font-semibold text-surface-charcoal/60 uppercase tracking-wider">
              Origin:
            </span>
            <div className="flex bg-surface-grey p-0.5 rounded border border-surface-border text-[11px]">
              {(['ESTIMATED', 'DEMO', 'HARDWARE'] as const).map((origin) => {
                const isActive = dataOrigin === origin;
                return (
                  <button
                    key={origin}
                    onClick={() => onChangeDataOrigin(origin)}
                    className={cn(
                      "px-2 py-0.5 rounded font-medium transition-all text-[10.5px]",
                      isActive
                        ? "bg-white text-forest font-bold shadow-2xs border border-surface-border/50"
                        : "text-surface-charcoal/70 hover:text-surface-charcoal"
                    )}
                  >
                    {origin}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="w-[1px] h-4 bg-surface-border my-auto" />

          {/* 3. Opacity Selector */}
          <div className="flex items-center gap-1.5">
            <Sliders className="w-3 h-3 text-surface-charcoal/60" />
            <span className="text-[10px] font-semibold text-surface-charcoal/60 uppercase tracking-wider">
              Opacity:
            </span>
            <div className="flex bg-surface-grey p-0.5 rounded border border-surface-border text-[11px]">
              {[0.25, 0.45, 0.65, 0.85].map((val) => {
                const isActive = Math.abs(opacity - val) < 0.05;
                return (
                  <button
                    key={val}
                    onClick={() => onChangeOpacity(val)}
                    className={cn(
                      "px-1.5 py-0.5 rounded font-mono text-[10px] transition-all",
                      isActive
                        ? "bg-white text-forest font-bold shadow-2xs border border-surface-border/50"
                        : "text-surface-charcoal/60 hover:text-surface-charcoal"
                    )}
                  >
                    {Math.round(val * 100)}%
                  </button>
                );
              })}
            </div>
          </div>

          <div className="w-[1px] h-4 bg-surface-border my-auto" />

          {/* 4. Zone Filter */}
          <div className="flex items-center gap-1">
            <Filter className="w-3 h-3 text-surface-charcoal/60" />
            <span className="text-[10px] font-semibold text-surface-charcoal/60 uppercase tracking-wider">
              Zone:
            </span>
            <select
              value={selectedZoneId}
              onChange={(e) => onChangeSelectedZoneId(e.target.value)}
              className="bg-white border border-surface-border rounded px-2 py-0.5 text-[11px] font-medium text-surface-charcoal focus:ring-1 focus:ring-forest outline-none cursor-pointer"
            >
              <option value="ALL">All Zones</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.code} — {z.name}
                </option>
              ))}
            </select>
          </div>

          <div className="w-[1px] h-4 bg-surface-border my-auto" />

          {/* 5. Reset Controls */}
          <button
            onClick={onReset}
            title="Reset Heatmap Settings to Default"
            className="p-1 text-surface-charcoal/60 hover:text-surface-charcoal hover:bg-surface-grey rounded transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </>
      )}
    </div>
  );
};
