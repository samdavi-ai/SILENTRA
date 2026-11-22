import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLibraryStore } from '../../store/useLibraryStore';
import { ArchitecturalCanvas2D } from './ArchitecturalCanvas2D';
import { LibraryScene3D } from './3d/LibraryScene3D';
import { SeatInspectorPanel } from './SeatInspectorPanel';
import { FLOOR_1_CAD_DATA } from '../../data/floorLayoutL1';
import { SharedAcousticField, AcousticDataOrigin } from '../../types/acoustic';
import { INITIAL_ACOUSTIC_SOURCES } from '../noise-monitoring/data/demoAcousticSources';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../noise-monitoring/data/acousticZoneConfig';
import { generateSharedAcousticField } from '../noise-monitoring/engine/heatmapGenerator';
import { 
  Layers, 
  Box, 
  Flame, 
  Building, 
  ArrowRight 
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { ArchitecturalSeat } from '../../types/spatial';

export const LibraryViewPage: React.FC = () => {
  const { 
    floors, 
    selectedFloorId, 
    setSelectedFloorId, 
    selectedSeatId, 
    selectSeat,
    seats: storeSeats,
    viewMode,
    setViewMode,
  } = useLibraryStore();

  const currentFloor = floors.find((f) => f.id === selectedFloorId) || floors[0];
  const [searchParams] = useSearchParams();

  // Shared Heatmap State (Phase 4.2 Single Source of Truth for 2D & 3D)
  const [isHeatmapVisible, setIsHeatmapVisible] = React.useState<boolean>(false);
  const [heatmapOrigin, setHeatmapOrigin] = React.useState<AcousticDataOrigin>('ESTIMATED');
  const [heatmapOpacity, setHeatmapOpacity] = React.useState<number>(0.55);
  const [selectedHeatmapZoneId, setSelectedHeatmapZoneId] = React.useState<string | 'ALL'>('ALL');

  useEffect(() => {
    const seatParam = searchParams.get('seat');
    if (seatParam) {
      const found = FLOOR_1_CAD_DATA.seats.find(
        (s) => s.id.toLowerCase() === seatParam.toLowerCase() || s.seatCode.toLowerCase() === seatParam.toLowerCase()
      );
      if (found) {
        selectSeat(found.id);
      } else {
        selectSeat(seatParam);
      }
    }
    const floorParam = searchParams.get('floor');
    if (floorParam) {
      setSelectedFloorId(floorParam);
    }
    const viewParam = searchParams.get('view');
    if (viewParam === '3d' || viewParam === '2d' || viewParam === 'heatmap') {
      setViewMode(viewParam);
    }
    const heatmapParam = searchParams.get('heatmap');
    if (heatmapParam === 'true' || viewParam === 'heatmap') {
      setIsHeatmapVisible(true);
    } else if (heatmapParam === 'false') {
      setIsHeatmapVisible(false);
    }
    const originParam = searchParams.get('hm_origin');
    if (originParam === 'ESTIMATED' || originParam === 'DEMO' || originParam === 'HARDWARE') {
      setHeatmapOrigin(originParam);
    }
    const zoneParam = searchParams.get('hm_zone');
    if (zoneParam) {
      const match = FLOOR_1_CAD_DATA.zones.find(
        (z) => z.id.toLowerCase() === zoneParam.toLowerCase() || z.code.toLowerCase() === zoneParam.toLowerCase()
      );
      if (match) {
        setSelectedHeatmapZoneId(match.id);
      } else if (zoneParam === 'ALL') {
        setSelectedHeatmapZoneId('ALL');
      }
    }
    const opacityParam = searchParams.get('hm_opacity');
    if (opacityParam) {
      const val = parseFloat(opacityParam);
      if (!isNaN(val) && val >= 0.1 && val <= 1.0) {
        setHeatmapOpacity(val);
      }
    }
  }, [searchParams, selectSeat, setSelectedFloorId, setViewMode]);

  // Canonical Shared Acoustic Field (Single source of truth consumed identically by 2D CAD & 3D Three.js)
  const sharedAcousticField = React.useMemo<SharedAcousticField | null>(() => {
    if (!isHeatmapVisible) return null;
    return generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: FLOOR_1_CAD_DATA.dimensions.widthMeters,
        lengthMeters: FLOOR_1_CAD_DATA.dimensions.lengthMeters,
        resolutionMeters: 0.25,
        opacity: heatmapOpacity,
        selectedZoneId: selectedHeatmapZoneId,
        dataOrigin: heatmapOrigin,
      }
    );
  }, [isHeatmapVisible, heatmapOrigin, heatmapOpacity, selectedHeatmapZoneId]);

  // Retrieve current active architectural seat for inspector
  const activeArchitecturalSeat = React.useMemo<ArchitecturalSeat | null>(() => {
    if (!selectedSeatId) return null;
    const cadSeat = FLOOR_1_CAD_DATA.seats.find((s) => s.id === selectedSeatId);
    if (!cadSeat) return null;
    const storeSeat = storeSeats.find((s) => s.id === selectedSeatId);
    if (!storeSeat) return cadSeat;
    return {
      ...cadSeat,
      status: storeSeat.status,
      connectivity: storeSeat.connectivity,
      isSimulated: storeSeat.isSimulated,
      dataOrigin: storeSeat.dataOrigin,
      lastStatusChange: storeSeat.lastStatusChange,
    };
  }, [selectedSeatId, storeSeats]);

  // Seat KPI breakdown for currently active floor
  const floorSeats = storeSeats.filter((s) => s.floorId === selectedFloorId);
  const occupiedCount = floorSeats.filter((s) => s.status === 'OCCUPIED').length;
  const availableCount = floorSeats.filter((s) => s.status === 'AVAILABLE').length;
  const unknownCount = floorSeats.filter((s) => s.status === 'UNKNOWN').length;

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] bg-white border border-surface-border rounded shadow-xs overflow-hidden">
      
      {/* ============================================================================== */}
      {/* 1. TOP CAD WORKSPACE TOOLBAR */}
      {/* ============================================================================== */}
      <div className="px-4 py-2.5 border-b border-surface-border bg-surface-grey/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
        
        {/* Left Section: Floor Level Selector */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-surface-charcoal/70 uppercase tracking-wider mr-0.5">
            Floor:
          </span>
          <div className="flex items-center bg-white rounded p-0.5 border border-surface-border shadow-xs">
            {floors.map((floor) => {
              const isSelected = selectedFloorId === floor.id;
              const hasGeometry = floor.id === 'floor-1';
              return (
                <button
                  key={floor.id}
                  onClick={() => setSelectedFloorId(floor.id)}
                  className={cn(
                    "px-3 py-1 text-xs font-medium rounded transition-all flex items-center gap-1.5",
                    isSelected
                      ? "bg-forest text-white font-semibold shadow-xs"
                      : "text-surface-charcoal/80 hover:text-surface-charcoal hover:bg-surface-grey"
                  )}
                >
                  <span>L{floor.floorNumber}</span>
                  {!hasGeometry && (
                    <span className={cn(
                      "text-[9px] px-1 py-0.2 rounded font-normal",
                      isSelected ? "bg-white/20 text-white" : "text-surface-charcoal/50"
                    )}>
                      Draft
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center gap-2 pl-2 border-l border-surface-border text-xs text-surface-charcoal/80 font-medium">
            <span>{currentFloor?.name}</span>
            {selectedFloorId === 'floor-1' && (
              <span className="text-[10px] font-mono bg-forest/10 text-forest px-1.5 py-0.5 rounded font-semibold border border-forest/20">
                ACTIVE FLOOR PLAN
              </span>
            )}
          </div>
        </div>

        {/* Center Section: View Mode Switcher */}
        <div className="flex items-center bg-white rounded p-0.5 border border-surface-border shadow-xs">
          {/* 2D CAD */}
          <button
            onClick={() => setViewMode('2d')}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded transition-colors",
              viewMode === '2d' || (viewMode === 'heatmap' && !isHeatmapVisible)
                ? "bg-forest text-white shadow-xs"
                : "text-surface-charcoal/70 hover:text-surface-charcoal"
            )}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>2D CAD</span>
          </button>

          {/* 3D View — Active Phase 3 / 4.2 Digital Twin */}
          <button
            onClick={() => setViewMode('3d')}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded transition-colors",
              viewMode === '3d'
                ? "bg-forest text-white shadow-xs"
                : "text-surface-charcoal/70 hover:text-surface-charcoal"
            )}
          >
            <Box className="w-3.5 h-3.5" />
            <span>3D View</span>
          </button>

          {/* Noise Heatmap — Shared 2D / 3D Acoustic Layer */}
          <button
            onClick={() => setIsHeatmapVisible(!isHeatmapVisible)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded transition-colors",
              isHeatmapVisible
                ? "bg-forest text-white shadow-xs font-semibold"
                : "text-surface-charcoal/70 hover:text-surface-charcoal"
            )}
          >
            <Flame className={cn("w-3.5 h-3.5", isHeatmapVisible ? "text-amber-300" : "text-amber-600")} />
            <span>Noise Heatmap</span>
          </button>
        </div>

        {/* Right Section: Real-time Floor Seat Metrics Pill */}
        <div className="hidden lg:flex items-center gap-3 text-xs font-mono bg-white px-2.5 py-1 rounded border border-surface-border shadow-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#39966A]" />
            <span className="text-surface-charcoal/70 font-sans">Avail:</span>
            <span className="font-bold text-forest">{availableCount}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#D95757]" />
            <span className="text-surface-charcoal/70 font-sans">Occ:</span>
            <span className="font-bold text-status-occupied">{occupiedCount}</span>
          </div>
          {unknownCount > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#929B96]" />
              <span className="text-surface-charcoal/70 font-sans">Unknown:</span>
              <span className="font-bold text-surface-charcoal/70">{unknownCount}</span>
            </div>
          )}
        </div>

      </div>

      {/* ============================================================================== */}
      {/* 2. MAIN CAD VIEWPORT & INSPECTOR WORKSPACE */}
      {/* ============================================================================== */}
      <div className="flex-1 flex overflow-hidden relative">
        
        {/* VIEWPORT AREA */}
        <div className="flex-1 relative flex flex-col bg-[#FAFAF7]">
          {selectedFloorId === 'floor-1' ? (
            viewMode === '3d' ? (
              <LibraryScene3D
                floorData={FLOOR_1_CAD_DATA}
                selectedSeatId={selectedSeatId}
                onSeatSelect={(seat) => selectSeat(seat ? seat.id : null)}
                isHeatmapActive={isHeatmapVisible}
                sharedAcousticField={sharedAcousticField}
                heatmapOrigin={heatmapOrigin}
                heatmapOpacity={heatmapOpacity}
                selectedHeatmapZoneId={selectedHeatmapZoneId}
                onToggleHeatmap={() => setIsHeatmapVisible(!isHeatmapVisible)}
                onChangeHeatmapOrigin={setHeatmapOrigin}
                onChangeHeatmapOpacity={setHeatmapOpacity}
                onSelectHeatmapZone={setSelectedHeatmapZoneId}
                onResetHeatmap={() => {
                  setHeatmapOrigin('ESTIMATED');
                  setHeatmapOpacity(0.55);
                  setSelectedHeatmapZoneId('ALL');
                }}
                className="flex-1"
              />
            ) : (
              <ArchitecturalCanvas2D
                floorData={FLOOR_1_CAD_DATA}
                selectedSeatId={selectedSeatId}
                onSeatSelect={(seat) => selectSeat(seat ? seat.id : null)}
                isHeatmapActive={isHeatmapVisible}
                sharedField={sharedAcousticField}
                heatmapOrigin={heatmapOrigin}
                heatmapOpacity={heatmapOpacity}
                selectedHeatmapZoneId={selectedHeatmapZoneId}
                onToggleHeatmap={(visible) => setIsHeatmapVisible(visible)}
                onChangeHeatmapOrigin={setHeatmapOrigin}
                onChangeHeatmapOpacity={setHeatmapOpacity}
                onSelectHeatmapZone={setSelectedHeatmapZoneId}
                onResetHeatmap={() => {
                  setHeatmapOrigin('ESTIMATED');
                  setHeatmapOpacity(0.55);
                  setSelectedHeatmapZoneId('ALL');
                }}
                className="flex-1"
              />
            )
          ) : (
            // Awaiting CAD Geometry View for Floor 2 & 3
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-surface-grey/20">
              <div className="max-w-md bg-white border border-surface-border rounded-lg p-6 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-forest/10 text-forest mx-auto flex items-center justify-center mb-3">
                  <Building className="w-6 h-6" />
                </div>
                
                <h3 className="text-base font-bold text-surface-charcoal mb-1">
                  {currentFloor?.name}
                </h3>
                
                <p className="text-xs text-surface-charcoal/60 mb-4 leading-relaxed">
                  Detailed architectural survey vectors and CAD geometry for Level {currentFloor?.floorNumber} are currently being drafted. Ground Floor (L1) serves as the active configured model.
                </p>

                <div className="bg-surface-grey rounded border border-surface-border p-3 mb-5 text-left text-xs space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-surface-charcoal/60">Floor Dimensions:</span>
                    <span className="font-mono font-medium">36.00m × 24.00m</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-charcoal/60">Target Seat Capacity:</span>
                    <span className="font-mono font-medium">{currentFloor?.totalSeats || 16} seats</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-charcoal/60">CAD Status:</span>
                    <span className="font-semibold text-status-offline">Awaiting Vector Import</span>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedFloorId('floor-1')}
                  className="w-full py-2 px-3 rounded bg-forest hover:bg-deep-forest text-white text-xs font-semibold shadow-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <span>Switch to Ground Floor (Active Floor Plan)</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLLAPSIBLE SEAT INSPECTOR PANEL */}
        <SeatInspectorPanel
          seat={activeArchitecturalSeat}
          onClose={() => selectSeat(null)}
        />
      </div>

      {/* ============================================================================== */}
      {/* 3. CAD WORKSPACE STATUS FOOTER */}
      {/* ============================================================================== */}
      <div className="px-4 py-1.5 border-t border-surface-border bg-surface-grey/60 flex flex-wrap items-center justify-between text-[11px] text-surface-charcoal/70 shrink-0 font-mono">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <span className="text-forest font-semibold">ORIGIN:</span>
            <span>(0.00, 0.00) Bottom-Left Corner</span>
          </div>
          <span className="text-surface-border">|</span>
          <div>
            <span className="text-forest font-semibold">GRID:</span>
            <span> 1.0m minor / 5.0m major</span>
          </div>
          <span className="text-surface-border hidden sm:inline">|</span>
          <div className="hidden sm:block">
            <span className="text-forest font-semibold">COORDINATE AXES:</span>
            <span> +X East, +Y North, +Z Height (Meters)</span>
          </div>
          {viewMode === '3d' && (
            <>
              <span className="text-surface-border hidden md:inline">|</span>
              <div className="hidden md:block text-surface-charcoal/60">
                <span>Orbit: Left-drag · Pan: Right-drag · Zoom: Scroll</span>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-forest" />
            <span className="font-sans font-medium">L1: 24 Seats (2 HW Prototype · 22 Demo)</span>
          </div>
          <span className="text-surface-border">|</span>
          <span className="text-forest font-semibold">
            {viewMode === '3d' ? 'SILENTRA 3D DIGITAL TWIN' : 'SILENTRA 2D CAD'}
          </span>
        </div>
      </div>

    </div>
  );
};
