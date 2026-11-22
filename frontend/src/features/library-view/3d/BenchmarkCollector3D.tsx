/**
 * SILENTRA — Phase 4.2.1: 3D Heatmap Performance & Lifecycle Benchmark Collector
 * 
 * High-precision, automated in-engine performance profiler:
 * - Runs directly inside React Three Fiber render loop via useFrame and useThree.
 * - Collects real frame intervals (performance.now()), FPS, frame-time percentiles (P50, P95, P99).
 * - Queries WebGL renderer info (geometries, textures, draw calls, triangles).
 * - Profiles initial and repeated heatmap generation execution times.
 * - Executes automated 20-cycle toggle stress test to verify texture/geometry disposal.
 * - Emits benchmark results to window.__SILENTRA_BENCHMARK__ and console log.
 */

import React, { useState, useRef } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { FloorPlanData } from '../../../types/spatial';
import { AcousticDataOrigin } from '../../../types/acoustic';
import { INITIAL_ACOUSTIC_SOURCES } from '../../noise-monitoring/data/demoAcousticSources';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../../noise-monitoring/data/acousticZoneConfig';
import { generateSharedAcousticField } from '../../noise-monitoring/engine/heatmapGenerator';

export interface ConditionBenchmark {
  condition: string;
  frameCount: number;
  avgFps: number;
  minFps: number;
  meanFrameTimeMs: number;
  p50FrameTimeMs: number;
  p95FrameTimeMs: number;
  p99FrameTimeMs: number;
  geometries: number;
  textures: number;
  triangles: number;
  heapUsedMb: number | null;
}

export interface BenchmarkReport {
  testEnvironment: {
    userAgent: string;
    viewport: string;
    hardwareConcurrency: number;
    devicePixelRatio: number;
    glVendor: string;
    glRenderer: string;
    timestamp: string;
  };
  generationTiming: {
    initialGenTimeMs: number;
    warmGenTimeMs: number;
  };
  conditions: Record<string, ConditionBenchmark>;
  toggleStressTest: {
    cycles: number;
    initialTextures: number;
    peakTextures: number;
    finalTextures: number;
    initialGeometries: number;
    finalGeometries: number;
    leakDetected: boolean;
  };
  status: 'RUNNING' | 'COMPLETE';
}

declare global {
  interface Window {
    __SILENTRA_BENCHMARK__?: BenchmarkReport;
  }
}

interface BenchmarkCollector3DProps {
  floorData: FloorPlanData;
  setHeatmapVisible: (visible: boolean) => void;
  setHeatmapOpacity: (opacity: number) => void;
  setSelectedZoneId: (zoneId: string | 'ALL') => void;
  setHeatmapOrigin: (origin: AcousticDataOrigin) => void;
}

const FRAMES_PER_CONDITION = 60;

