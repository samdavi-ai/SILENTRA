import React, { useRef, useState, useEffect } from 'react';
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
import { 
  RotateCcw, 
  Maximize2, 
  Minimize2, 
  Compass, 
  Scan,
  Layers
} from 'lucide-react';
import { cn } from '../../../lib/utils';

interface LibraryScene3DProps {
  floorData: FloorPlanData;
  selectedSeatId: string | null;
  onSeatSelect: (seat: ArchitecturalSeat | null) => void;
  className?: string;
}

export const LibraryScene3D: React.FC<LibraryScene3DProps> = ({
  floorData,
  selectedSeatId,
  onSeatSelect,
  className,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraControlsRef = useRef<CameraControlsHandle>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCutaway, setIsCutaway] = useState(true);
  const [activeCameraMode, setActiveCameraMode] = useState<'iso' | 'top'>('iso');
  const [searchParams] = useSearchParams();

  // Support camera presets and walls query parameters for deep-linking and visual verification
  useEffect(() => {
    const wallsParam = searchParams.get('walls');
    if (wallsParam === 'full') {
      setIsCutaway(false);
    } else if (wallsParam === 'cutaway') {
      setIsCutaway(true);
    }

    const camParam = searchParams.get('cam');
    if (camParam === 'zones') {
      // Perspective framing all three zone annotations
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([10, 18, 18], [4, 1.5, -3]);
      }, 100);
      return () => clearTimeout(timer);
    } else if (camParam === 'stacks') {
      // Close-up framing bookshelf ranges and study tables
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([14, 10, 16], [3, 1.2, 5.5]);
      }, 100);
      return () => clearTimeout(timer);
    } else if (camParam === 'hw') {
      // Close-up framing physical hardware prototype seats S001 and S002
      const timer = setTimeout(() => {
        cameraControlsRef.current?.setPresetView([-10, 5, -2], [-14.5, 0.5, -8]);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [searchParams]);

  // Handle Fullscreen toggle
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

        {/* Bounded Camera Controls */}
        <CameraControls3D ref={cameraControlsRef} />
      </Canvas>

      {/* ============================================================================== */}
      {/* 2. TOP-LEFT ARCHITECTURAL HUD CONTROLS */}
      {/* ============================================================================== */}
      <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-white/95 backdrop-blur-xs p-1 rounded-md border border-surface-border shadow-xs z-10">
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
      {/* 4. BOTTOM-LEFT INTERACTIVE 3D LEGEND BAR */}
      {/* ============================================================================== */}
      <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-xs px-3 py-1.5 rounded-md border border-surface-border shadow-xs flex items-center gap-4 text-[11px] z-10 font-sans">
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
  );
};
