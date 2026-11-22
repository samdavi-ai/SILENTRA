import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { FloorPlanData, ArchitecturalSeat } from '../../../types/spatial';
import { DEFAULT_ISOMETRIC_CAMERA } from '../../../utils/coordinateTransform3D';
import { FloorMesh3D } from './FloorMesh3D';
import { WallsMesh3D } from './WallsMesh3D';
import { FurnitureMesh3D } from './FurnitureMesh3D';
import { SeatsLayer3D } from './SeatsLayer3D';
import { ZoneLabels3D } from './ZoneLabels3D';
import { CameraControls3D, CameraControlsHandle } from './CameraControls3D';
import { AcousticHeatmapMesh3D, AcousticHoverInfo } from './AcousticHeatmapMesh3D';
import { AcousticHeatmapLegend } from '../../noise-monitoring/components/AcousticHeatmapLegend';
import { AcousticHeatmapControls } from '../../noise-monitoring/components/AcousticHeatmapControls';
import { BenchmarkCollector3D } from './BenchmarkCollector3D';
import { SharedAcousticField, AcousticDataOrigin } from '../../../types/acoustic';
import { INITIAL_ACOUSTIC_SOURCES } from '../../noise-monitoring/data/demoAcousticSources';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../../noise-monitoring/data/acousticZoneConfig';
import { generateSharedAcousticField, getSampleFromSharedField } from '../../noise-monitoring/engine/heatmapGenerator';
import { 
  RotateCcw, 
  Maximize2, 
  Minimize2, 
  Compass, 
  Scan,
  Layers,
  Flame,
  MapPin,
  Volume2
} from 'lucide-react';
import { cn } from '../../../lib/utils';

export interface LibraryScene3DProps {
  floorData: FloorPlanData;
  selectedSeatId: string | null;
  onSeatSelect: (seat: ArchitecturalSeat | null) => void;
  className?: string;
  isHeatmapActive?: boolean;
  sharedAcousticField?: SharedAcousticField | null;
  heatmapOrigin?: AcousticDataOrigin;
  heatmapOpacity?: number;
  selectedHeatmapZoneId?: string | 'ALL';
  onToggleHeatmap?: () => void;
  onChangeHeatmapOrigin?: (origin: AcousticDataOrigin) => void;
  onChangeHeatmapOpacity?: (opacity: number) => void;
  onSelectHeatmapZone?: (zoneId: string | 'ALL') => void;
  onResetHeatmap?: () => void;
}

