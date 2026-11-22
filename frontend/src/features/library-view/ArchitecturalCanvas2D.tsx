import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FloorPlanData, ArchitecturalSeat, SpatialZone, FurnitureItem, WallSegment, DoorOpening } from '../../types/spatial';
import { CoordinateTransformer, ViewportTransform, Point2D } from '../../utils/coordinateTransform';
import { useLibraryStore } from '../../store/useLibraryStore';
import { 
  ZoomIn, 
  ZoomOut, 
  Maximize2, 
  RotateCcw, 
  MapPin, 
  Compass, 
  Cpu, 
  Sparkles, 
  Layers,
  Volume2
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { AcousticHeatmapLayer2D } from '../noise-monitoring/components/AcousticHeatmapLayer2D';
import { AcousticHeatmapLegend } from '../noise-monitoring/components/AcousticHeatmapLegend';
import { AcousticHeatmapControls } from '../noise-monitoring/components/AcousticHeatmapControls';
import { generateAcousticHeatmapRaster, GeneratedHeatmapResult, getSampleFromSharedField } from '../noise-monitoring/engine/heatmapGenerator';
import { INITIAL_ACOUSTIC_SOURCES } from '../noise-monitoring/data/demoAcousticSources';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS, DEFAULT_WALL_ATTENUATION_CONFIG } from '../noise-monitoring/data/acousticZoneConfig';
import { estimateTotalSoundLevelAtPoint } from '../noise-monitoring/engine/propagationModel';
import { findZoneForPoint } from '../noise-monitoring/engine/acousticSampling';
import { AcousticDataOrigin, SharedAcousticField } from '../../types/acoustic';

interface ArchitecturalCanvas2DProps {
  floorData: FloorPlanData;
  className?: string;
  onSeatSelect?: (seat: ArchitecturalSeat | null) => void;
  selectedSeatId?: string | null;
  isHeatmapActive?: boolean;
  sharedField?: SharedAcousticField | null;
  heatmapOrigin?: AcousticDataOrigin;
  heatmapOpacity?: number;
  selectedHeatmapZoneId?: string | 'ALL';
  onToggleHeatmap?: (visible: boolean) => void;
  onChangeHeatmapOrigin?: (origin: AcousticDataOrigin) => void;
  onChangeHeatmapOpacity?: (opacity: number) => void;
  onSelectHeatmapZone?: (zoneId: string | 'ALL') => void;
  onResetHeatmap?: () => void;
}

