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

  // Status-driven materials & colors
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
      {/* 1. SELECTION CAD RETICLE / GROUND BRACKETS */}
      {/* ==================================================================== */}
      {isSelected && (
        <group position={[0, 0.005, 0]}>
          {/* Subtle Ground Footprint Halo */}
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.66, 0.66]} />
            <meshBasicMaterial 
              color="#245B45" 
              transparent 
              opacity={0.18} 
            />
          </mesh>
          {/* Inner Circular Target Ring */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
            <ringGeometry args={[0.30, 0.315, 32]} />
            <meshBasicMaterial color="#245B45" />
          </mesh>
          {/* 4 CAD Corner Brackets (0.64m footprint) */}
          {([
            [-0.32, -0.32, 0],
            [0.32, -0.32, Math.PI / 2],
            [0.32, 0.32, Math.PI],
            [-0.32, 0.32, -Math.PI / 2],
          ] as const).map(([bx, bz, bRot], idx) => (
            <group key={`corner-${idx}`} position={[bx, 0.002, bz]} rotation={[0, bRot, 0]}>
              <mesh position={[0.04, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.08, 0.015]} />
                <meshBasicMaterial color="#245B45" />
              </mesh>
              <mesh position={[0, 0, 0.04]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.015, 0.08]} />
                <meshBasicMaterial color="#245B45" />
              </mesh>
            </group>
          ))}
          {/* Slender CAD Vertical Axis Pin */}
          <mesh position={[0, 0.42, 0]}>
            <cylinderGeometry args={[0.002, 0.002, 0.84, 8]} />
            <meshBasicMaterial color="#245B45" />
          </mesh>
        </group>
      )}

      {/* ==================================================================== */}
      {/* 2. CHAIR BASE — 5-STAR SPIDER SWIVEL BASE & CASTOR HUBS */}
      {/* ==================================================================== */}
      {/* Central Base Hub */}
      <mesh position={[0, 0.07, 0]} castShadow>
        <cylinderGeometry args={[0.06, 0.07, 0.04, 16]} />
        <meshStandardMaterial color="#2D3748" roughness={0.4} metalness={0.6} />
      </mesh>

      {/* 5 Radial Spider Legs */}
      {[0, 72, 144, 216, 288].map((angleDeg, idx) => {
        const rad = angleDeg * (Math.PI / 180);
        return (
          <group key={`star-leg-${idx}`} rotation={[0, rad, 0]}>
            {/* Tapered Spider Leg Arm */}
            <mesh position={[0, 0.055, 0.12]} rotation={[-0.12, 0, 0]} castShadow>
              <boxGeometry args={[0.024, 0.018, 0.22]} />
              <meshStandardMaterial color="#2D3748" roughness={0.4} metalness={0.6} />
            </mesh>
            {/* Castor Wheel Housing */}
            <mesh position={[0, 0.025, 0.23]} castShadow>
              <cylinderGeometry args={[0.022, 0.022, 0.02, 12]} />
              <meshStandardMaterial color="#1A202C" roughness={0.6} />
            </mesh>
          </group>
        );
      })}

      {/* Pneumatic Lift Cylinder with Telescoping Shroud */}
      <mesh position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.025, 0.028, 0.28, 16]} />
        <meshStandardMaterial color="#1A202C" roughness={0.35} metalness={0.7} />
      </mesh>

      {/* Underseat Tilting Mechanism Box */}
      <mesh position={[0, 0.38, 0.02]} castShadow>
        <boxGeometry args={[0.18, 0.04, 0.20]} />
        <meshStandardMaterial color="#2D3748" roughness={0.4} metalness={0.6} />
      </mesh>

      {/* ==================================================================== */}
      {/* 3. ERGONOMIC WATERFALL SEAT CUSHION (Height ~ 0.45m) */}
      {/* ==================================================================== */}
      <group position={[0, 0.435, 0]}>
        {/* Main Seat Cushion */}
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.46, 0.05, 0.44]} />
          <meshStandardMaterial 
            color={cushionColor} 
            roughness={0.68} 
            metalness={0.05}
            emissive={activeHover ? cushionColor : '#000000'}
            emissiveIntensity={activeHover ? 0.25 : 0.0}
          />
        </mesh>
        {/* Front Waterfall Bevel Edge */}
        <mesh position={[0, -0.015, -0.21]} rotation={[Math.PI / 4, 0, 0]} castShadow>
          <boxGeometry args={[0.45, 0.025, 0.025]} />
          <meshStandardMaterial color={cushionColor} roughness={0.68} />
        </mesh>
      </group>

      {/* ==================================================================== */}
      {/* 4. ERGONOMIC CONTOURED BACKREST (Height up to 0.84m) */}
      {/* ==================================================================== */}
      {/* In local coordinates: backrest sits at local +Z (user faces North / -Z) */}
      <group position={[0, 0.66, 0.19]}>
        {/* Backrest Cushion Pad */}
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.42, 0.34, 0.038]} />
          <meshStandardMaterial 
            color={cushionColor} 
            roughness={0.68} 
            metalness={0.05}
            emissive={activeHover ? cushionColor : '#000000'}
            emissiveIntensity={activeHover ? 0.25 : 0.0}
          />
        </mesh>

        {/* Ergonomic Curved Steel Spine Support */}
        <mesh position={[0, -0.14, -0.018]} castShadow>
          <boxGeometry args={[0.045, 0.26, 0.02]} />
          <meshStandardMaterial color="#2D3748" roughness={0.45} metalness={0.65} />
        </mesh>
      </group>

      {/* ==================================================================== */}
      {/* 5. RESTRAINED PHYSICAL HARDWARE PROTOTYPE SENSOR NODE (S001 & S002) */}
      {/* ==================================================================== */}
      {seat.isMonitoredByHardware && (
        <group position={[0, 0.42, 0.17]}>
          {/* Discrete Industrial IoT Sensor Node Casing */}
          <mesh castShadow>
            <boxGeometry args={[0.065, 0.03, 0.035]} />
            <meshStandardMaterial 
              color="#173D30" 
              roughness={0.4} 
              metalness={0.3} 
            />
          </mesh>
          {/* Subtle Brass Mounting Bezel */}
          <mesh position={[0, 0, 0.018]}>
            <boxGeometry args={[0.05, 0.018, 0.004]} />
            <meshStandardMaterial color="#C59B27" roughness={0.35} metalness={0.7} />
          </mesh>
          {/* Sensor Telemetry Status LED (Amber = Hardware Standby / Disconnected) */}
          <mesh position={[0.02, 0, 0.021]}>
            <cylinderGeometry args={[0.003, 0.003, 0.002, 12]} />
            <meshBasicMaterial color="#D9A441" />
          </mesh>
        </group>
      )}

      {/* ==================================================================== */}
      {/* 6. PROFESSIONAL ARCHITECTURAL HOVER TOOLTIP */}
      {/* ==================================================================== */}
      {activeHover && (
        <Html
          position={[0, 1.10, 0]}
          center
          distanceFactor={18}
          zIndexRange={[100, 0]}
          style={{ pointerEvents: 'none' }}
        >
          <div className="bg-[#1E293B]/98 text-white backdrop-blur-xs px-2.5 py-1.5 rounded border border-white/20 text-left font-sans min-w-[165px] shadow-lg animate-in fade-in zoom-in-95 duration-100">
            {/* Header: Seat Code and Status Indicator */}
            <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-1 mb-1">
              <span className="font-mono text-[11px] font-bold text-white tracking-wide">
                {seat.seatCode}
              </span>
              <span className={`w-2 h-2 rounded-full ${statusBadgeColor}`} />
            </div>

            {/* Property Rows */}
            <div className="text-[10px] space-y-0.5 text-white/85">
              <div className="flex justify-between">
                <span className="text-white/60">Occupancy:</span>
                <span className="font-semibold text-white">{statusLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/60">Zone:</span>
                <span className="text-white/90 truncate max-w-[100px]">{seat.zoneName}</span>
              </div>

              {/* Data Provenance & Hardware Status */}
              <div className="pt-0.5 border-t border-white/10 mt-0.5 text-[9px] font-mono">
                {seat.isMonitoredByHardware ? (
                  <div>
                    <div className="flex justify-between text-amber-300 font-semibold">
                      <span>HARDWARE:</span>
                      <span>{seat.hardwarePin || 'GPIO 14'}</span>
                    </div>
                    <div className="flex justify-between text-white/60">
                      <span>LINK:</span>
                      <span className="text-red-300">DISCONNECTED</span>
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-between text-white/70">
                    <span>ORIGIN:</span>
                    <span>DEMO SIMULATION</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </Html>
      )}
    </group>
  );
};
