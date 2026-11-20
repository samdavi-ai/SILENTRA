import React, { useState } from 'react';
import { Html } from '@react-three/drei';
import { ArchitecturalSeat } from '../../../types/spatial';
import { world2DToScene3D, rotation2DToScene3D } from '../../../utils/coordinateTransform3D';

interface SeatMesh3DProps {
  seat: ArchitecturalSeat;
  isSelected: boolean;
  isHovered: boolean;
  onSelect: (seat: ArchitecturalSeat) => void;
  onHover: (seatId: string | null) => void;
}

export const SeatMesh3D: React.FC<SeatMesh3DProps> = ({
  seat,
  isSelected,
  isHovered,
  onSelect,
  onHover,
}) => {
  const [localHover, setLocalHover] = useState(false);
  const activeHover = isHovered || localHover;

  // Transform coordinates
  const [sX, sY, sZ] = world2DToScene3D(seat.coordX, seat.coordY, 0);
  const rotY = rotation2DToScene3D(seat.rotationDeg);

  // Status-driven materials
  let cushionColor = '#929B96'; // Unknown
  let statusLabel = 'UNKNOWN';
  let statusBadgeColor = 'bg-[#929B96]';

  if (seat.status === 'AVAILABLE') {
    cushionColor = '#39966A';
    statusLabel = 'AVAILABLE';
    statusBadgeColor = 'bg-[#39966A]';
  } else if (seat.status === 'OCCUPIED') {
    cushionColor = '#D95757';
    statusLabel = 'OCCUPIED';
    statusBadgeColor = 'bg-[#D95757]';
  }

  return (
    <group 
      position={[sX, sY, sZ]} 
      rotation={[0, rotY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(seat);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setLocalHover(true);
        onHover(seat.id);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setLocalHover(false);
        onHover(null);
        document.body.style.cursor = 'auto';
      }}
    >
      {/* ==================================================================== */}
      {/* 1. SELECTION CAD RETICLE / BOUNDING INDICATOR */}
      {/* ==================================================================== */}
      {isSelected && (
        <group position={[0, 0.005, 0]}>
          {/* Ground Footprint Selection Halo */}
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.72, 0.72]} />
            <meshBasicMaterial 
              color="#245B45" 
              transparent 
              opacity={0.25} 
            />
          </mesh>
          {/* Circular Selection Target Ring */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
            <ringGeometry args={[0.34, 0.36, 32]} />
            <meshBasicMaterial color="#245B45" />
          </mesh>
          {/* Restrained CAD Vertical Marker Rod */}
          <mesh position={[0, 0.45, 0]}>
            <cylinderGeometry args={[0.003, 0.003, 0.9, 8]} />
            <meshBasicMaterial color="#245B45" />
          </mesh>
        </group>
      )}

      {/* ==================================================================== */}
      {/* 2. CHAIR BASE & HYDRAULIC CYLINDER */}
      {/* ==================================================================== */}
      {/* 5-Star Swivel Base Footprint Ring */}
      <mesh position={[0, 0.05, 0]} castShadow>
        <cylinderGeometry args={[0.26, 0.28, 0.04, 12]} />
        <meshStandardMaterial 
          color="#334155" 
          roughness={0.4} 
          metalness={0.7} 
        />
      </mesh>

      {/* Gas Lift Pneumatic Column */}
      <mesh position={[0, 0.24, 0]} castShadow>
        <cylinderGeometry args={[0.03, 0.03, 0.36, 12]} />
        <meshStandardMaterial 
          color="#1E293B" 
          roughness={0.3} 
          metalness={0.8} 
        />
      </mesh>

      {/* ==================================================================== */}
      {/* 3. ERGONOMIC SEAT CUSHION (Height ~ 0.45m) */}
      {/* ==================================================================== */}
      <mesh 
        position={[0, 0.44, 0]} 
        castShadow 
        receiveShadow
      >
        <boxGeometry args={[0.48, 0.06, 0.46]} />
        <meshStandardMaterial 
          color={cushionColor} 
          roughness={0.5} 
          metalness={0.08}
          emissive={activeHover ? cushionColor : '#000000'}
          emissiveIntensity={activeHover ? 0.35 : 0.0}
        />
      </mesh>

      {/* ==================================================================== */}
      {/* 4. ERGONOMIC BACKREST (Height up to 0.85m) */}
      {/* ==================================================================== */}
      {/* In local coordinates: backrest is at local +Z (facing North means user looks -Z) */}
      <mesh 
        position={[0, 0.68, 0.20]} 
        castShadow 
        receiveShadow
      >
        <boxGeometry args={[0.44, 0.36, 0.045]} />
        <meshStandardMaterial 
          color={cushionColor} 
          roughness={0.5} 
          metalness={0.08}
          emissive={activeHover ? cushionColor : '#000000'}
          emissiveIntensity={activeHover ? 0.35 : 0.0}
        />
      </mesh>

      {/* Backrest Steel Spine Support */}
      <mesh position={[0, 0.52, 0.18]} castShadow>
        <boxGeometry args={[0.06, 0.28, 0.03]} />
        <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.7} />
      </mesh>

      {/* ==================================================================== */}
      {/* 5. HARDWARE PROTOTYPE BEACON PIN (For S001 and S002) */}
      {/* ==================================================================== */}
      {seat.isMonitoredByHardware && (
        <group position={[0, 0.88, 0.20]}>
          {/* Gold Hardware Badge Collar */}
          <mesh castShadow>
            <cylinderGeometry args={[0.03, 0.03, 0.04, 16]} />
            <meshStandardMaterial 
              color="#D9A441" 
              roughness={0.3} 
              metalness={0.9} 
            />
          </mesh>
          {/* Telemetry Sensor Antenna Post */}
          <mesh position={[0, 0.04, 0]}>
            <cylinderGeometry args={[0.005, 0.005, 0.06, 8]} />
            <meshStandardMaterial color="#173D30" roughness={0.4} />
          </mesh>
        </group>
      )}

      {/* ==================================================================== */}
      {/* 6. HOVER TOOLTIP (Drei HTML Overlay) */}
      {/* ==================================================================== */}
      {activeHover && (
        <Html
          position={[0, 1.15, 0]}
          center
          distanceFactor={18}
          zIndexRange={[100, 0]}
          style={{ pointerEvents: 'none' }}
        >
          <div className="bg-[#1E293B]/95 text-white backdrop-blur-xs px-2.5 py-1.5 rounded-md shadow-xl border border-white/20 text-left font-sans min-w-[150px] animate-in fade-in zoom-in-95 duration-100">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1 mb-1">
              <span className="font-mono text-[11px] font-bold text-white tracking-wide">
                {seat.seatCode}
              </span>
              <span className={`w-2 h-2 rounded-full ${statusBadgeColor}`} />
            </div>

            <div className="text-[10px] space-y-0.5 text-white/80">
              <div className="flex justify-between">
                <span className="text-white/60">Status:</span>
                <span className="font-semibold text-white">{statusLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/60">Zone:</span>
                <span className="text-white/90 truncate max-w-[90px]">{seat.zoneName}</span>
              </div>
              <div className="flex justify-between pt-0.5 border-t border-white/10">
                <span className="text-white/60">Origin:</span>
                <span className={seat.isMonitoredByHardware ? "text-amber-300 font-semibold font-mono" : "text-white/70 font-mono"}>
                  {seat.isMonitoredByHardware ? "HW · ESP32" : "DEMO"}
                </span>
              </div>
            </div>
          </div>
        </Html>
      )}
    </group>
  );
};