export const ArchitecturalCanvas2D: React.FC<ArchitecturalCanvas2DProps> = ({
  floorData,
  className,
  onSeatSelect,
  selectedSeatId: externalSelectedSeatId,
  isHeatmapActive: externalIsHeatmapActive,
  sharedField: externalSharedField,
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
  const svgRef = useRef<SVGSVGElement>(null);

  // Store connection for global reactive seat states
  const { 
    selectedSeatId: storeSelectedSeatId, 
    selectSeat, 
    seats: storeSeats 
  } = useLibraryStore();

  const activeSelectedSeatId = externalSelectedSeatId !== undefined ? externalSelectedSeatId : storeSelectedSeatId;

  // Centralized coordinate transformer instance
  const transformer = useMemo(() => {
    return new CoordinateTransformer(
      floorData.dimensions.widthMeters,
      floorData.dimensions.lengthMeters
    );
  }, [floorData.dimensions.widthMeters, floorData.dimensions.lengthMeters]);

  // Viewport transformation state: Initialized with verified standard 15.0 px/m reference scale
  const [transform, setTransform] = useState<ViewportTransform>({
    scale: 15.0,
    panX: 40,
    panY: 40,
  });

  // Interaction states
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hasDragged, setHasDragged] = useState(false);
  const [cursorWorldCoord, setCursorWorldCoord] = useState<Point2D | null>(null);
  const [hoveredSeat, setHoveredSeat] = useState<ArchitecturalSeat | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [showZoneFills, setShowZoneFills] = useState(true);

  // Heatmap State (Phase 4.1 & Phase 4.2 Shared Field)
  const [searchParams] = useSearchParams();
  const [internalHeatmapVisible, setInternalHeatmapVisible] = useState(externalIsHeatmapActive ?? false);
  const [internalHeatmapOrigin, setInternalHeatmapOrigin] = useState<AcousticDataOrigin>('ESTIMATED');
  const [internalHeatmapOpacity, setInternalHeatmapOpacity] = useState<number>(0.50);
  const [internalSelectedHeatmapZoneId, setInternalSelectedHeatmapZoneId] = useState<string | 'ALL'>('ALL');

  useEffect(() => {
    if (externalIsHeatmapActive !== undefined) {
      setInternalHeatmapVisible(externalIsHeatmapActive);
    }
  }, [externalIsHeatmapActive]);

  useEffect(() => {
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
        setInternalSelectedHeatmapZoneId(match.id);
      } else if (zoneParam === 'ALL') {
        setInternalSelectedHeatmapZoneId('ALL');
      }
    }
    const opacityParam = searchParams.get('hm_opacity');
    if (opacityParam) {
      const val = parseFloat(opacityParam);
      if (!isNaN(val) && val >= 0.1 && val <= 1.0) {
        setInternalHeatmapOpacity(val);
      }
    }
    const hoverSeatParam = searchParams.get('hover_seat');
    if (hoverSeatParam) {
      const found = floorData.seats.find(
        (s) => s.id.toLowerCase() === hoverSeatParam.toLowerCase() || s.seatCode.toLowerCase() === hoverSeatParam.toLowerCase()
      );
      if (found) {
        setHoveredSeat(found);
        const screenPos = transformer.worldToScreen(found.coordX, found.coordY, transform);
        setTooltipPos({ x: screenPos.x + 25, y: screenPos.y - 25 });
        setCursorWorldCoord({ x: found.coordX, y: found.coordY });
      }
    }
    const hoverCoordsParam = searchParams.get('hover_coords');
    if (hoverCoordsParam) {
      const parts = hoverCoordsParam.split(',').map((v) => parseFloat(v.trim()));
      if (parts.length === 2 && !isNaN(parts[0]!) && !isNaN(parts[1]!)) {
        setCursorWorldCoord({ x: parts[0]!, y: parts[1]! });
        setHoveredSeat(null);
      }
    }
  }, [searchParams, floorData.seats, floorData.zones, transformer, transform]);

  const isHeatmapVisible = externalIsHeatmapActive !== undefined ? externalIsHeatmapActive : internalHeatmapVisible;
  const heatmapOrigin = externalHeatmapOrigin !== undefined ? externalHeatmapOrigin : internalHeatmapOrigin;
  const heatmapOpacity = externalHeatmapOpacity !== undefined ? externalHeatmapOpacity : internalHeatmapOpacity;
  const selectedHeatmapZoneId = externalSelectedZoneId !== undefined ? externalSelectedZoneId : internalSelectedHeatmapZoneId;

  // Precomputed memoized acoustic raster field (Consumes external Shared Field or computes fallback)
  const fallbackHeatmapResult = useMemo<GeneratedHeatmapResult | null>(() => {
    if (externalSharedField !== undefined) {
      return (externalSharedField as GeneratedHeatmapResult) || null;
    }
    if (!isHeatmapVisible) {
      return null;
    }

    return generateAcousticHeatmapRaster(
      INITIAL_ACOUSTIC_SOURCES,
      floorData.walls,
      floorData.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: floorData.dimensions.widthMeters,
        lengthMeters: floorData.dimensions.lengthMeters,
        resolutionMeters: 0.25,
        opacity: heatmapOpacity,
        selectedZoneId: selectedHeatmapZoneId,
        dataOrigin: heatmapOrigin,
      }
    );
  }, [
    externalSharedField,
    isHeatmapVisible,
    heatmapOrigin,
    heatmapOpacity,
    selectedHeatmapZoneId,
    floorData.dimensions.widthMeters,
    floorData.dimensions.lengthMeters,
    floorData.walls,
    floorData.zones,
  ]);

  const heatmapResult = externalSharedField !== undefined ? (externalSharedField as GeneratedHeatmapResult) : fallbackHeatmapResult;

  // Real-time hover inspection: calculate localized decibel level under cursor from canonical Shared Field
  const cursorAcousticInfo = useMemo(() => {
    if (!isHeatmapVisible || !cursorWorldCoord || !heatmapResult) return null;
    if (
      cursorWorldCoord.x < 0 || 
      cursorWorldCoord.x > floorData.dimensions.widthMeters || 
      cursorWorldCoord.y < 0 || 
      cursorWorldCoord.y > floorData.dimensions.lengthMeters
    ) {
      return null;
    }

    // Hardware Standby Guard: If hardware origin is selected and uncalibrated, no dB field exists
    if (heatmapOrigin === 'HARDWARE' && !heatmapResult.isHardwareConfigured) {
      return null;
    }

    const zone = findZoneForPoint(cursorWorldCoord, floorData.zones);
    const sample = getSampleFromSharedField(heatmapResult, cursorWorldCoord.x, cursorWorldCoord.y);
    if (sample && sample.isValid) {
      return {
        levelDb: sample.levelDb,
        zoneCode: sample.zoneCode,
        zoneName: zone ? zone.name : 'Open Circulation Area',
        dataOrigin: sample.dataOrigin,
      };
    }

    return null;
  }, [cursorWorldCoord, isHeatmapVisible, heatmapOrigin, heatmapResult, floorData.dimensions.widthMeters, floorData.dimensions.lengthMeters, floorData.zones]);

  // Synchronize dynamic seat states from store with architectural CAD geometry
  const currentSeats = useMemo<ArchitecturalSeat[]>(() => {
    return floorData.seats.map((cadSeat) => {
      const liveSeat = storeSeats.find((s) => s.id === cadSeat.id);
      if (!liveSeat) return cadSeat;
      return {
        ...cadSeat,
        status: liveSeat.status,
        connectivity: liveSeat.connectivity,
        isSimulated: liveSeat.isSimulated,
        dataOrigin: liveSeat.dataOrigin,
        lastStatusChange: liveSeat.lastStatusChange,
      };
    });
  }, [floorData.seats, storeSeats]);

  // Center viewport at verified standard 15 px/m reference scale
  const resetToStandardScale = useCallback(() => {
    if (!containerRef.current) return;
    const { clientWidth, clientHeight } = containerRef.current;
    if (clientWidth <= 0 || clientHeight <= 0) return;
    const centeredTransform = transformer.computeCenteredTransform(clientWidth, clientHeight, 15.0);
    setTransform(centeredTransform);
  }, [transformer]);

  // Fit floor plan completely within available viewport container
  const fitToScreen = useCallback(() => {
    if (!containerRef.current) return;
    const { clientWidth, clientHeight } = containerRef.current;
    if (clientWidth <= 0 || clientHeight <= 0) return;
    const fitTransform = transformer.computeFitTransform(clientWidth, clientHeight, 36);
    setTransform(fitTransform);
  }, [transformer]);

  // Initial centering on mount and window resize handling
  useEffect(() => {
    resetToStandardScale();
    const handleResize = () => {
      if (!containerRef.current) return;
      const { clientWidth, clientHeight } = containerRef.current;
      if (clientWidth <= 0 || clientHeight <= 0) return;
      setTransform((prev) => {
        const floorW = floorData.dimensions.widthMeters * prev.scale;
        const floorH = floorData.dimensions.lengthMeters * prev.scale;
        return {
          ...prev,
          panX: (clientWidth - floorW) / 2,
          panY: (clientHeight - floorH) / 2,
        };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [resetToStandardScale, floorData.dimensions.widthMeters, floorData.dimensions.lengthMeters]);

  // Zoom handlers centered on cursor or viewport center
  const handleZoom = useCallback((direction: 'in' | 'out', clientCenter?: { x: number; y: number }) => {
    setTransform((prev) => {
      const factor = direction === 'in' ? 1.25 : 0.8;
      const nextScale = Math.min(Math.max(Number((prev.scale * factor).toFixed(1)), 10.0), 80.0);
      if (nextScale === prev.scale) return prev;

      if (!clientCenter && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        clientCenter = { x: rect.width / 2, y: rect.height / 2 };
      }

      if (clientCenter) {
        const wx = (clientCenter.x - prev.panX) / prev.scale;
        const wy = floorData.dimensions.lengthMeters - (clientCenter.y - prev.panY) / prev.scale;
        const nextPanX = clientCenter.x - wx * nextScale;
        const nextPanY = clientCenter.y - (floorData.dimensions.lengthMeters - wy) * nextScale;
        return { scale: nextScale, panX: nextPanX, panY: nextPanY };
      }

      return { ...prev, scale: nextScale };
    });
  }, [floorData.dimensions.lengthMeters]);

  // Mouse wheel handler for zoom centered on cursor
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const cursor = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
    handleZoom(e.deltaY < 0 ? 'in' : 'out', cursor);
  };

  // Mouse pan drag handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return; // Only primary button
    setIsDragging(true);
    setHasDragged(false);
    setDragStart({
      x: e.clientX - transform.panX,
      y: e.clientY - transform.panY,
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Track world coordinates under cursor
    const worldPt = transformer.screenToWorld(sx, sy, transform);
    const isOutOfBounds = 
      worldPt.x < 0 || 
      worldPt.x > floorData.dimensions.widthMeters || 
      worldPt.y < 0 || 
      worldPt.y > floorData.dimensions.lengthMeters;

    setCursorWorldCoord(worldPt);

    if (isOutOfBounds && hoveredSeat) {
      setHoveredSeat(null);
    }

    if (isDragging) {
      const deltaX = Math.abs(e.clientX - dragStart.x - transform.panX);
      const deltaY = Math.abs(e.clientY - dragStart.y - transform.panY);
      if (deltaX > 3 || deltaY > 3) {
        setHasDragged(true);
      }
      setTransform((prev) => ({
        ...prev,
        panX: e.clientX - dragStart.x,
        panY: e.clientY - dragStart.y,
      }));
    }

    if (hoveredSeat) {
      setTooltipPos({ x: sx + 14, y: sy + 14 });
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleMouseLeave = () => {
    setIsDragging(false);
    setCursorWorldCoord(null);
    setHoveredSeat(null);
  };

  // Seat interaction handlers
  const handleSeatClick = (seat: ArchitecturalSeat, e: React.MouseEvent) => {
    e.stopPropagation();
    if (hasDragged) return;

    const targetId = activeSelectedSeatId === seat.id ? null : seat.id;
    if (onSeatSelect) {
      onSeatSelect(targetId ? seat : null);
    }
    selectSeat(targetId);
  };

  const handleCanvasClick = () => {
    if (hasDragged) return;
    if (onSeatSelect) onSeatSelect(null);
    selectSeat(null);
  };

  // ==============================================================================
  // CAD RENDER HELPERS
  // ==============================================================================

  // Convert wall segment to screen coordinates
  const renderWall = (wall: WallSegment) => {
    const p1 = transformer.worldToScreen(wall.startX, wall.startY, transform);
    const p2 = transformer.worldToScreen(wall.endX, wall.endY, transform);
    const strokeWidth = Math.max(1.5, wall.thickness * transform.scale);

    let strokeColor = '#252B28'; // Charcoal for exterior
    let strokeDash: string | undefined = undefined;

    if (wall.wallType === 'PARTITION') {
      strokeColor = '#64748B';
    } else if (wall.wallType === 'GLASS') {
      strokeColor = '#0EA5E9';
      strokeDash = '4 2';
    }

    return (
      <g key={wall.id} className="pointer-events-none">
        <line
          x1={p1.x}
          y1={p1.y}
          x2={p2.x}
          y2={p2.y}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="square"
          strokeDasharray={strokeDash}
        />
        {/* Center line for exterior walls */}
        {wall.wallType === 'EXTERIOR' && strokeWidth > 5 && (
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke="#FAFAF7"
            strokeWidth={0.75}
            strokeDasharray="6 4"
            opacity={0.6}
          />
        )}
      </g>
    );
  };

  // Render architectural door opening with swing arc
  const renderDoor = (door: DoorOpening) => {
    const hinge = transformer.worldToScreen(door.x, door.y, transform);
    const doorPx = door.width * transform.scale;
    const arcRadius = doorPx;
    const isDouble = door.isDoubleDoor;

    return (
      <g key={door.id} className="pointer-events-none opacity-85">
        <circle cx={hinge.x} cy={hinge.y} r={Math.max(2, 0.08 * transform.scale)} fill="#252B28" />

        {isDouble ? (
          <>
            <line
              x1={hinge.x - doorPx / 2}
              y1={hinge.y}
              x2={hinge.x - doorPx / 2}
              y2={hinge.y - doorPx / 2}
              stroke="#475569"
              strokeWidth={1.5}
            />
            <path
              d={`M ${hinge.x - doorPx / 2} ${hinge.y - doorPx / 2} A ${doorPx / 2} ${doorPx / 2} 0 0 1 ${hinge.x} ${hinge.y}`}
              fill="none"
              stroke="#94A3B8"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            <line
              x1={hinge.x + doorPx / 2}
              y1={hinge.y}
              x2={hinge.x + doorPx / 2}
              y2={hinge.y - doorPx / 2}
              stroke="#475569"
              strokeWidth={1.5}
            />
            <path
              d={`M ${hinge.x + doorPx / 2} ${hinge.y - doorPx / 2} A ${doorPx / 2} ${doorPx / 2} 0 0 0 ${hinge.x} ${hinge.y}`}
              fill="none"
              stroke="#94A3B8"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          </>
        ) : (
          <>
            <line
              x1={hinge.x}
              y1={hinge.y}
              x2={hinge.x + doorPx}
              y2={hinge.y}
              stroke="#475569"
              strokeWidth={1.5}
            />
            <path
              d={`M ${hinge.x + doorPx} ${hinge.y} A ${arcRadius} ${arcRadius} 0 0 0 ${hinge.x} ${hinge.y - arcRadius}`}
              fill="none"
              stroke="#94A3B8"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          </>
        )}
      </g>
    );
  };

  // Render spatial zone with dedicated header positioning (no overlap with furniture or seats)
  const renderZone = (zone: SpatialZone) => {
    if (zone.polygon.length < 3) return null;

    const screenPoints = zone.polygon.map((pt) => {
      const sp = transformer.worldToScreen(pt.x, pt.y, transform);
      return `${sp.x},${sp.y}`;
    }).join(' ');

    let fillColor = 'rgba(36, 91, 69, 0.03)';
    let strokeColor = '#245B45';
    let accentColor = '#245B45';

    if (zone.type === 'COLLABORATIVE') {
      fillColor = 'rgba(217, 164, 65, 0.04)';
      strokeColor = '#D9A441';
      accentColor = '#D9A441';
    } else if (zone.type === 'GENERAL') {
      fillColor = 'rgba(37, 43, 40, 0.02)';
      strokeColor = '#94A3B8';
      accentColor = '#475569';
    }

    // Use dedicated safe header position (or fallback to centroid if unspecified)
    const sumX = zone.polygon.reduce((acc, p) => acc + p.x, 0);
    const sumY = zone.polygon.reduce((acc, p) => acc + p.y, 0);
    const centroidWorld = { x: sumX / zone.polygon.length, y: sumY / zone.polygon.length };
    const headerWorld = zone.headerPosition || centroidWorld;
    const headerScreen = transformer.worldToScreen(headerWorld.x, headerWorld.y, transform);

    return (
      <g key={zone.id} className="pointer-events-none">
        {showZoneFills && (
          <polygon
            points={screenPoints}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.9}
          />
        )}
        
        {/* DEDICATED CAD ZONE HEADER TITLE BLOCK (Positioned cleanly away from furniture & seats) */}
        <g transform={`translate(${headerScreen.x}, ${headerScreen.y})`}>
          {/* Solid White Architectural Title Plaque */}
          <rect
            x={-105}
            y={-14}
            width={210}
            height={28}
            rx={3}
            fill="#FFFFFF"
            stroke="#DDE2DC"
            strokeWidth={1}
          />
          {/* Left Accent Bar */}
          <rect
            x={-105}
            y={-14}
            width={4}
            height={28}
            rx={1}
            fill={accentColor}
          />
          {/* Zone Code Tag */}
          <rect
            x={-95}
            y={-9}
            width={40}
            height={18}
            rx={2}
            fill={accentColor}
          />
          <text
            x={-75}
            y={3}
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize={9}
            fontWeight="700"
            fontFamily="Inter, monospace, sans-serif"
          >
            {zone.code}
          </text>
          {/* Zone Name Title */}
          <text
            x={-48}
            y={-1}
            textAnchor="start"
            fill="#252B28"
            fontSize={9.5}
            fontWeight="700"
            fontFamily="Inter, sans-serif"
            letterSpacing="0.02em"
          >
            {zone.name.toUpperCase()}
          </text>
          {/* Acoustic Limit Tag */}
          <text
            x={-48}
            y={8}
            textAnchor="start"
            fill="#64748B"
            fontSize={7.5}
            fontWeight="600"
            fontFamily="Inter, sans-serif"
          >
            ACOUSTIC LIMIT &lt; {zone.noiseThresholdDb} dB
          </text>
        </g>
      </g>
    );
  };

  // Render refined architectural furniture symbols
  const renderFurniture = (item: FurnitureItem) => {
    const sp = transformer.worldToScreen(item.x, item.y, transform);
    const wPx = item.width * transform.scale;
    const lPx = item.length * transform.scale;

    switch (item.type) {
      case 'BOOKSHELF': {
        const shelfBays = item.shelfCount || 8;
        const baySpacing = wPx / shelfBays;

        return (
          <g key={item.id} className="pointer-events-none">
            {/* Outer Bookshelf Casing */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#FFFFFF"
              stroke="#475569"
              strokeWidth={1.25}
              rx={1}
            />
            {/* End Panel Caps */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={Math.max(2, 0.10 * transform.scale)}
              height={lPx}
              fill="#475569"
            />
            <rect
              x={sp.x + wPx - Math.max(2, 0.10 * transform.scale)}
              y={sp.y - lPx}
              width={Math.max(2, 0.10 * transform.scale)}
              height={lPx}
              fill="#475569"
            />
            {/* Central Longitudinal Divider Spine */}
            <line
              x1={sp.x}
              y1={sp.y - lPx / 2}
              x2={sp.x + wPx}
              y2={sp.y - lPx / 2}
              stroke="#64748B"
              strokeWidth={1}
            />
            {/* Transverse Bay Shelving Dividers */}
            {Array.from({ length: shelfBays - 1 }).map((_, i) => (
              <line
                key={i}
                x1={sp.x + (i + 1) * baySpacing}
                y1={sp.y - lPx}
                x2={sp.x + (i + 1) * baySpacing}
                y2={sp.y}
                stroke="#CBD5E1"
                strokeWidth={0.75}
              />
            ))}
            {/* Stack Range Call Number Label with White Backing Pill */}
            {transform.scale >= 13 && (
              <g transform={`translate(${sp.x + wPx / 2}, ${sp.y - lPx / 2})`}>
                <rect
                  x={-75}
                  y={-7}
                  width={150}
                  height={14}
                  rx={2}
                  fill="#FFFFFF"
                  stroke="#CBD5E1"
                  strokeWidth={0.5}
                />
                <text
                  x={0}
                  y={3}
                  textAnchor="middle"
                  fill="#1E293B"
                  fontSize={Math.max(7.5, Math.min(9.5, 0.3 * transform.scale))}
                  fontFamily="Inter, sans-serif"
                  fontWeight="600"
                  className="select-none"
                >
                  {item.label} · {item.callNumbers}
                </text>
              </g>
            )}
          </g>
        );
      }

      case 'STUDY_TABLE': {
        return (
          <g key={item.id} className="pointer-events-none">
            {/* Outer Table Surface */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#FFFFFF"
              stroke="#64748B"
              strokeWidth={1.25}
              rx={2}
            />
            {/* Inset Chamfer Line */}
            <rect
              x={sp.x + 3}
              y={sp.y - lPx + 3}
              width={wPx - 6}
              height={lPx - 6}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth={0.75}
            />
            {/* Center Cable Channel Divider */}
            <line
              x1={sp.x + 4}
              y1={sp.y - lPx / 2}
              x2={sp.x + wPx - 4}
              y2={sp.y - lPx / 2}
              stroke="#94A3B8"
              strokeWidth={1.5}
              strokeDasharray="4 2"
            />
            {/* Transverse Desk Separator */}
            <line
              x1={sp.x + wPx / 2}
              y1={sp.y - lPx}
              x2={sp.x + wPx / 2}
              y2={sp.y}
              stroke="#CBD5E1"
              strokeWidth={0.75}
            />
            {/* Table ID Label with White Backing Pill */}
            {transform.scale >= 14 && (
              <g transform={`translate(${sp.x + wPx / 2}, ${sp.y - lPx / 2})`}>
                <rect
                  x={-28}
                  y={-6}
                  width={56}
                  height={12}
                  rx={2}
                  fill="#FFFFFF"
                  stroke="#CBD5E1"
                  strokeWidth={0.5}
                />
                <text
                  x={0}
                  y={3}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize={Math.max(7, Math.min(8.5, 0.28 * transform.scale))}
                  fontFamily="Inter, monospace, sans-serif"
                  fontWeight="600"
                >
                  {item.label}
                </text>
              </g>
            )}
          </g>
        );
      }

      case 'CARREL_DESK': {
        const center = { x: sp.x + wPx / 2, y: sp.y - lPx / 2 };
        return (
          <g 
            key={item.id} 
            className="pointer-events-none"
            transform={`translate(${center.x}, ${center.y}) rotate(${item.rotationDeg})`}
          >
            {/* Desk Surface */}
            <rect
              x={-wPx / 2}
              y={-lPx / 2}
              width={wPx}
              height={lPx}
              fill="#FAFAF7"
              stroke="#94A3B8"
              strokeWidth={1}
              rx={1}
            />
            {/* 3-Sided Privacy Barrier Baffle: Left, Back, Right (Front Opening Faces Chair) */}
            <path
              d={`M ${-wPx / 2} ${lPx / 2} L ${-wPx / 2} ${-lPx / 2} L ${wPx / 2} ${-lPx / 2} L ${wPx / 2} ${lPx / 2}`}
              fill="none"
              stroke="#245B45"
              strokeWidth={2}
              strokeLinecap="round"
            />
            {/* Corner Power Grommet */}
            <circle
              cx={wPx / 2 - 4}
              cy={-lPx / 2 + 4}
              r={Math.max(2, 0.08 * transform.scale)}
              fill="#E2E8F0"
              stroke="#245B45"
              strokeWidth={0.75}
            />
          </g>
        );
      }

      case 'MEETING_TABLE': {
        return (
          <g key={item.id} className="pointer-events-none">
            {/* Meeting Table Surface */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#F8FAFC"
              stroke="#475569"
              strokeWidth={1.5}
              rx={4}
            />
            {/* Center Multimedia Panel */}
            <rect
              x={sp.x + wPx / 2 - 14}
              y={sp.y - lPx / 2 - 5}
              width={28}
              height={10}
              rx={1}
              fill="#EDEFE9"
              stroke="#94A3B8"
              strokeWidth={0.75}
            />
            {/* Table Label */}
            {transform.scale >= 14 && (
              <text
                x={sp.x + wPx / 2}
                y={sp.y - lPx / 2 - 9}
                textAnchor="middle"
                fill="#475569"
                fontSize={Math.max(7.5, Math.min(9.5, 0.3 * transform.scale))}
                fontWeight="600"
                fontFamily="Inter, sans-serif"
              >
                {item.label}
              </text>
            )}
          </g>
        );
      }

      case 'PILLAR': {
        return (
          <g key={item.id} className="pointer-events-none">
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#334155"
              stroke="#1E293B"
              strokeWidth={1.2}
            />
            <line
              x1={sp.x}
              y1={sp.y - lPx}
              x2={sp.x + wPx}
              y2={sp.y}
              stroke="#64748B"
              strokeWidth={0.75}
            />
            <line
              x1={sp.x + wPx}
              y1={sp.y - lPx}
              x2={sp.x}
              y2={sp.y}
              stroke="#64748B"
              strokeWidth={0.75}
            />
            {transform.scale >= 15 && (
              <text
                x={sp.x + wPx / 2}
                y={sp.y - lPx / 2 + 3}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize={7.5}
                fontWeight="700"
                fontFamily="Inter, monospace, sans-serif"
              >
                {item.label}
              </text>
            )}
          </g>
        );
      }

      case 'SERVICE_COUNTER': {
        return (
          <g key={item.id} className="pointer-events-none">
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#F1F3F0"
              stroke="#475569"
              strokeWidth={1.5}
              rx={2}
            />
            {/* Front Transaction Ledge Overhang */}
            <line
              x1={sp.x}
              y1={sp.y - 0.35 * transform.scale}
              x2={sp.x + wPx}
              y2={sp.y - 0.35 * transform.scale}
              stroke="#64748B"
              strokeWidth={1}
              strokeDasharray="4 2"
            />
            <text
              x={sp.x + wPx / 2}
              y={sp.y - lPx / 2 + 4}
              textAnchor="middle"
              fill="#252B28"
              fontSize={Math.max(8, Math.min(10.5, 0.35 * transform.scale))}
              fontWeight="700"
              fontFamily="Inter, sans-serif"
            >
              {item.label || 'CIRCULATION DESK'}
            </text>
          </g>
        );
      }

      default:
        return null;
    }
  };

  // Render standardized architectural seat symbols (0.55m × 0.55m) with upright labels
  const renderSeat = (seat: ArchitecturalSeat) => {
    const center = transformer.worldToScreen(seat.coordX, seat.coordY, transform);
    const isSelected = activeSelectedSeatId === seat.id;
    const isHovered = hoveredSeat?.id === seat.id;
    const isHardware = seat.isMonitoredByHardware;

    // Standardized chair size in pixels (0.55m × 0.55m)
    const widthPx = Math.max(12, seat.widthMeters * transform.scale);
    const heightPx = Math.max(12, seat.heightMeters * transform.scale);
    const halfW = widthPx / 2;
    const halfH = heightPx / 2;

    // Strict color palette mapping
    let fillColor = '#39966A'; // Available Green
    let strokeColor = '#245B45';
    let textColor = '#FFFFFF';

    if (seat.status === 'OCCUPIED') {
      fillColor = '#D95757'; // Occupied Red
      strokeColor = '#991B1B';
      textColor = '#FFFFFF';
    } else if (seat.status === 'UNKNOWN') {
      fillColor = '#929B96'; // Unknown / Disconnected Neutral Grey
      strokeColor = '#64748B';
      textColor = '#1E293B';
    }

    // Short identifier string e.g. "S01", "S02"
    const seatShortCode = `S${seat.seatCode.slice(-2)}`;

    return (
      <g
        key={seat.id}
        transform={`translate(${center.x}, ${center.y})`}
        onClick={(e) => handleSeatClick(seat, e)}
        onMouseEnter={() => setHoveredSeat(seat)}
        onMouseLeave={() => setHoveredSeat(null)}
        className="cursor-pointer transition-transform duration-75 group"
      >
        {/* Rotated Chair Geometry */}
        <g transform={`rotate(${seat.rotationDeg})`}>
          {/* 1. DISTINCT SELECTED-SEAT CAD RETICLE & OUTLINE */}
          {isSelected && (
            <g>
              {/* Restrained Forest Green Outer Selection Ring */}
              <rect
                x={-halfW - 5}
                y={-halfH - 5}
                width={widthPx + 10}
                height={heightPx + 10}
                fill="none"
                stroke="#245B45"
                strokeWidth={2}
                rx={3}
                strokeDasharray="4 2"
              />
              {/* Precision CAD Corner Crosshair Ticks */}
              <path
                d={`
                  M ${-halfW - 8} ${-halfH - 4} L ${-halfW - 8} ${-halfH - 8} L ${-halfW - 4} ${-halfH - 8}
                  M ${halfW + 8} ${-halfH - 4} L ${halfW + 8} ${-halfH - 8} L ${halfW + 4} ${-halfH - 8}
                  M ${-halfW - 8} ${halfH + 4} L ${-halfW - 8} ${halfH + 8} L ${-halfW - 4} ${halfH + 8}
                  M ${halfW + 8} ${halfH + 4} L ${halfW + 8} ${halfH + 8} L ${halfW + 4} ${halfH + 8}
                `}
                fill="none"
                stroke="#245B45"
                strokeWidth={1.5}
              />
            </g>
          )}

          {/* 2. HOVER HALO */}
          {isHovered && !isSelected && (
            <rect
              x={-halfW - 3}
              y={-halfH - 3}
              width={widthPx + 6}
              height={heightPx + 6}
              fill="none"
              stroke="#245B45"
              strokeWidth={1.5}
              strokeOpacity={0.6}
              rx={2}
            />
          )}

          {/* 3. STANDARDIZED 2D CAD ARCHITECTURAL CHAIR SYMBOL */}
          {/* Chair Cushion */}
          <rect
            x={-halfW}
            y={-halfH}
            width={widthPx}
            height={heightPx}
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth={1.25}
            rx={2}
          />

          {/* Drafting Hatch Lines for UNKNOWN State */}
          {seat.status === 'UNKNOWN' && (
            <g opacity={0.35}>
              <line x1={-halfW + 2} y1={-halfH + 2} x2={halfW - 2} y2={halfH - 2} stroke="#1E293B" strokeWidth={1} />
              <line x1={-halfW + 2} y1={halfH - 2} x2={halfW - 2} y2={-halfH + 2} stroke="#1E293B" strokeWidth={1} />
            </g>
          )}

          {/* Contoured Chair Backrest (Top edge represents rear facing) */}
          <path
            d={`M ${-halfW + 2} ${-halfH + 2} Q 0 ${-halfH - 1.5} ${halfW - 2} ${-halfH + 2}`}
            fill="none"
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
          />

          {/* Left & Right Armrest Drafting Lines */}
          <line
            x1={-halfW + 1.5}
            y1={-halfH + 3}
            x2={-halfW + 1.5}
            y2={halfH - 2}
            stroke={strokeColor}
            strokeWidth={1}
          />
          <line
            x1={halfW - 1.5}
            y1={-halfH + 3}
            x2={halfW - 1.5}
            y2={halfH - 2}
            stroke={strokeColor}
            strokeWidth={1}
          />

          {/* Physical Hardware Prototype Indicator Badge */}
          {isHardware && (
            <g transform={`translate(${halfW - 1}, ${-halfH + 1})`}>
              <circle cx={0} cy={0} r={Math.max(3.5, 0.14 * transform.scale)} fill="#173D30" stroke="#FAFAF7" strokeWidth={1} />
              <text
                x={0}
                y={2}
                textAnchor="middle"
                fill="#FAFAF7"
                fontSize={Math.max(5, 0.18 * transform.scale)}
                fontWeight="800"
                className="select-none pointer-events-none"
              >
                HW
              </text>
            </g>
          )}
        </g>

        {/* 4. SEAT CODE TEXT: NOT ROTATED! Always oriented upright for readability */}
        <text
          x={0}
          y={3}
          textAnchor="middle"
          fill={textColor}
          fontSize={Math.max(7.5, Math.min(9.5, 0.42 * transform.scale))}
          fontWeight="700"
          fontFamily="Inter, monospace, sans-serif"
          className="select-none pointer-events-none"
        >
          {seatShortCode}
        </text>
      </g>
    );
  };

  // Render optical IR break-beam transit gate
  const renderGate = () => {
    const gate = floorData.gates[0];
    if (!gate) return null;

    const center = transformer.worldToScreen(gate.x, gate.y, transform);
    const gateWidthPx = gate.width * transform.scale;
    const postRadius = Math.max(3, 0.12 * transform.scale);

    return (
      <g key={gate.id} className="pointer-events-none">
        {/* Left IR Stanchion */}
        <circle
          cx={center.x - gateWidthPx / 2}
          cy={center.y}
          r={postRadius}
          fill="#173D30"
          stroke="#FAFAF7"
          strokeWidth={1}
        />
        {/* Right IR Stanchion */}
        <circle
          cx={center.x + gateWidthPx / 2}
          cy={center.y}
          r={postRadius}
          fill="#173D30"
          stroke="#FAFAF7"
          strokeWidth={1}
        />
        {/* Optical Break Beam */}
        <line
          x1={center.x - gateWidthPx / 2}
          y1={center.y}
          x2={center.x + gateWidthPx / 2}
          y2={center.y}
          stroke="#D9A441"
          strokeWidth={1.5}
          strokeDasharray="3 2"
          opacity={0.8}
        />
        {/* Directional Transit Arrow */}
        <path
          d={`M ${center.x} ${center.y + 10} L ${center.x} ${center.y - 10} M ${center.x - 4} ${center.y - 6} L ${center.x} ${center.y - 10} L ${center.x + 4} ${center.y - 6}`}
          stroke="#245B45"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        {/* Gate Label */}
        {transform.scale >= 14 && (
          <text
            x={center.x}
            y={center.y + 20}
            textAnchor="middle"
            fill="#252B28"
            fontSize={8}
            fontWeight="600"
            fontFamily="Inter, sans-serif"
          >
            {gate.code} [IR BREAK-BEAM]
          </text>
        )}
      </g>
    );
  };

  // Render metric grid lines and perimeter dimensional rulers
  const renderMetricGrid = () => {
    if (!showGrid) return null;

    const widthM = floorData.dimensions.widthMeters;
    const heightM = floorData.dimensions.lengthMeters;
    const originScreen = transformer.worldToScreen(0, 0, transform);

    const lines: React.ReactNode[] = [];

    // Vertical grid lines (every 1.0m minor, 5.0m major)
    for (let x = 0; x <= widthM; x += 1.0) {
      const isMajor = x % 5.0 === 0 || x === widthM;
      const pBottom = transformer.worldToScreen(x, 0, transform);
      const pTop = transformer.worldToScreen(x, heightM, transform);

      lines.push(
        <line
          key={`grid-v-${x}`}
          x1={pBottom.x}
          y1={pBottom.y}
          x2={pTop.x}
          y2={pTop.y}
          stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
          strokeWidth={isMajor ? 0.9 : 0.45}
          strokeDasharray={isMajor ? undefined : '2 2'}
        />
      );

      // Major coordinate labels along South edge
      if (showDimensions && isMajor && transform.scale >= 12) {
        lines.push(
          <text
            key={`label-v-${x}`}
            x={pBottom.x}
            y={pBottom.y + 14}
            textAnchor="middle"
            fill="#64748B"
            fontSize={8}
            fontFamily="Inter, monospace, sans-serif"
          >
            {x}m
          </text>
        );
      }
    }

    // Horizontal grid lines (every 1.0m minor, 5.0m major)
    for (let y = 0; y <= heightM; y += 1.0) {
      const isMajor = y % 5.0 === 0 || y === heightM;
      const pLeft = transformer.worldToScreen(0, y, transform);
      const pRight = transformer.worldToScreen(widthM, y, transform);

      lines.push(
        <line
          key={`grid-h-${y}`}
          x1={pLeft.x}
          y1={pLeft.y}
          x2={pRight.x}
          y2={pRight.y}
          stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
          strokeWidth={isMajor ? 0.9 : 0.45}
          strokeDasharray={isMajor ? undefined : '2 2'}
        />
      );

      // Major coordinate labels along West edge
      if (showDimensions && isMajor && transform.scale >= 12) {
        lines.push(
          <text
            key={`label-h-${y}`}
            x={pLeft.x - 8}
            y={pLeft.y + 3}
            textAnchor="end"
            fill="#64748B"
            fontSize={8}
            fontFamily="Inter, monospace, sans-serif"
          >
            {y}m
          </text>
        );
      }
    }

    // Origin (0,0) Marker
    const originMarker = (
      <g key="origin-marker" transform={`translate(${originScreen.x}, ${originScreen.y})`}>
        <circle cx={0} cy={0} r={4} fill="#245B45" />
        <circle cx={0} cy={0} r={7} fill="none" stroke="#245B45" strokeWidth={1} strokeDasharray="2 2" />
        {/* X Arrow */}
        <line x1={0} y1={0} x2={26} y2={0} stroke="#D95757" strokeWidth={1.5} />
        <polygon points="26,0 20,-3 20,3" fill="#D95757" />
        <text x={30} y={4} fill="#D95757" fontSize={8} fontWeight="700">X</text>
        {/* Y Arrow */}
        <line x1={0} y1={0} x2={0} y2={-26} stroke="#39966A" strokeWidth={1.5} />
        <polygon points="0,-26 -3,-20 3,-20" fill="#39966A" />
        <text x={-4} y={-30} fill="#39966A" fontSize={8} fontWeight="700">Y</text>
        {/* Origin Label */}
        <text x={8} y={-8} fill="#245B45" fontSize={7.5} fontWeight="600" fontFamily="Inter, sans-serif">
          (0,0) ORIGIN
        </text>
      </g>
    );

    lines.push(originMarker);
    return <g className="pointer-events-none">{lines}</g>;
  };

  // Dynamic CAD Scale Bar calculation
  const scaleBarMeters = transform.scale >= 35 ? 2 : transform.scale >= 18 ? 5 : 10;
  const scaleBarPixels = scaleBarMeters * transform.scale;

  return (
    <div
      ref={containerRef}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      onWheel={handleWheel}
      onClick={handleCanvasClick}
      className={cn(
        "relative w-full h-full overflow-hidden select-none bg-[#FAFAF7]",
        isDragging ? "cursor-grabbing" : "cursor-crosshair",
        className
      )}
    >
      {/* ============================================================================== */}
      {/* 1. TOP-LEFT HUD: CAD METRIC STATUS & LAYER TOGGLES */}
      {/* ============================================================================== */}
      <div className="absolute top-3 left-3 z-10 flex flex-col gap-2 pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs p-2 flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-surface-charcoal">
            <Layers className="w-3.5 h-3.5 text-forest" />
            <span>Configured Floor Plan</span>
          </div>
          <span className="text-surface-border">|</span>
          <span className="font-mono text-surface-charcoal/70 text-[11px]">
            {floorData.dimensions.widthMeters.toFixed(1)}m × {floorData.dimensions.lengthMeters.toFixed(1)}m (864 m²)
          </span>
          <span className="text-surface-border">|</span>
          <span className="font-mono text-forest font-semibold text-[11px]">
            {transform.scale.toFixed(1)} px/m
          </span>
        </div>

        {/* CAD Layer Visibility Toggles */}
        <div className="bg-white/90 backdrop-blur-xs border border-surface-border rounded shadow-xs px-2 py-1 flex items-center gap-2 text-[11px]">
          <label className="flex items-center gap-1 cursor-pointer text-surface-charcoal/80 hover:text-surface-charcoal">
            <input
              type="checkbox"
              checked={showGrid}
              onChange={(e) => setShowGrid(e.target.checked)}
              className="rounded border-surface-border text-forest focus:ring-forest w-3 h-3"
            />
            Grid
          </label>
          <span className="text-surface-border">·</span>
          <label className="flex items-center gap-1 cursor-pointer text-surface-charcoal/80 hover:text-surface-charcoal">
            <input
              type="checkbox"
              checked={showDimensions}
              onChange={(e) => setShowDimensions(e.target.checked)}
              className="rounded border-surface-border text-forest focus:ring-forest w-3 h-3"
            />
            Ruler
          </label>
          <span className="text-surface-border">·</span>
          <label className="flex items-center gap-1 cursor-pointer text-surface-charcoal/80 hover:text-surface-charcoal">
            <input
              type="checkbox"
              checked={showZoneFills}
              onChange={(e) => setShowZoneFills(e.target.checked)}
              className="rounded border-surface-border text-forest focus:ring-forest w-3 h-3"
            />
            Zones
          </label>
        </div>

        {/* 1b. Phase 4.1 Acoustic Heatmap Controls */}
        <AcousticHeatmapControls
          isVisible={isHeatmapVisible}
          onToggleVisible={(visible) => {
            if (onToggleHeatmap) onToggleHeatmap(visible);
            else setInternalHeatmapVisible(visible);
          }}
          dataOrigin={heatmapOrigin}
          onChangeDataOrigin={(origin) => {
            if (onChangeHeatmapOrigin) onChangeHeatmapOrigin(origin);
            else setInternalHeatmapOrigin(origin);
          }}
          opacity={heatmapOpacity}
          onChangeOpacity={(op) => {
            if (onChangeHeatmapOpacity) onChangeHeatmapOpacity(op);
            else setInternalHeatmapOpacity(op);
          }}
          selectedZoneId={selectedHeatmapZoneId}
          onChangeSelectedZoneId={(zid) => {
            if (onSelectHeatmapZone) onSelectHeatmapZone(zid);
            else setInternalSelectedHeatmapZoneId(zid);
          }}
          zones={floorData.zones}
          onReset={() => {
            if (onResetHeatmap) {
              onResetHeatmap();
            } else {
              setInternalHeatmapOrigin('ESTIMATED');
              setInternalHeatmapOpacity(0.50);
              setInternalSelectedHeatmapZoneId('ALL');
            }
          }}
        />
      </div>

      {/* ============================================================================== */}
      {/* 2. TOP-RIGHT HUD: NORTH COMPASS & VIEWPORT ACTIONS */}
      {/* ============================================================================== */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2 pointer-events-auto">
        {/* Architectural True North Arrow */}
        <div 
          className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs p-1.5 flex items-center gap-1.5 text-xs font-semibold text-surface-charcoal"
          title="Architectural Grid Orientation: True North"
        >
          <Compass className="w-4 h-4 text-forest" />
          <span className="font-mono text-[11px]">N</span>
        </div>

        {/* Viewport Action Buttons */}
        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs p-0.5 flex items-center gap-0.5">
          <button
            onClick={() => handleZoom('in')}
            title="Zoom In (+)"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => handleZoom('out')}
            title="Zoom Out (-)"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <div className="w-[1px] h-4 bg-surface-border my-auto" />
          <button
            onClick={fitToScreen}
            title="Fit to Screen"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            onClick={resetToStandardScale}
            title="Reset to 15 px/m Standard Reference Scale"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ============================================================================== */}
      {/* 3. BOTTOM-LEFT HUD: REAL-TIME CURSOR WORLD COORDINATES & ACOUSTIC READOUT */}
      {/* ============================================================================== */}
      <div className="absolute bottom-3 left-3 z-10 pointer-events-auto flex flex-col gap-2">
        {/* Floating Compact Acoustic Heatmap Legend (Phase 4.1) */}
        {isHeatmapVisible && heatmapResult && (
          <AcousticHeatmapLegend
            minDb={heatmapResult.minObservedDb}
            maxDb={heatmapResult.maxObservedDb}
            dataOrigin={heatmapOrigin}
            opacity={heatmapOpacity}
            isHardwareConfigured={heatmapResult.isHardwareConfigured}
          />
        )}

        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs px-2.5 py-1.5 flex items-center gap-2 text-xs font-mono">
          <MapPin className="w-3.5 h-3.5 text-forest" />
          <span className="text-surface-charcoal font-medium">
            {cursorWorldCoord ? (
              (cursorWorldCoord.x < 0 || 
               cursorWorldCoord.x > floorData.dimensions.widthMeters || 
               cursorWorldCoord.y < 0 || 
               cursorWorldCoord.y > floorData.dimensions.lengthMeters) ? (
                <span className="text-amber-700/80 font-sans font-medium">
                  ({cursorWorldCoord.x.toFixed(1)}m, {cursorWorldCoord.y.toFixed(1)}m) — Outside Floor Boundary
                </span>
              ) : (
                <>
                  X: <span className="text-forest font-semibold">{cursorWorldCoord.x.toFixed(2)}m</span>, 
                  Y: <span className="text-forest font-semibold ml-1.5">{cursorWorldCoord.y.toFixed(2)}m</span>
                </>
              )
            ) : (
              <span className="text-surface-charcoal/50">Hover inside floor plan</span>
            )}
          </span>

          {/* Spatial Sound Pressure Level Readout under Cursor */}
          {cursorAcousticInfo && (
            <>
              <span className="text-surface-border">|</span>
              <Volume2 className="w-3.5 h-3.5 text-forest" />
              <span className="font-bold text-forest">
                {cursorAcousticInfo.levelDb.toFixed(1)} dB
              </span>
              <span className="text-[10px] text-surface-charcoal/60 font-sans">
                ({cursorAcousticInfo.zoneCode} · {cursorAcousticInfo.dataOrigin})
              </span>
            </>
          )}
        </div>
      </div>

      {/* ============================================================================== */}
      {/* 4. BOTTOM-RIGHT HUD: METRIC SCALE BAR */}
      {/* ============================================================================== */}
      <div className="absolute bottom-3 right-3 z-10 pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs px-3 py-1.5 flex flex-col items-end gap-1">
          <span className="text-[10px] font-mono text-surface-charcoal/70">
            {scaleBarMeters} METERS
          </span>
          <div className="flex items-center">
            <div className="w-[1.5px] h-2 bg-[#252B28]" />
            <div 
              style={{ width: `${scaleBarPixels}px` }} 
              className="h-[2px] bg-[#252B28]" 
            />
            <div className="w-[1.5px] h-2 bg-[#252B28]" />
          </div>
        </div>
      </div>

      {/* ============================================================================== */}
      {/* 5. INTERACTIVE HOVER TOOLTIP */}
      {/* ============================================================================== */}
      {hoveredSeat && (
        <div
          style={{
            position: 'absolute',
            left: `${tooltipPos.x}px`,
            top: `${tooltipPos.y}px`,
            pointerEvents: 'none',
          }}
          className="z-30 bg-surface-charcoal text-[#FAFAF7] rounded shadow-md px-3 py-2 text-xs border border-surface-charcoal/80 min-w-[210px]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1 mb-1.5">
            <span className="font-mono font-bold text-white tracking-wide">
              {hoveredSeat.seatCode}
            </span>
            {hoveredSeat.isMonitoredByHardware ? (
              <span className="text-[9px] bg-forest text-white px-1.5 py-0.5 rounded font-semibold flex items-center gap-1">
                <Cpu className="w-2.5 h-2.5" /> HW
              </span>
            ) : (
              <span className="text-[9px] bg-white/20 text-white/90 px-1.5 py-0.5 rounded font-medium flex items-center gap-1">
                <Sparkles className="w-2.5 h-2.5 text-[#D9A441]" /> DEMO
              </span>
            )}
          </div>

          <div className="space-y-1 text-[11px] text-white/80">
            <div className="flex justify-between">
              <span className="text-white/50">Zone:</span>
              <span className="font-medium text-white/90">{hoveredSeat.zoneName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/50">Status:</span>
              <span className={cn(
                "font-semibold",
                hoveredSeat.status === 'AVAILABLE' && "text-[#39966A]",
                hoveredSeat.status === 'OCCUPIED' && "text-[#D95757]",
                hoveredSeat.status === 'UNKNOWN' && "text-[#CBD5E1]"
              )}>
                {hoveredSeat.status}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/50">Connectivity:</span>
              <span className="text-white/90">{hoveredSeat.connectivity}</span>
            </div>
            <div className="flex justify-between font-mono text-[10px] pt-0.5 border-t border-white/10 text-white/60">
              <span>Coords:</span>
              <span>X: {hoveredSeat.coordX.toFixed(2)}m, Y: {hoveredSeat.coordY.toFixed(2)}m</span>
            </div>
            {isHeatmapVisible && (
              <div className="flex justify-between font-mono text-[10px] pt-0.5 border-t border-white/10 text-white/80">
                <span className="text-white/50">Noise Level:</span>
                {heatmapOrigin === 'HARDWARE' && (!heatmapResult || !heatmapResult.isHardwareConfigured) ? (
                  <span className="text-amber-400 font-medium">
                    Standby (Uncalibrated HW)
                  </span>
                ) : (
                  <span className="font-bold text-amber-300">
                    {estimateTotalSoundLevelAtPoint(
                      { x: hoveredSeat.coordX, y: hoveredSeat.coordY },
                      INITIAL_ACOUSTIC_SOURCES.filter((s) => {
                        // Uncalibrated hardware must NEVER emit dB SPL
                        if (s.dataOrigin === 'HARDWARE' && (!s.isVerifiedSpl || s.calibrationStatus === 'UNCALIBRATED' || s.sourceStatus !== 'ACTIVE')) {
                          return false;
                        }
                        if (heatmapOrigin === 'HARDWARE') return s.dataOrigin === 'HARDWARE';
                        if (heatmapOrigin === 'DEMO') return s.dataOrigin === 'DEMO';
                        return true;
                      }),
                      floorData.walls,
                      DEFAULT_WALL_ATTENUATION_CONFIG,
                      32.0
                    ).toFixed(1)} dB · {heatmapOrigin === 'DEMO' ? 'DEMO (SYNTH)' : 'ESTIMATED'}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================================== */}
      {/* 6. PRIMARY SVG CAD CANVAS */}
      {/* ============================================================================== */}
      <svg
        ref={svgRef}
        className="w-full h-full block"
        style={{ touchAction: 'none' }}
      >
        {/* 1. Metric Background Grid & Perimeter Coordinates */}
        {renderMetricGrid()}

        {/* 2. Architectural Floor Baseplate */}
        {(() => {
          const pOrigin = transformer.worldToScreen(0, floorData.dimensions.lengthMeters, transform);
          const wPx = floorData.dimensions.widthMeters * transform.scale;
          const hPx = floorData.dimensions.lengthMeters * transform.scale;

          return (
            <rect
              x={pOrigin.x}
              y={pOrigin.y}
              width={wPx}
              height={hPx}
              fill="#FFFFFF"
              stroke="#252B28"
              strokeWidth={2}
              className="pointer-events-none"
            />
          );
        })()}

        {/* 2.5. Phase 4.1 Acoustic Heatmap Layer (Smooth raster under zones & furniture) */}
        {isHeatmapVisible && heatmapResult && (
          <AcousticHeatmapLayer2D
            floorData={floorData}
            transformer={transformer}
            transform={transform}
            heatmapResult={heatmapResult}
            sources={INITIAL_ACOUSTIC_SOURCES}
            opacity={heatmapOpacity}
            showSources={true}
          />
        )}

        {/* 3. Spatial Zones with Dedicated Header Placements */}
        {floorData.zones.map(renderZone)}

        {/* 4. Furniture Elements (Bookshelves, Study Tables, Carrel Desks, Pillars, Counters) */}
        {floorData.furniture.map(renderFurniture)}

        {/* 5. Optical Transit Entrance Gate FL01-GATE-01 */}
        {renderGate()}

        {/* 6. Doors & Architectural Portals */}
        {floorData.doors.map(renderDoor)}

        {/* 7. Walls & Partitions */}
        {floorData.walls.map(renderWall)}

        {/* 8. Standardized Interactive Seats */}
        {currentSeats.map(renderSeat)}
      </svg>
    </div>
  );
};
