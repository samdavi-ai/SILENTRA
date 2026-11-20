import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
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
  Layers
} from 'lucide-react';
import { cn } from '../../lib/utils';

interface ArchitecturalCanvas2DProps {
  floorData: FloorPlanData;
  className?: string;
  onSeatSelect?: (seat: ArchitecturalSeat | null) => void;
  selectedSeatId?: string | null;
}

export const ArchitecturalCanvas2D: React.FC<ArchitecturalCanvas2DProps> = ({
  floorData,
  className,
  onSeatSelect,
  selectedSeatId: externalSelectedSeatId,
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

  // Viewport transformation state
  const [transform, setTransform] = useState<ViewportTransform>({
    scale: 26,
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

  // Centralized coordinate transformer instance
  const transformer = useMemo(() => {
    return new CoordinateTransformer(
      floorData.dimensions.widthMeters,
      floorData.dimensions.lengthMeters
    );
  }, [floorData.dimensions.widthMeters, floorData.dimensions.lengthMeters]);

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

  // Initial fit to screen when mounted or resized
  const fitToScreen = useCallback(() => {
    if (!containerRef.current) return;
    const { clientWidth, clientHeight } = containerRef.current;
    if (clientWidth <= 0 || clientHeight <= 0) return;
    const fitTransform = transformer.computeFitTransform(clientWidth, clientHeight, 48);
    setTransform(fitTransform);
  }, [transformer]);

  useEffect(() => {
    fitToScreen();
    const handleResize = () => fitToScreen();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [fitToScreen]);

  // Zoom handlers
  const handleZoom = useCallback((direction: 'in' | 'out', clientCenter?: { x: number; y: number }) => {
    setTransform((prev) => {
      const factor = direction === 'in' ? 1.25 : 0.8;
      const nextScale = Math.min(Math.max(prev.scale * factor, 12), 85);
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

  const handleResetView = useCallback(() => {
    fitToScreen();
  }, [fitToScreen]);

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
    setCursorWorldCoord(worldPt);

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
    if (hasDragged) return; // Prevent selection if user was panning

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
        {/* Subtle center line for architectural drafting */}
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
    
    // Draw 90-degree swing arc
    const arcRadius = doorPx;
    const isDouble = door.isDoubleDoor;

    return (
      <g key={door.id} className="pointer-events-none opacity-85">
        {/* Door Frame Marker */}
        <circle cx={hinge.x} cy={hinge.y} r={Math.max(2, 0.08 * transform.scale)} fill="#252B28" />

        {isDouble ? (
          <>
            {/* Left Leaf & Arc */}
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
            {/* Right Leaf & Arc */}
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
            {/* Single Leaf */}
            <line
              x1={hinge.x}
              y1={hinge.y}
              x2={hinge.x + doorPx}
              y2={hinge.y}
              stroke="#475569"
              strokeWidth={1.5}
            />
            {/* Swing Arc */}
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

  // Render spatial zone polygon and boundary
  const renderZone = (zone: SpatialZone) => {
    if (zone.polygon.length < 3) return null;

    const screenPoints = zone.polygon.map((pt) => {
      const sp = transformer.worldToScreen(pt.x, pt.y, transform);
      return `${sp.x},${sp.y}`;
    }).join(' ');

    let fillColor = 'rgba(36, 91, 69, 0.03)';
    let strokeColor = '#245B45';

    if (zone.type === 'COLLABORATIVE') {
      fillColor = 'rgba(217, 164, 65, 0.04)';
      strokeColor = '#D9A441';
    } else if (zone.type === 'GENERAL') {
      fillColor = 'rgba(37, 43, 40, 0.02)';
      strokeColor = '#94A3B8';
    }

    // Calculate zone centroid for label placement
    const sumX = zone.polygon.reduce((acc, p) => acc + p.x, 0);
    const sumY = zone.polygon.reduce((acc, p) => acc + p.y, 0);
    const centroidWorld = { x: sumX / zone.polygon.length, y: sumY / zone.polygon.length };
    const centroidScreen = transformer.worldToScreen(centroidWorld.x, centroidWorld.y, transform);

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
        
        {/* Architectural Zone Stamp */}
        <g transform={`translate(${centroidScreen.x}, ${centroidScreen.y})`} opacity={0.65}>
          <text
            x={0}
            y={-12}
            textAnchor="middle"
            fill="#252B28"
            fontSize={Math.max(9, 0.45 * transform.scale)}
            fontWeight="600"
            letterSpacing="0.08em"
            fontFamily="Inter, sans-serif"
          >
            {zone.name.toUpperCase()}
          </text>
          <text
            x={0}
            y={4}
            textAnchor="middle"
            fill="#64748B"
            fontSize={Math.max(7.5, 0.35 * transform.scale)}
            fontWeight="500"
            fontFamily="Inter, sans-serif"
          >
            ZONE: {zone.code} · THRESHOLD &lt; {zone.noiseThresholdDb} dB
          </text>
        </g>
      </g>
    );
  };

  // Render furniture: bookshelves, study tables, carrels, pillars, service counters
  const renderFurniture = (item: FurnitureItem) => {
    // anchor in world coordinates: x, y (meters)
    const sp = transformer.worldToScreen(item.x, item.y, transform);
    const wPx = item.width * transform.scale;
    const lPx = item.length * transform.scale;

    switch (item.type) {
      case 'BOOKSHELF': {
        // Shelf lines inside
        const shelfCount = item.shelfCount || 4;
        const shelfSpacing = lPx / (shelfCount + 1);

        return (
          <g key={item.id} className="pointer-events-none">
            {/* Outer Shelf Casing */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#F8FAFC"
              stroke="#64748B"
              strokeWidth={1.25}
              rx={1}
            />
            {/* Shelf Division Lines */}
            {Array.from({ length: shelfCount }).map((_, i) => (
              <line
                key={i}
                x1={sp.x}
                y1={sp.y - lPx + (i + 1) * shelfSpacing}
                x2={sp.x + wPx}
                y2={sp.y - lPx + (i + 1) * shelfSpacing}
                stroke="#CBD5E1"
                strokeWidth={0.75}
              />
            ))}
            {/* Stack Label / Call Number */}
            {transform.scale >= 18 && item.callNumbers && (
              <text
                x={sp.x + wPx / 2}
                y={sp.y - lPx / 2 + 3}
                textAnchor="middle"
                fill="#475569"
                fontSize={Math.max(7, 0.28 * transform.scale)}
                fontFamily="Inter, sans-serif"
                fontWeight="500"
                className="select-none"
              >
                {item.callNumbers}
              </text>
            )}
          </g>
        );
      }

      case 'STUDY_TABLE':
      case 'MEETING_TABLE': {
        return (
          <g key={item.id} className="pointer-events-none">
            {/* Table Surface */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#FFFFFF"
              stroke="#94A3B8"
              strokeWidth={1.2}
              rx={2}
            />
            {/* Center Cable Channel / Power Grommet line */}
            <line
              x1={sp.x + 4}
              y1={sp.y - lPx / 2}
              x2={sp.x + wPx - 4}
              y2={sp.y - lPx / 2}
              stroke="#E2E8F0"
              strokeWidth={1}
              strokeDasharray="3 2"
            />
            {/* Table ID Label */}
            {transform.scale >= 22 && item.label && (
              <text
                x={sp.x + wPx / 2}
                y={sp.y - lPx / 2 + 3}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize={Math.max(6.5, 0.25 * transform.scale)}
                fontFamily="Inter, sans-serif"
              >
                {item.label}
              </text>
            )}
          </g>
        );
      }

      case 'CARREL_DESK': {
        return (
          <g key={item.id} className="pointer-events-none">
            {/* Carrel Privacy Partition Frame */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#FAFAF7"
              stroke="#64748B"
              strokeWidth={1.25}
              rx={1}
            />
            {/* Acoustic Partition Divider line */}
            <line
              x1={sp.x}
              y1={sp.y - lPx}
              x2={sp.x + wPx}
              y2={sp.y - lPx}
              stroke="#245B45"
              strokeWidth={1.75}
            />
          </g>
        );
      }

      case 'PILLAR': {
        return (
          <g key={item.id} className="pointer-events-none">
            {/* Reinforced Concrete Structural Pillar */}
            <rect
              x={sp.x}
              y={sp.y - lPx}
              width={wPx}
              height={lPx}
              fill="#334155"
              stroke="#1E293B"
              strokeWidth={1.2}
            />
            {/* Diagonal Cross Hatching */}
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
              fill="#EDEFE9"
              stroke="#475569"
              strokeWidth={1.5}
              rx={3}
            />
            <text
              x={sp.x + wPx / 2}
              y={sp.y - lPx / 2 + 4}
              textAnchor="middle"
              fill="#252B28"
              fontSize={Math.max(8, 0.35 * transform.scale)}
              fontWeight="600"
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

  // Render individual seat with architectural chair geometry, status, and selection highlight
  const renderSeat = (seat: ArchitecturalSeat) => {
    const center = transformer.worldToScreen(seat.coordX, seat.coordY, transform);
    const isSelected = activeSelectedSeatId === seat.id;
    const isHovered = hoveredSeat?.id === seat.id;
    const isHardware = seat.isMonitoredByHardware;

    // Chair size in pixels
    const widthPx = Math.max(14, seat.widthMeters * transform.scale);
    const heightPx = Math.max(14, seat.heightMeters * transform.scale);
    const halfW = widthPx / 2;
    const halfH = heightPx / 2;

    // Color definitions based strictly on approved palette
    let fillColor = '#39966A'; // Available
    let strokeColor = '#245B45';
    let textColor = '#FFFFFF';

    if (seat.status === 'OCCUPIED') {
      fillColor = '#D95757'; // Occupied
      strokeColor = '#B91C1C';
    } else if (seat.status === 'UNKNOWN') {
      fillColor = '#929B96'; // Unknown / Disconnected
      strokeColor = '#64748B';
    }

    return (
      <g
        key={seat.id}
        transform={`translate(${center.x}, ${center.y}) rotate(${seat.rotationDeg})`}
        onClick={(e) => handleSeatClick(seat, e)}
        onMouseEnter={() => setHoveredSeat(seat)}
        onMouseLeave={() => setHoveredSeat(null)}
        className="cursor-pointer transition-transform duration-75 group"
      >
        {/* 1. SEAT SELECTION RETICLE / HIGHLIGHT */}
        {isSelected && (
          <g className="animate-pulse">
            {/* Forest green outer selection boundary */}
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
            {/* CAD Corner crosshair ticks */}
            <path
              d={`
                M ${-halfW - 8} ${-halfH - 5} L ${-halfW - 8} ${-halfH - 8} L ${-halfW - 5} ${-halfH - 8}
                M ${halfW + 8} ${-halfH - 5} L ${halfW + 8} ${-halfH - 8} L ${halfW + 5} ${-halfH - 8}
                M ${-halfW - 8} ${halfH + 5} L ${-halfW - 8} ${halfH + 8} L ${-halfW - 5} ${halfH + 8}
                M ${halfW + 8} ${halfH + 5} L ${halfW + 8} ${halfH + 8} L ${halfW + 5} ${halfH + 8}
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

        {/* 3. ARCHITECTURAL CHAIR / CARREL SEAT BODY */}
        {/* Seat Cushion */}
        <rect
          x={-halfW}
          y={-halfH}
          width={widthPx}
          height={heightPx}
          fill={fillColor}
          stroke={strokeColor}
          strokeWidth={1.25}
          rx={2}
          className="shadow-xs"
        />

        {/* Architectural Chair Backrest (Top edge represents chair back) */}
        <path
          d={`M ${-halfW + 2} ${-halfH + 2} Q 0 ${-halfH - 1} ${halfW - 2} ${-halfH + 2}`}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinecap="round"
        />

        {/* 4. SEAT CODE OR NUMBER DISPLAY (When scale allows) */}
        {transform.scale >= 20 && (
          <text
            x={0}
            y={transform.scale >= 30 ? -1 : 3}
            textAnchor="middle"
            fill={textColor}
            fontSize={Math.max(7, Math.min(10, 0.38 * transform.scale))}
            fontWeight="600"
            fontFamily="Inter, monospace, sans-serif"
            className="select-none pointer-events-none"
          >
            {seat.seatCode.slice(-3)}
          </text>
        )}

        {/* 5. PHYSICAL HARDWARE BINDING BADGE */}
        {isHardware && (
          <g transform={`translate(${halfW - 2}, ${-halfH + 2})`}>
            <circle cx={0} cy={0} r={Math.max(3, 0.12 * transform.scale)} fill="#173D30" stroke="#FAFAF7" strokeWidth={1} />
            {transform.scale >= 26 && (
              <text
                x={0}
                y={2.5}
                textAnchor="middle"
                fill="#FAFAF7"
                fontSize={5}
                fontWeight="700"
                className="select-none pointer-events-none"
              >
                H
              </text>
            )}
          </g>
        )}
      </g>
    );
  };

  // Render IR break-beam transit entrance gate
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
        {/* Optical Beam Line */}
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
        {transform.scale >= 20 && (
          <text
            x={center.x}
            y={center.y + 22}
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

  // Render metric grid and rulers
  const renderMetricGrid = () => {
    if (!showGrid) return null;

    const widthM = floorData.dimensions.widthMeters;
    const heightM = floorData.dimensions.lengthMeters;

    // Corner screen coords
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
      if (showDimensions && isMajor && transform.scale >= 15) {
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
      if (showDimensions && isMajor && transform.scale >= 15) {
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

    // Render Metric Coordinate Origin (0,0) indicator
    const originMarker = (
      <g key="origin-marker" transform={`translate(${originScreen.x}, ${originScreen.y})`}>
        {/* Origin Circle */}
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

  // Dynamic CAD Scale Bar calculation (e.g. 5 meters)
  const scaleBarMeters = transform.scale >= 40 ? 2 : transform.scale >= 20 ? 5 : 10;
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
      {/* 1. TOP-LEFT HUD: CAD METRIC STATUS & CONTROLS */}
      {/* ============================================================================== */}
      <div className="absolute top-3 left-3 z-10 flex flex-col gap-2 pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs p-2 flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-surface-charcoal">
            <Layers className="w-3.5 h-3.5 text-forest" />
            <span>Floor 1 Ground Truth</span>
          </div>
          <span className="text-surface-border">|</span>
          <span className="font-mono text-surface-charcoal/70 text-[11px]">
            {floorData.dimensions.widthMeters.toFixed(1)}m × {floorData.dimensions.lengthMeters.toFixed(1)}m (864 m²)
          </span>
          <span className="text-surface-border">|</span>
          <span className="font-mono text-forest font-semibold text-[11px]">
            {Math.round(transform.scale)} px/m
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
      </div>

      {/* ============================================================================== */}
      {/* 2. TOP-RIGHT HUD: NORTH COMPASS & VIEWPORT ACTIONS */}
      {/* ============================================================================== */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2 pointer-events-auto">
        {/* Architectural North Arrow */}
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
            onClick={handleResetView}
            title="Reset View"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ============================================================================== */}
      {/* 3. BOTTOM-LEFT HUD: REAL-TIME CURSOR WORLD COORDINATES */}
      {/* ============================================================================== */}
      <div className="absolute bottom-3 left-3 z-10 pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-xs border border-surface-border rounded shadow-xs px-2.5 py-1.5 flex items-center gap-2 text-xs font-mono">
          <MapPin className="w-3.5 h-3.5 text-forest" />
          <span className="text-surface-charcoal font-medium">
            {cursorWorldCoord ? (
              <>
                X: <span className="text-forest font-semibold">{cursorWorldCoord.x.toFixed(2)}m</span>, 
                Y: <span className="text-forest font-semibold ml-1.5">{cursorWorldCoord.y.toFixed(2)}m</span>
              </>
            ) : (
              <span className="text-surface-charcoal/50">Hover inside floor plan</span>
            )}
          </span>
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
            {/* Left tick */}
            <div className="w-[1.5px] h-2 bg-[#252B28]" />
            {/* Scale bar line */}
            <div 
              style={{ width: `${scaleBarPixels}px` }} 
              className="h-[2px] bg-[#252B28]" 
            />
            {/* Right tick */}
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
        <defs>
          {/* Architectural Concrete Cross-Hatch Pattern */}
          <pattern id="concreteHatch" width="8" height="8" patternUnits="userSpaceOnUse">
            <path d="M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4" stroke="#CBD5E1" strokeWidth="0.8" />
          </pattern>
        </defs>

        {/* 1. Metric Background Grid & Coordinates */}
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

        {/* 3. Spatial Zones */}
        {floorData.zones.map(renderZone)}

        {/* 4. Furniture Elements (Bookshelves, Tables, Carrels, Pillars, Counters) */}
        {floorData.furniture.map(renderFurniture)}

        {/* 5. Entrance Gate FL01-GATE-01 */}
        {renderGate()}

        {/* 6. Doors & Architectural Portals */}
        {floorData.doors.map(renderDoor)}

        {/* 7. Walls & Partitions (Drawn on top of furniture for crisp CAD joints) */}
        {floorData.walls.map(renderWall)}

        {/* 8. Interactive Seats */}
        {currentSeats.map(renderSeat)}
      </svg>
    </div>
  );
};
