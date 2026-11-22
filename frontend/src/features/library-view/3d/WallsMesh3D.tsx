import React from 'react';
import { WallSegment } from '../../../types/spatial';
import { world2DToScene3D } from '../../../utils/coordinateTransform3D';

interface WallsMesh3DProps {
  walls: WallSegment[];
  isCutaway?: boolean;
}

export const WallsMesh3D: React.FC<WallsMesh3DProps> = ({ 
  walls, 
  isCutaway = true 
}) => {
  return (
    <group name="walls-layer">
      {walls.map((wall) => {
        const dx = wall.endX - wall.startX;
        const dy = wall.endY - wall.startY;
        const length = Math.sqrt(dx * dx + dy * dy);
        
        // Midpoint in 2D
        const midX = (wall.startX + wall.endX) / 2;
        const midY = (wall.startY + wall.endY) / 2;

        // In 2D: X runs East, Y runs North
        // In 3D: X runs East, Z runs South (Z = 12 - Y), dz = -dy
        const angle3D = Math.atan2(-dy, dx);

        // Determine height based on wall type and cutaway view
        let height = 2.8;
        const isSouthOrEastExterior = wall.wallType === 'EXTERIOR' && (
          wall.id.includes('s1') || wall.id.includes('s2') || wall.id.includes('w-ext-e') ||
          (midY < 1.0) || (midX > 35.0)
        );

        if (wall.wallType === 'EXTERIOR') {
          if (isCutaway && isSouthOrEastExterior) {
            height = 0.85; // Architectural cutaway sill height for front walls
          } else {
            height = 3.0;  // Full exterior envelope back walls
          }
        } else if (wall.wallType === 'GLASS') {
          height = isCutaway ? 2.0 : 2.6;
        } else {
          // Partition / Interior
          height = isCutaway ? 1.8 : 2.6;
        }

        const [sX, sY, sZ] = world2DToScene3D(midX, midY, height / 2);

        // ====================================================================
        // A. ACOUSTIC GLAZED GLASS WALLS (Collaborative Group Rooms)
        // ====================================================================
        if (wall.wallType === 'GLASS') {
          // Calculate vertical mullion divisions (every ~2.0m)
          const mullionCount = Math.max(1, Math.floor(length / 2.0));
          const mullionSpacing = length / mullionCount;

          return (
            <group 
              key={wall.id} 
              position={[sX, sY, sZ]} 
              rotation={[0, angle3D, 0]}
            >
              {/* Architectural Acoustic Tempered Glass Panel */}
              <mesh castShadow receiveShadow>
                <boxGeometry args={[length, height - 0.10, 0.025]} />
                <meshStandardMaterial 
                  color="#A4C6B8" 
                  transparent 
                  opacity={0.24} 
                  roughness={0.06} 
                  metalness={0.12} 
                />
              </mesh>

              {/* Bottom Aluminum Base Shoe Channel */}
              <mesh position={[0, -height / 2 + 0.03, 0]}>
                <boxGeometry args={[length, 0.06, wall.thickness]} />
                <meshStandardMaterial color="#2D3748" roughness={0.35} metalness={0.65} />
              </mesh>

              {/* Top Aluminum Header Track */}
              <mesh position={[0, height / 2 - 0.025, 0]}>
                <boxGeometry args={[length, 0.05, wall.thickness]} />
                <meshStandardMaterial color="#2D3748" roughness={0.35} metalness={0.65} />
              </mesh>

              {/* Vertical Architectural Aluminum Mullions */}
              {Array.from({ length: mullionCount - 1 }).map((_, idx) => {
                const mX = -length / 2 + (idx + 1) * mullionSpacing;
                return (
                  <mesh key={`mullion-${idx}`} position={[mX, 0, 0]}>
                    <boxGeometry args={[0.035, height - 0.08, wall.thickness * 0.7]} />
                    <meshStandardMaterial color="#2D3748" roughness={0.35} metalness={0.65} />
                  </mesh>
                );
              })}
            </group>
          );
        }

        // ====================================================================
        // B. SOLID ARCHITECTURAL WALLS (Exterior Envelope & Acoustic Partitions)
        // ====================================================================
        const wallCoreColor = wall.wallType === 'EXTERIOR' ? '#EAECE7' : '#EFF1EC';
        const copingCapColor = '#CCD4CC';

        return (
          <group 
            key={wall.id} 
            position={[sX, sY, sZ]} 
            rotation={[0, angle3D, 0]}
          >
            {/* Main Solid Wall Core */}
            <mesh castShadow receiveShadow>
              <boxGeometry args={[length, height, wall.thickness]} />
              <meshStandardMaterial 
                color={wallCoreColor} 
                roughness={0.90} 
                metalness={0.02} 
              />
            </mesh>

            {/* Architectural Coping / Top Trim Cap */}
            <mesh position={[0, height / 2 + 0.015, 0]}>
              <boxGeometry args={[length + 0.02, 0.03, wall.thickness + 0.03]} />
              <meshStandardMaterial 
                color={copingCapColor} 
                roughness={0.92} 
                metalness={0.02} 
              />
            </mesh>

            {/* Architectural Base Skirting Board / Baseboard */}
            <mesh position={[0, -height / 2 + 0.04, 0]}>
              <boxGeometry args={[length, 0.08, wall.thickness + 0.015]} />
              <meshStandardMaterial 
                color="#94A3B8" 
                roughness={0.7} 
                metalness={0.25} 
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};