export const LibraryScene3D: React.FC<LibraryScene3DProps> = ({
  floorData,
  selectedSeatId,
  onSeatSelect,
  className,
  isHeatmapActive: externalIsHeatmapActive,
  sharedAcousticField: externalSharedField,
  heatmapOrigin: externalHeatmapOrigin,
  heatmapOpacity: externalHeatmapOpacity,
  selectedHeatmapZoneId: externalSelectedZoneId,
  onToggleHeatmap,
  onChangeHeatmapOrigin,
  onChangeHeatmapOpacity,
  onSelectHeatmapZone,
  onResetHeatmap,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraControlsRef = useRef<CameraControlsHandle>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCutaway, setIsCutaway] = useState(true);
  const [activeCameraMode, setActiveCameraMode] = useState<'iso' | 'top'>('iso');
  const [searchParams] = useSearchParams();

  // Internal Fallback States (When rendered independently or via URL query parameters)
  const [internalHeatmapActive, setInternalHeatmapActive] = useState<boolean>(false);
  const [internalHeatmapOrigin, setInternalHeatmapOrigin] = useState<AcousticDataOrigin>('ESTIMATED');
  const [internalHeatmapOpacity, setInternalHeatmapOpacity] = useState<number>(0.55);
  const [internalSelectedZoneId, setInternalSelectedZoneId] = useState<string | 'ALL'>('ALL');
  const [hoverAcousticInfo, setHoverAcousticInfo] = useState<AcousticHoverInfo | null>(null);

  // Synchronize state with URL parameters
  useEffect(() => {
    const wallsParam = searchParams.get('walls');
    if (wallsParam === 'full') {
      setIsCutaway(false);
    } else if (wallsParam === 'cutaway') {
      setIsCutaway(true);
    }

    const heatmapParam = searchParams.get('heatmap');
    if (heatmapParam === 'true') {
      setInternalHeatmapActive(true);
    } else if (heatmapParam === 'false') {
      setInternalHeatmapActive(false);
    }

    const originParam = searchParams.get('hm_origin');
    if (originParam === 'ESTIMATED' || originParam === 'DEMO' || originParam === 'HARDWARE') {
      setInternalHeatmapOrigin(originParam);
    }

    const zoneParam = searchParams.get('hm_zone');
    if (zoneParam) {
      const match = floorData.zones.find(
        (z) => z.id.toLowerCase() === zoneParam.toLowerCase() || z.code.toLowerCase() === zoneParam.toLowerCase()
      );
      if (match) {
        setInternalSelectedZoneId(match.id);
      } else if (zoneParam === 'ALL') {
        setInternalSelectedZoneId('ALL');
      }
    }

    const opacityParam = searchParams.get('hm_opacity');
    if (opacityParam) {
      const val = parseFloat(opacityParam);
      if (!isNaN(val) && val >= 0.1 && val <= 1.0) {
        setInternalHeatmapOpacity(val);
      }
    }

    const camParam = searchParams.get('cam');
    if (camParam === 'zones') {
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([10, 18, 18], [4, 1.5, -3]);
      }, 100);
      return () => clearTimeout(timer);
    } else if (camParam === 'stacks') {
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([14, 10, 16], [3, 1.2, 5.5]);
      }, 100);
      return () => clearTimeout(timer);
    } else if (camParam === 'hw') {
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([-10, 5, -2], [-14.5, 0.5, -8]);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [searchParams, floorData.zones]);

  // Resolve Active State from external props or internal fallbacks
  const isHeatmapVisible = externalIsHeatmapActive !== undefined ? externalIsHeatmapActive : internalHeatmapActive;
  const activeOrigin = externalHeatmapOrigin !== undefined ? externalHeatmapOrigin : internalHeatmapOrigin;
  const activeOpacity = externalHeatmapOpacity !== undefined ? externalHeatmapOpacity : internalHeatmapOpacity;
  const activeZoneId = externalSelectedZoneId !== undefined ? externalSelectedZoneId : internalSelectedZoneId;

  // Memoized canonical Shared Acoustic Field (computed locally only if not provided externally)
  const fallbackSharedField = useMemo<SharedAcousticField | null>(() => {
    if (externalSharedField !== undefined) return externalSharedField;
    if (!isHeatmapVisible) return null;
    return generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      floorData.walls,
      floorData.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: floorData.dimensions.widthMeters,
        lengthMeters: floorData.dimensions.lengthMeters,
        resolutionMeters: 0.25,
        opacity: activeOpacity,
        selectedZoneId: activeZoneId,
        dataOrigin: activeOrigin,
      }
    );
  }, [
    externalSharedField,
    isHeatmapVisible,
    activeOrigin,
    activeOpacity,
    activeZoneId,
    floorData.dimensions.widthMeters,
    floorData.dimensions.lengthMeters,
    floorData.walls,
    floorData.zones,
  ]);

  const activeField = externalSharedField !== undefined ? externalSharedField : fallbackSharedField;

  // Deterministic hover query from URL (e.g., hover_coords=12.5,10.0 for automated verification)
  useEffect(() => {
    const hoverCoordsParam = searchParams.get('hover_coords');
    if (hoverCoordsParam && activeField && isHeatmapVisible) {
      const parts = hoverCoordsParam.split(',').map((v) => parseFloat(v.trim()));
      if (parts.length === 2 && !isNaN(parts[0]!) && !isNaN(parts[1]!)) {
        const x = parts[0]!;
        const y = parts[1]!;
        const sample = getSampleFromSharedField(activeField, x, y);
        if (sample && sample.isValid) {
          setHoverAcousticInfo({
            worldCoord: { x, y },
            levelDb: sample.levelDb,
            zoneCode: sample.zoneCode,
            dataOrigin: sample.dataOrigin,
            sourceProvenance: sample.sourceProvenance,
            isValid: true,
          });
        }
      }
    }
  }, [searchParams, activeField, isHeatmapVisible]);

  // Event Handlers
  const handleToggleHeatmap = () => {
    if (onToggleHeatmap) {
      onToggleHeatmap();
    } else {
      setInternalHeatmapActive(!internalHeatmapActive);
    }
  };

  const handleToggleHeatmapDirect = (visible: boolean) => {
    if (externalIsHeatmapActive !== undefined && onToggleHeatmap) {
      if (visible !== isHeatmapVisible) {
        onToggleHeatmap();
      }
    } else {
      setInternalHeatmapActive(visible);
    }
  };

  const handleChangeOrigin = (origin: AcousticDataOrigin) => {
    if (onChangeHeatmapOrigin) {
      onChangeHeatmapOrigin(origin);
    } else {
      setInternalHeatmapOrigin(origin);
    }
  };

  const handleChangeOpacity = (opacity: number) => {
    if (onChangeHeatmapOpacity) {
      onChangeHeatmapOpacity(opacity);
    } else {
      setInternalHeatmapOpacity(opacity);
    }
  };

  const handleSelectZone = (zoneId: string | 'ALL') => {
    if (onSelectHeatmapZone) {
      onSelectHeatmapZone(zoneId);
    } else {
      setInternalSelectedZoneId(zoneId);
    }
  };

  const handleResetHeatmap = () => {
    if (onResetHeatmap) {
      onResetHeatmap();
    } else {
      setInternalHeatmapOrigin('ESTIMATED');
      setInternalHeatmapOpacity(0.55);
      setInternalSelectedZoneId('ALL');
    }
  };

  // Fullscreen toggle
  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      try {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } catch (err) {
        console.error('Fullscreen request failed:', err);
      }
    } else {
      await document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  // Reset Camera to default isometric viewpoint
  const handleResetCamera = () => {
    setActiveCameraMode('iso');
    cameraControlsRef.current?.resetCamera();
  };

  // Fit Entire Floor
  const handleFitFloor = () => {
    setActiveCameraMode('iso');
    cameraControlsRef.current?.fitEntireFloor();
  };

  // Toggle Top-Down Plan View vs Isometric Perspective
  const handleToggleTopView = () => {
    if (activeCameraMode === 'iso') {
      setActiveCameraMode('top');
      cameraControlsRef.current?.setTopDownView();
    } else {
      setActiveCameraMode('iso');
      cameraControlsRef.current?.setIsometricView();
    }
  };

  return (
    <div 
      ref={containerRef} 
      className={cn("relative w-full h-full bg-[#E5E9E4] overflow-hidden select-none", className)}
    >
      {/* ============================================================================== */}
      {/* 1. REACT THREE FIBER CANVAS WITH ACES FILMIC TONE MAPPING */}
      {/* ============================================================================== */}
      <Canvas
        shadows
        camera={{
          position: DEFAULT_ISOMETRIC_CAMERA.position,
          fov: DEFAULT_ISOMETRIC_CAMERA.fov,
          near: DEFAULT_ISOMETRIC_CAMERA.near,
          far: DEFAULT_ISOMETRIC_CAMERA.far,
        }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          alpha: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        className="w-full h-full"
        onPointerMissed={() => onSeatSelect(null)}
      >
        {/* Uniform Restrained Facility Ambient Light */}
        <ambientLight intensity={0.60} color="#F4F6F4" />
        
        {/* Primary Key Sun Light with Soft Contact Shadows */}
        <directionalLight
          position={[22, 32, 18]}
          intensity={1.15}
          color="#FFFDF9"
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-near={0.5}
          shadow-camera-far={75}
          shadow-camera-left={-20}
          shadow-camera-right={20}
          shadow-camera-top={15}
          shadow-camera-bottom={-15}
          shadow-bias={-0.0003}
        />

        {/* Secondary Architectural Diffuse Ambient Fill */}
        <directionalLight 
          position={[-18, 22, -18]} 
          intensity={0.35} 
          color="#E2E8F0" 
        />

        {/* Natural Ground Bounce Light */}
        <hemisphereLight 
          color="#F8FAFC" 
          groundColor="#DCE2DC" 
          intensity={0.25} 
        />

        {/* 3D Architectural Scene Layers */}
        <FloorMesh3D zones={floorData.zones} />
        <WallsMesh3D walls={floorData.walls} isCutaway={isCutaway} />
        <FurnitureMesh3D furniture={floorData.furniture} gates={floorData.gates} />
        <SeatsLayer3D 
          cadSeats={floorData.seats} 
          selectedSeatId={selectedSeatId} 
          onSeatSelect={onSeatSelect} 
        />
        <ZoneLabels3D zones={floorData.zones} />

        {/* 3D Acoustic Heatmap Layer (Phase 4.2) */}
        {isHeatmapVisible && (
          <AcousticHeatmapMesh3D
            field={activeField}
            sources={INITIAL_ACOUSTIC_SOURCES}
            opacity={activeOpacity}
            onAcousticHover={setHoverAcousticInfo}
          />
        )}

        {/* Bounded Camera Controls */}
        <CameraControls3D ref={cameraControlsRef} />

        {/* Automated Performance Benchmark Collector (Phase 4.2.1) */}
        {searchParams.get('bench') === 'true' && (
          <BenchmarkCollector3D
            floorData={floorData}
            setHeatmapVisible={handleToggleHeatmapDirect}
            setHeatmapOpacity={handleChangeOpacity}
            setSelectedZoneId={handleSelectZone}
            setHeatmapOrigin={handleChangeOrigin}
          />
        )}
      </Canvas>

      {/* ============================================================================== */}
      {/* 2. TOP-LEFT ARCHITECTURAL HUD CONTROLS */}
      {/* ============================================================================== */}
      <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-white/95 backdrop-blur-xs p-1 rounded-md border border-surface-border shadow-xs z-10 pointer-events-auto">
        <button
          onClick={handleResetCamera}
          title="Reset Camera to Default Isometric (45° / 35°)"
          className="p-1.5 text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-grey rounded transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={handleFitFloor}
          title="Fit Entire Floor (36m × 24m)"
          className="p-1.5 text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-grey rounded transition-colors"
        >
          <Scan className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={handleToggleTopView}
          title={activeCameraMode === 'iso' ? "Switch to Top-Down Plan View" : "Switch to Isometric View"}
          className={cn(
            "p-1.5 rounded transition-colors",
            activeCameraMode === 'top' 
              ? "bg-forest text-white shadow-xs" 
              : "text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-grey"
          )}
        >
          <Compass className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-px bg-surface-border my-auto mx-0.5" />

        <button
          onClick={() => setIsCutaway(!isCutaway)}
          title={isCutaway ? "Switch to Full Height Exterior Walls" : "Switch to Cutaway Exterior Parapet (Unobstructed View)"}
          className={cn(
            "px-2 py-1 text-[11px] font-medium rounded flex items-center gap-1 transition-colors",
            isCutaway 
              ? "bg-surface-grey text-forest font-semibold border border-forest/20" 
              : "text-surface-charcoal/70 hover:bg-surface-grey"
          )}
        >
          <Layers className="w-3 h-3" />
          <span>{isCutaway ? "Cutaway" : "Full Walls"}</span>
        </button>

        <div className="h-4 w-px bg-surface-border my-auto mx-0.5" />

        {/* 3D Heatmap Toggle Button */}
        <button
          onClick={handleToggleHeatmap}
          title={isHeatmapVisible ? "Hide Acoustic Heatmap Layer" : "Show 3D Acoustic Heatmap Layer (SPL)"}
          className={cn(
            "px-2 py-1 text-[11px] font-medium rounded flex items-center gap-1.5 transition-colors",
            isHeatmapVisible 
              ? "bg-forest text-white shadow-xs font-semibold" 
              : "text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-grey"
          )}
        >
          <Flame className={cn("w-3.5 h-3.5", isHeatmapVisible ? "text-amber-300" : "text-amber-600")} />
          <span>Heatmap</span>
        </button>

        <div className="h-4 w-px bg-surface-border my-auto mx-0.5" />

        <button
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
          className="p-1.5 text-surface-charcoal/70 hover:text-surface-charcoal hover:bg-surface-grey rounded transition-colors"
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* ============================================================================== */}
      {/* 3. TOP-RIGHT 3D DIGITAL TWIN STATUS BADGE */}
      {/* ============================================================================== */}
      <div className="absolute top-3 right-3 flex items-center gap-2 bg-white/95 backdrop-blur-xs px-2.5 py-1 rounded-md border border-surface-border shadow-xs text-xs font-mono z-10">
        <span className="flex h-2 w-2 relative">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-forest opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-forest" />
        </span>
        <span className="font-semibold text-surface-charcoal text-[11px]">3D DIGITAL TWIN</span>
        <span className="text-surface-border">|</span>
        <span className="text-[10px] text-surface-charcoal/60">36.0m × 24.0m</span>
      </div>

      {/* ============================================================================== */}
      {/* 4. TOP-RIGHT ACOUSTIC HEATMAP CONTROLS (PHASE 4.2) */}
      {/* ============================================================================== */}
      {isHeatmapVisible && (
        <div className="absolute top-12 right-3 z-10 max-w-[calc(100vw-1.5rem)] pointer-events-auto">
          <AcousticHeatmapControls
            isVisible={isHeatmapVisible}
            onToggleVisible={handleToggleHeatmap}
            dataOrigin={activeOrigin}
            onChangeDataOrigin={handleChangeOrigin}
            opacity={activeOpacity}
            onChangeOpacity={handleChangeOpacity}
            selectedZoneId={activeZoneId}
            onChangeSelectedZoneId={handleSelectZone}
            zones={floorData.zones}
            onReset={handleResetHeatmap}
          />
        </div>
      )}

      {/* ============================================================================== */}
      {/* 5. BOTTOM-RIGHT ACOUSTIC HEATMAP LEGEND (PHASE 4.2) */}
      {/* ============================================================================== */}
      {isHeatmapVisible && (
        <div className="absolute bottom-3 right-3 z-10 pointer-events-auto">
          <AcousticHeatmapLegend
            minDb={activeField?.minObservedDb ?? 0}
            maxDb={activeField?.maxObservedDb ?? 0}
            dataOrigin={activeOrigin}
            opacity={activeOpacity}
            isHardwareConfigured={activeField?.isHardwareConfigured ?? true}
          />
        </div>
      )}

      {/* ============================================================================== */}
      {/* 6. BOTTOM-LEFT INTERACTIVE 3D LEGEND & ACOUSTIC HOVER INSPECTION HUD */}
      {/* ============================================================================== */}
      <div className="absolute bottom-3 left-3 flex flex-col gap-2 z-10 pointer-events-auto">
        {/* Real-time Acoustic Hover Readout HUD */}
        {isHeatmapVisible && (
          <div className="bg-white/95 backdrop-blur-xs px-3 py-1.5 rounded-md border border-surface-border shadow-xs flex items-center gap-2 text-xs font-mono font-medium max-w-[420px]">
            <MapPin className="w-3.5 h-3.5 text-forest shrink-0" />
            <span className="text-surface-charcoal truncate">
              {hoverAcousticInfo ? (
                <>
                  X: <span className="text-forest font-semibold">{hoverAcousticInfo.worldCoord.x.toFixed(2)}m</span>, 
                  Y: <span className="text-forest font-semibold ml-1">{hoverAcousticInfo.worldCoord.y.toFixed(2)}m</span>
                </>
              ) : (
                <span className="text-surface-charcoal/50 font-sans text-[11px]">Hover 3D floor for acoustic sampling</span>
              )}
            </span>
            {hoverAcousticInfo && (
              hoverAcousticInfo.isValid ? (
                <>
                  <span className="text-surface-border">|</span>
                  <Volume2 className="w-3.5 h-3.5 text-forest shrink-0" />
                  <span className="font-bold text-forest">
                    {hoverAcousticInfo.levelDb.toFixed(1)} dB
                  </span>
                  <span className="text-[10px] text-surface-charcoal/60 font-sans shrink-0">
                    ({hoverAcousticInfo.zoneCode} · {hoverAcousticInfo.dataOrigin})
                  </span>
                  <span className="text-[9px] bg-forest/10 text-forest px-1.5 py-0.5 rounded border border-forest/20 font-sans font-medium shrink-0">
                    {hoverAcousticInfo.sourceProvenance}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-surface-border">|</span>
                  <span className="text-[10px] text-amber-700/80 font-sans font-medium">
                    {hoverAcousticInfo.sourceProvenance}
                  </span>
                </>
              )
            )}
          </div>
        )}

        {/* 3D Seat Legend Bar */}
        <div className="bg-white/95 backdrop-blur-xs px-3 py-1.5 rounded-md border border-surface-border shadow-xs flex items-center gap-4 text-[11px] font-sans">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#39966A]" />
            <span className="text-surface-charcoal/80 font-medium">Available</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#D95757]" />
            <span className="text-surface-charcoal/80 font-medium">Occupied</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#929B96]" />
            <span className="text-surface-charcoal/80 font-medium">Unknown (HW Disconnected)</span>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 pl-2 border-l border-surface-border">
            <span className="w-2 h-2 rounded-xs bg-[#173D30] border border-[#C59B27]" />
            <span className="text-surface-charcoal/80 font-medium">Hardware IoT Node (S001 / S002)</span>
          </div>
        </div>
      </div>
    </div>
  );
};
