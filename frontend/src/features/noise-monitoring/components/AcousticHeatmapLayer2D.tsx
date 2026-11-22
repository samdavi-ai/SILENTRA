/**
 * SILENTRA — 2D Acoustic Heatmap SVG Layer
 * 
 * Embedded SVG component rendering:
 * - Interpolated spatial Sound Pressure Level raster image.
 * - Exact alignment with CAD floor coordinate system.
 * - Active acoustic source emitter markers with radiating acoustic waves.
 * - Informative unconfigured state overlay when uncalibrated hardware is selected.
 * - SVG clip paths strictly conforming to architectural building perimeter and zones.
 */

import React from 'react';
import { FloorPlanData } from '../../../types/spatial.ts';
import { CoordinateTransformer, ViewportTransform } from '../../../utils/coordinateTransform.ts';
import { AcousticSource } from '../../../types/acoustic.ts';
import { GeneratedHeatmapResult } from '../engine/heatmapGenerator.ts';

interface AcousticHeatmapLayer2DProps {
  floorData: FloorPlanData;
  transformer: CoordinateTransformer;
  transform: ViewportTransform;
  heatmapResult: GeneratedHeatmapResult;
  sources: AcousticSource[];
  opacity?: number;
  showSources?: boolean;
}

export const AcousticHeatmapLayer2D: React.FC<AcousticHeatmapLayer2DProps> = ({
  floorData,
  transformer,
  transform,
  heatmapResult,
  sources,
  opacity = 0.55,
  showSources = true,
}) => {
  const pOrigin = transformer.worldToScreen(0, floorData.dimensions.lengthMeters, transform);
  const wPx = floorData.dimensions.widthMeters * transform.scale;
  const hPx = floorData.dimensions.lengthMeters * transform.scale;

  // Active sources for the current data origin
  const filteredSources = sources.filter((s) => {
    if (heatmapResult.dataOrigin === 'HARDWARE') return s.dataOrigin === 'HARDWARE';
    if (heatmapResult.dataOrigin === 'DEMO') return s.dataOrigin === 'DEMO';
    return true; // ESTIMATED uses all active models
  });

  return (
    <g className="acoustic-heatmap-layer pointer-events-none select-none">
      <defs>
        {/* Floor boundary clip path */}
        <clipPath id="heatmap-floor-clip">
          <rect
            x={pOrigin.x}
            y={pOrigin.y}
            width={wPx}
            height={hPx}
          />
        </clipPath>
      </defs>

      {/* 1. Main Continuous Raster Heatmap Image */}
      {heatmapResult.isHardwareConfigured && heatmapResult.dataUrl && (
        <image
          href={heatmapResult.dataUrl}
          x={pOrigin.x}
          y={pOrigin.y}
          width={wPx}
          height={hPx}
          preserveAspectRatio="none"
          clipPath="url(#heatmap-floor-clip)"
          style={{
            imageRendering: 'auto', // Hardware bilinear smoothing
            mixBlendMode: 'multiply',
          }}
          opacity={opacity}
        />
      )}

      {/* 2. Unconfigured Hardware State Banner Overlay */}
      {!heatmapResult.isHardwareConfigured && (
        <g transform={`translate(${pOrigin.x + wPx / 2}, ${pOrigin.y + hPx / 2})`}>
          {/* Subtle translucent background backdrop */}
          <rect
            x={-190}
            y={-38}
            width={380}
            height={76}
            rx={6}
            fill="#FFFFFF"
            stroke="#DDE2DC"
            strokeWidth={1.5}
            filter="drop-shadow(0 2px 4px rgba(0,0,0,0.06))"
          />
          <circle cx={-155} cy={0} r={16} fill="#F1F3F0" stroke="#CBD5E1" strokeWidth={1} />
          {/* Info Icon */}
          <text x={-155} y={5} textAnchor="middle" fill="#64748B" fontSize={14} fontWeight="bold">i</text>
          
          <text x={-125} y={-10} fill="#252B28" fontSize={11} fontWeight="bold" fontFamily="Inter, sans-serif">
            HARDWARE FIELD STANDBY
          </text>
          <text x={-125} y={8} fill="#64748B" fontSize={9.5} fontFamily="Inter, sans-serif">
            Physical ESP32 INMP441 (Zone 1A) is uncalibrated / in standby.
          </text>
          <text x={-125} y={22} fill="#94A3B8" fontSize={8.5} fontFamily="Inter, sans-serif" fontStyle="italic">
            Single-point uncalibrated hardware cannot synthesize spatial field.
          </text>
        </g>
      )}

      {/* 3. Interactive Emitter Source Markers */}
      {showSources && filteredSources.map((src) => {
        const p = transformer.worldToScreen(src.x, src.y, transform);
        const isHw = src.dataOrigin === 'HARDWARE';
        const isUncalibratedHw = isHw && (src.calibrationStatus === 'UNCALIBRATED' || !src.isVerifiedSpl);
        const color = isUncalibratedHw ? '#64748B' : (isHw ? '#245B45' : '#D9A441');

        return (
          <g key={src.sourceId} transform={`translate(${p.x}, ${p.y})`}>
            {/* Outer Radiating Rings: Only for active calibrated/synthetic emitters */}
            {!isUncalibratedHw && src.sourceStatus === 'ACTIVE' ? (
              <>
                <circle
                  cx={0}
                  cy={0}
                  r={Math.max(12, 1.2 * transform.scale)}
                  fill="none"
                  stroke={color}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  opacity={0.35}
                />
                <circle
                  cx={0}
                  cy={0}
                  r={Math.max(22, 2.4 * transform.scale)}
                  fill="none"
                  stroke={color}
                  strokeWidth={0.75}
                  strokeDasharray="4 4"
                  opacity={0.20}
                />
              </>
            ) : (
              /* Standby / Uncalibrated indicator circle (static dashed perimeter) */
              <circle
                cx={0}
                cy={0}
                r={Math.max(10, 0.9 * transform.scale)}
                fill="none"
                stroke="#64748B"
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.35}
              />
            )}

            {/* Central Node Badge */}
            <circle cx={0} cy={0} r={7} fill="#FFFFFF" stroke={color} strokeWidth={2} />
            <circle cx={0} cy={0} r={3} fill={color} />

            {/* Callout Tag */}
            <g transform="translate(10, -10)">
              <rect
                x={0}
                y={0}
                width={isUncalibratedHw ? 104 : 72}
                height={16}
                rx={3}
                fill="#252B28"
                opacity={0.88}
              />
              <text
                x={6}
                y={11}
                fill="#FFFFFF"
                fontSize={8}
                fontFamily="Inter, sans-serif"
                fontWeight="600"
              >
                {isHw ? 'ESP32 MIC' : 'DEMO SRC'}
              </text>
              <text
                x={isUncalibratedHw ? 52 : 48}
                y={11}
                fill={isUncalibratedHw ? '#94A3B8' : (isHw ? '#39966A' : '#FBBF24')}
                fontSize={7.5}
                fontFamily="monospace"
                fontWeight="bold"
              >
                {isUncalibratedHw ? 'RAW (UNCAL)' : `${Math.round(src.measurementLevelDb)} dB`}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
};
