/**
 * SILENTRA — Time-Series Acoustic Alert Trend Chart
 * 
 * High-precision, zero-dependency SVG architectural chart:
 * - Displays daily or hourly alert frequencies partitioned by Critical (#D95757) and Warning (#D9A441).
 * - Displays peak decibel line (#245B45) across buckets with recorded events.
 * - Interactive bucket selection for drill-down inspection into underlying alerts.
 * - Interactive tooltips showing exact timestamps, counts, and peak decibels.
 * - Honest handling of sparse or zero intervals without synthetic curve smoothing.
 */

import React, { useState } from 'react';
import { TimeSeriesBucket } from './types.ts';
import { Volume2, AlertTriangle, AlertOctagon } from 'lucide-react';

interface TimeSeriesAlertTrendChartProps {
  buckets: TimeSeriesBucket[];
  selectedBucket: TimeSeriesBucket | null;
  onSelectBucket: (bucket: TimeSeriesBucket | null) => void;
  timeRangeLabel: string;
}

export const TimeSeriesAlertTrendChart: React.FC<TimeSeriesAlertTrendChartProps> = ({
  buckets,
  selectedBucket,
  onSelectBucket,
  timeRangeLabel,
}) => {
  const [hoveredBucket, setHoveredBucket] = useState<TimeSeriesBucket | null>(null);

  const hasAnyEvents = buckets.some((b) => b.totalCount > 0);
  const maxEvents = Math.max(1, ...buckets.map((b) => b.totalCount));
  
  // Decibel range: library levels typically 30 to 80 dB
  const minDbScale = 40;
  const maxDbScale = 80;

  // Chart layout dimensions
  const svgWidth = 860;
  const svgHeight = 240;
  const paddingLeft = 45;
  const paddingRight = 45;
  const paddingTop = 25;
  const paddingBottom = 40;

  const plotWidth = svgWidth - paddingLeft - paddingRight;
  const plotHeight = svgHeight - paddingTop - paddingBottom;
  const barSlotWidth = plotWidth / Math.max(1, buckets.length);
  const barWidth = Math.max(4, Math.min(24, barSlotWidth * 0.65));

  // Compute peak decibel polyline points
  const dbPoints: { x: number; y: number; db: number; bucket: TimeSeriesBucket }[] = [];
  buckets.forEach((b, idx) => {
    if (b.peakDb !== null && b.peakDb > 0) {
      const cx = paddingLeft + idx * barSlotWidth + barSlotWidth / 2;
      const clampedDb = Math.max(minDbScale, Math.min(maxDbScale, b.peakDb));
      const cy = paddingTop + plotHeight - ((clampedDb - minDbScale) / (maxDbScale - minDbScale)) * plotHeight;
      dbPoints.push({ x: cx, y: cy, db: b.peakDb, bucket: b });
    }
  });

  const dbPolylineStr = dbPoints.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm p-4 space-y-3">
      {/* Chart Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-surface-border">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
              Acoustic Incident Timeline & Sound Peak Trends
            </h3>
            <span className="text-[11px] text-surface-charcoal/60">
              ({timeRangeLabel} · {buckets.length} Intervals)
            </span>
          </div>
          <p className="text-[11px] text-surface-charcoal/60 mt-0.5">
            Hourly/daily alert volume partitioned by severity (bars) with peak sound pressure levels (green line).
          </p>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-surface-charcoal/80">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#D95757]" />
            <span>Critical</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#D9A441]" />
            <span>Warning</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-forest" />
            <span className="w-1.5 h-1.5 rounded-full bg-forest -ml-2" />
            <span className="ml-0.5">Peak dB SPL</span>
          </div>
          {selectedBucket && (
            <button
              onClick={() => onSelectBucket(null)}
              className="text-[10px] font-semibold text-forest underline hover:text-forest-dark ml-2"
            >
              Clear Filter
            </button>
          )}
        </div>
      </div>

      {/* SVG Chart Area */}
      {!hasAnyEvents ? (
        <div className="h-48 flex flex-col items-center justify-center border border-dashed border-surface-border rounded-lg bg-surface-warm/40 text-surface-charcoal/60 space-y-1">
          <Volume2 className="w-6 h-6 text-surface-charcoal/40" />
          <p className="text-xs font-medium">No Acoustic Violations in Selected Period</p>
          <p className="text-[11px] text-surface-charcoal/40">
            Acoustic levels complied with configured zone noise floor thresholds.
          </p>
        </div>
      ) : (
        <div className="relative overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-auto min-w-[650px] select-none"
          >
            {/* Horizontal Grid Lines & Y-Axis Labels (Events count left, dB SPL right) */}
            {[0, 0.25, 0.5, 0.75, 1.0].map((ratio) => {
              const y = paddingTop + plotHeight * (1 - ratio);
              const eventVal = Math.round(ratio * maxEvents);
              const dbVal = Math.round(minDbScale + ratio * (maxDbScale - minDbScale));
              return (
                <g key={ratio}>
                  <line
                    x1={paddingLeft}
                    y1={y}
                    x2={svgWidth - paddingRight}
                    y2={y}
                    stroke="#DDE2DC"
                    strokeWidth="0.8"
                    strokeDasharray={ratio === 0 ? undefined : '2,2'}
                  />
                  {/* Left Label: Events */}
                  <text
                    x={paddingLeft - 8}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9"
                    fill="#252B28"
                    opacity="0.6"
                    fontFamily="Inter, sans-serif"
                  >
                    {eventVal}
                  </text>
                  {/* Right Label: dB */}
                  <text
                    x={svgWidth - paddingRight + 8}
                    y={y + 3}
                    textAnchor="start"
                    fontSize="9"
                    fill="#245B45"
                    opacity="0.75"
                    fontFamily="Inter, sans-serif"
                    fontWeight="500"
                  >
                    {dbVal} dB
                  </text>
                </g>
              );
            })}

            {/* Axis Titles */}
            <text
              x={paddingLeft - 10}
              y={paddingTop - 10}
              textAnchor="end"
              fontSize="8"
              fill="#252B28"
              opacity="0.5"
              fontWeight="600"
              fontFamily="Inter, sans-serif"
            >
              ALERTS
            </text>
            <text
              x={svgWidth - paddingRight + 10}
              y={paddingTop - 10}
              textAnchor="start"
              fontSize="8"
              fill="#245B45"
              opacity="0.7"
              fontWeight="600"
              fontFamily="Inter, sans-serif"
            >
              PEAK dB
            </text>

            {/* Bar Elements */}
            {buckets.map((b, idx) => {
              const xCenter = paddingLeft + idx * barSlotWidth + barSlotWidth / 2;
              const xLeft = xCenter - barWidth / 2;
              const isSelected = selectedBucket?.bucketKey === b.bucketKey;
              const isHovered = hoveredBucket?.bucketKey === b.bucketKey;

              const critHeight = (b.criticalCount / maxEvents) * plotHeight;
              const warnHeight = (b.warningCount / maxEvents) * plotHeight;

              const yBottom = paddingTop + plotHeight;
              const yWarn = yBottom - warnHeight;
              const yCrit = yWarn - critHeight;

              return (
                <g
                  key={b.bucketKey}
                  className="cursor-pointer group"
                  onClick={() => onSelectBucket(isSelected ? null : b)}
                  onMouseEnter={() => setHoveredBucket(b)}
                  onMouseLeave={() => setHoveredBucket(null)}
                >
                  {/* Highlight Column on Hover or Selection */}
                  {(isHovered || isSelected) && (
                    <rect
                      x={paddingLeft + idx * barSlotWidth}
                      y={paddingTop}
                      width={barSlotWidth}
                      height={plotHeight}
                      fill={isSelected ? '#245B45' : '#252B28'}
                      opacity={isSelected ? 0.08 : 0.04}
                      rx="2"
                    />
                  )}

                  {/* Warning Bar Segment */}
                  {b.warningCount > 0 && (
                    <rect
                      x={xLeft}
                      y={yWarn}
                      width={barWidth}
                      height={warnHeight}
                      fill="#D9A441"
                      rx={b.criticalCount === 0 ? 2 : 0}
                      opacity={isSelected ? 1 : 0.85}
                    />
                  )}

                  {/* Critical Bar Segment */}
                  {b.criticalCount > 0 && (
                    <rect
                      x={xLeft}
                      y={yCrit}
                      width={barWidth}
                      height={critHeight}
                      fill="#D95757"
                      rx={2}
                      opacity={isSelected ? 1 : 0.9}
                    />
                  )}

                  {/* Selection Indicator Pip */}
                  {isSelected && (
                    <circle
                      cx={xCenter}
                      cy={yBottom + 16}
                      r="2.5"
                      fill="#245B45"
                    />
                  )}

                  {/* X-Axis Label (display every 2nd or 3rd label if many buckets) */}
                  {(buckets.length <= 12 || idx % Math.ceil(buckets.length / 10) === 0 || idx === buckets.length - 1) && (
                    <text
                      x={xCenter}
                      y={yBottom + 15}
                      textAnchor="middle"
                      fontSize="9"
                      fill="#252B28"
                      opacity={isSelected ? 0.95 : 0.6}
                      fontWeight={isSelected ? '600' : '400'}
                      fontFamily="Inter, sans-serif"
                    >
                      {b.displayLabel}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Peak dB Line & Markers */}
            {dbPoints.length > 1 && (
              <polyline
                fill="none"
                stroke="#245B45"
                strokeWidth="1.75"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={dbPolylineStr}
                opacity="0.85"
              />
            )}

            {dbPoints.map((p, idx) => (
              <g key={idx}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="3"
                  fill="#FAFAF7"
                  stroke="#245B45"
                  strokeWidth="1.5"
                />
              </g>
            ))}
          </svg>

          {/* Hover / Selected Detail Card */}
          {(hoveredBucket || selectedBucket) && (
            <div className="mt-2 p-2.5 bg-surface-warm border border-surface-border rounded-md text-xs flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-surface-charcoal">
                  Interval: {(hoveredBucket || selectedBucket)?.displayLabel}
                </span>
                <span className="text-[11px] font-mono text-surface-charcoal/60">
                  ({(hoveredBucket || selectedBucket)?.bucketKey})
                </span>
              </div>

              <div className="flex items-center gap-4 text-[11px]">
                <div className="flex items-center gap-1 font-medium text-surface-charcoal">
                  <span>Total:</span>
                  <span className="font-bold">{(hoveredBucket || selectedBucket)?.totalCount}</span>
                </div>
                <div className="flex items-center gap-1 text-[#D95757] font-medium">
                  <AlertOctagon className="w-3 h-3" />
                  <span>Critical:</span>
                  <span className="font-bold">{(hoveredBucket || selectedBucket)?.criticalCount}</span>
                </div>
                <div className="flex items-center gap-1 text-[#D9A441] font-medium">
                  <AlertTriangle className="w-3 h-3" />
                  <span>Warning:</span>
                  <span className="font-bold">{(hoveredBucket || selectedBucket)?.warningCount}</span>
                </div>
                <div className="flex items-center gap-1 text-forest font-medium">
                  <Volume2 className="w-3 h-3" />
                  <span>Peak SPL:</span>
                  <span className="font-bold">
                    {(hoveredBucket || selectedBucket)?.peakDb !== null
                      ? `${(hoveredBucket || selectedBucket)!.peakDb!.toFixed(1)} dB`
                      : 'N/A'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