export const BenchmarkCollector3D: React.FC<BenchmarkCollector3DProps> = ({
  floorData,
  setHeatmapVisible,
  setHeatmapOpacity,
  setSelectedZoneId,
  setHeatmapOrigin,
}) => {
  const { gl, invalidate } = useThree();
  const [currentStage, setCurrentStage] = useState<string>('Initializing');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [report, setReport] = useState<BenchmarkReport | null>(null);

  // Benchmarking State Machine
  const stateRef = useRef<{
    phase: number;
    frameIndex: number;
    lastTime: number;
    deltas: number[];
    results: Record<string, ConditionBenchmark>;
    genTiming: { initialGenTimeMs: number; warmGenTimeMs: number };
    toggleStats: {
      initialTextures: number;
      peakTextures: number;
      finalTextures: number;
      initialGeometries: number;
      finalGeometries: number;
    };
    toggleCycle: number;
    isFinished: boolean;
  }>({
    phase: 0,
    frameIndex: 0,
    lastTime: 0,
    deltas: [],
    results: {},
    genTiming: { initialGenTimeMs: 0, warmGenTimeMs: 0 },
    toggleStats: {
      initialTextures: 0,
      peakTextures: 0,
      finalTextures: 0,
      initialGeometries: 0,
      finalGeometries: 0,
    },
    toggleCycle: 0,
    isFinished: false,
  });

  // Calculate statistics from delta array
  const computeStats = (name: string, deltas: number[]): ConditionBenchmark => {
    const valid = deltas.slice(5); // Trim first 5 frames to eliminate warm-up noise
    const sum = valid.reduce((a, b) => a + b, 0);
    const mean = sum / valid.length;
    const maxDelta = Math.max(...valid);
    const sorted = [...valid].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.50)] || mean;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || maxDelta;
    const p99 = sorted[Math.floor(sorted.length * 0.99)] || maxDelta;

    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const heapUsedMb = perfMem ? Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;

    return {
      condition: name,
      frameCount: valid.length,
      avgFps: Math.round(1000 / mean),
      minFps: Math.round(1000 / maxDelta),
      meanFrameTimeMs: Math.round(mean * 100) / 100,
      p50FrameTimeMs: Math.round(p50 * 100) / 100,
      p95FrameTimeMs: Math.round(p95 * 100) / 100,
      p99FrameTimeMs: Math.round(p99 * 100) / 100,
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      triangles: gl.info.render.triangles,
      heapUsedMb,
    };
  };

  useFrame(() => {
    const s = stateRef.current;
    if (s.isFinished) return;
    invalidate();

    const now = performance.now();
    if (s.lastTime === 0) {
      s.lastTime = now;
      return;
    }

    const delta = now - s.lastTime;
    s.lastTime = now;
    s.deltas.push(delta);
    s.frameIndex++;

    // Phase 0: Warmup and measure initial generation timing
    if (s.phase === 0) {
      if (s.frameIndex === 1) {
        setCurrentStage('Warmup & Generation Profiling');
        // Initial cold generation
        const t0 = performance.now();
        generateSharedAcousticField(
          INITIAL_ACOUSTIC_SOURCES,
          floorData.walls,
          floorData.zones,
          INITIAL_ZONE_ACOUSTIC_CONFIGS,
          {
            widthMeters: 36.0,
            lengthMeters: 24.0,
            resolutionMeters: 0.25,
            dataOrigin: 'ESTIMATED',
          }
        );
        s.genTiming.initialGenTimeMs = Math.round((performance.now() - t0) * 100) / 100;

        // Warm second generation
        const t1 = performance.now();
        generateSharedAcousticField(
          INITIAL_ACOUSTIC_SOURCES,
          floorData.walls,
          floorData.zones,
          INITIAL_ZONE_ACOUSTIC_CONFIGS,
          {
            widthMeters: 36.0,
            lengthMeters: 24.0,
            resolutionMeters: 0.25,
            dataOrigin: 'ESTIMATED',
          }
        );
        s.genTiming.warmGenTimeMs = Math.round((performance.now() - t1) * 100) / 100;

        // Ensure baseline condition A: Heatmap disabled
        setHeatmapVisible(false);
      }

      if (s.frameIndex >= 30) {
        s.phase = 1;
        s.frameIndex = 0;
        s.deltas = [];
        setCurrentStage('Condition A: Heatmap Disabled');
        setProgressPercent(10);
      }
      return;
    }

    // Phase 1: Condition A - Heatmap Disabled (Baseline)
    if (s.phase === 1) {
      if (s.frameIndex >= FRAMES_PER_CONDITION) {
        s.results['Condition A (Heatmap Disabled)'] = computeStats('Condition A (Heatmap Disabled)', s.deltas);
        s.phase = 2;
        s.frameIndex = 0;
        s.deltas = [];
        setHeatmapVisible(true);
        setHeatmapOpacity(0.45);
        setHeatmapOrigin('ESTIMATED');
        setSelectedZoneId('ALL');
        setCurrentStage('Condition B: Heatmap 45% Opacity');
        setProgressPercent(30);
      }
      return;
    }

    // Phase 2: Condition B - Heatmap Enabled at 45% Opacity
    if (s.phase === 2) {
      if (s.frameIndex >= FRAMES_PER_CONDITION) {
        s.results['Condition B (Heatmap 45% Opacity)'] = computeStats('Condition B (Heatmap 45% Opacity)', s.deltas);
        s.phase = 3;
        s.frameIndex = 0;
        s.deltas = [];
        setHeatmapVisible(true);
        setHeatmapOpacity(0.85);
        setCurrentStage('Condition C: Heatmap 85% Opacity');
        setProgressPercent(50);
      }
      return;
    }

    // Phase 3: Condition C - Heatmap Enabled at 85% Opacity
    if (s.phase === 3) {
      if (s.frameIndex >= FRAMES_PER_CONDITION) {
        s.results['Condition C (Heatmap 85% Opacity)'] = computeStats('Condition C (Heatmap 85% Opacity)', s.deltas);
        s.phase = 4;
        s.frameIndex = 0;
        s.deltas = [];
        setHeatmapVisible(true);
        setHeatmapOpacity(0.55);
        setSelectedZoneId('zone-1a'); // Zone-filtered to Silent Study Carrels
        setCurrentStage('Condition D: Zone-Filtered Heatmap (ZN-01A)');
        setProgressPercent(70);
      }
      return;
    }

    // Phase 4: Condition D - Zone-Filtered Heatmap (ZN-01A)
    if (s.phase === 4) {
      if (s.frameIndex >= FRAMES_PER_CONDITION) {
        s.results['Condition D (Zone-Filtered ZN-01A)'] = computeStats('Condition D (Zone-Filtered ZN-01A)', s.deltas);
        s.phase = 5;
        s.frameIndex = 0;
        s.deltas = [];
        s.toggleCycle = 0;
        s.toggleStats.initialTextures = gl.info.memory.textures;
        s.toggleStats.initialGeometries = gl.info.memory.geometries;
        s.toggleStats.peakTextures = gl.info.memory.textures;
        setCurrentStage('Condition E: 20-Cycle Toggle Stress Test');
        setProgressPercent(85);
      }
      return;
    }

    // Phase 5: Condition E - Automated 20-Cycle Toggle Stress Test
    if (s.phase === 5) {
      // Toggle every 3 frames across 20 cycles (60 frames total)
      if (s.frameIndex % 3 === 0) {
        s.toggleCycle++;
        const turnOn = s.toggleCycle % 2 === 1;
        setHeatmapVisible(turnOn);
        if (gl.info.memory.textures > s.toggleStats.peakTextures) {
          s.toggleStats.peakTextures = gl.info.memory.textures;
        }
      }

      if (s.toggleCycle >= 20) {
        setHeatmapVisible(false); // Settle back to disabled
        s.toggleStats.finalTextures = gl.info.memory.textures;
        s.toggleStats.finalGeometries = gl.info.memory.geometries;

        // Obtain WebGL debug info
        const glCtx = gl.getContext();
        const debugInfo = glCtx.getExtension('WEBGL_debug_renderer_info');
        const glVendor = debugInfo ? glCtx.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : 'Standard WebGL';
        const glRenderer = debugInfo ? glCtx.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : 'Standard GPU';

        const finalReport: BenchmarkReport = {
          testEnvironment: {
            userAgent: navigator.userAgent,
            viewport: `${window.innerWidth} × ${window.innerHeight}`,
            hardwareConcurrency: navigator.hardwareConcurrency || 4,
            devicePixelRatio: window.devicePixelRatio || 1,
            glVendor,
            glRenderer,
            timestamp: new Date().toISOString(),
          },
          generationTiming: s.genTiming,
          conditions: s.results,
          toggleStressTest: {
            cycles: 20,
            initialTextures: s.toggleStats.initialTextures,
            peakTextures: s.toggleStats.peakTextures,
            finalTextures: s.toggleStats.finalTextures,
            initialGeometries: s.toggleStats.initialGeometries,
            finalGeometries: s.toggleStats.finalGeometries,
            leakDetected: s.toggleStats.finalTextures > s.toggleStats.initialTextures + 1,
          },
          status: 'COMPLETE',
        };

        s.isFinished = true;
        setReport(finalReport);
        setCurrentStage('Benchmark Complete');
        setProgressPercent(100);
        window.__SILENTRA_BENCHMARK__ = finalReport;
        console.log('__SILENTRA_BENCHMARK_REPORT__' + JSON.stringify(finalReport));

        // Transmit benchmark telemetry to local test collector if available
        fetch('/api/benchmark-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(finalReport),
        }).catch(() => {});

        // Restore default 3D heatmap view
        setHeatmapVisible(true);
        setHeatmapOpacity(0.55);
        setSelectedZoneId('ALL');
      }
    }
  });

  return (
    <group position={[0, 4.0, 0]}>
      <Html center style={{ pointerEvents: 'none' }}>
        <div className="bg-[#173D30]/95 text-white border border-[#39966A] rounded-lg shadow-2xl p-4 min-w-[360px] font-sans select-none text-xs backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-white/20 pb-2 mb-2.5">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#39966A] animate-pulse" />
              <span className="font-bold tracking-wide font-mono text-[11px]">
                SILENTRA PERFORMANCE BENCHMARK
              </span>
            </div>
            <span className="font-mono text-[10px] text-[#A3B899]">
              {progressPercent}%
            </span>
          </div>

          <div className="space-y-1.5 mb-3 text-[11px]">
            <div className="flex justify-between">
              <span className="text-white/60">Active Stage:</span>
              <span className="font-semibold text-[#FBBF24]">{currentStage}</span>
            </div>
            {report && (
              <>
                <div className="flex justify-between border-t border-white/10 pt-1">
                  <span className="text-white/60">Initial Gen Time:</span>
                  <span className="font-mono font-bold text-white">{report.generationTiming.initialGenTimeMs} ms</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Base FPS (Off):</span>
                  <span className="font-mono font-bold text-[#39966A]">
                    {report.conditions['Condition A (Heatmap Disabled)']?.avgFps} FPS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Heatmap 45% FPS:</span>
                  <span className="font-mono font-bold text-[#39966A]">
                    {report.conditions['Condition B (Heatmap 45% Opacity)']?.avgFps} FPS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Heatmap 85% FPS:</span>
                  <span className="font-mono font-bold text-[#39966A]">
                    {report.conditions['Condition C (Heatmap 85% Opacity)']?.avgFps} FPS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Zone-Filtered FPS:</span>
                  <span className="font-mono font-bold text-[#39966A]">
                    {report.conditions['Condition D (Zone-Filtered ZN-01A)']?.avgFps} FPS
                  </span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-1">
                  <span className="text-white/60">20-Toggle Lifecycle:</span>
                  <span className="font-mono font-semibold text-[#39966A]">
                    {report.toggleStressTest.leakDetected ? 'LEAK DETECTED' : 'CLEAN DISPOSAL (0 Leaks)'}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Progress Bar */}
          <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
            <div 
              className="bg-[#39966A] h-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </Html>
    </group>
  );
};
