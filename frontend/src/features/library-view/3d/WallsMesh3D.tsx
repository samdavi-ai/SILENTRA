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
        // In 3D: X runs East, Z runs South (Z = 12 - Y)
        // Delta 3D: dz = -dy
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
            height = 3.0;  // Full back walls
          }
        } else if (wall.wallType === 'GLASS') {
          height = isCutaway ? 2.0 : 2.6;
        } else {
          // Partition / Interior
          height = isCutaway ? 1.8 : 2.6;
        }

        const [sX, sY, sZ] = world2DToScene3D(midX, midY, height / 2);

        if (wall.wallType === 'GLASS') {
          // Acoustic Glass Wall with Top and Bottom Metal Framing
          return (
            <group 
              key={wall.id} 
              position={[sX, sY, sZ]} 
              rotation={[0, angle3D, 0]}
            >
              {/* Glass Glazed Panel */}
              <mesh castShadow receiveShadow>
                <boxGeometry args={[length, height - 0.12, 0.04]} />
                <meshStandardMaterial 
                  color="#A7C7B7" 
                  transparent 
                  opacity={0.32} 
                  roughness={0.08} 
                  metalness={0.1} 
                />
              </mesh>

              {/* Bottom Frame Rail */}
              <mesh position={[0, -height / 2 + 0.04, 0]}>
                <boxGeometry args={[length, 0.08, wall.thickness]} />
                <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
              </mesh>

              {/* Top Frame Rail */}
              <mesh position={[0, height / 2 - 0.03, 0]}>
                <boxGeometry args={[length, 0.06, wall.thickness]} />
                <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
              </mesh>
            </group>
          );
        }

        // Solid Architectural Wall (Exterior or Partition)
        const wallColor = wall.wallType === 'EXTERIOR' ? '#EAECE9' : '#F4F5F2';
        const capColor = '#D5DDD4';

        return (
          <group 
            key={wall.id} 
            position={[sX, sY, sZ]} 
            rotation={[0, angle3D, 0]}
          >
            {/* Main Wall Core */}
            <mesh castShadow receiveShadow>
              <boxGeometry args={[length, height, wall.thickness]} />
              <meshStandardMaterial 
                color={wallColor} 
                roughness={0.88} 
                metalness={0.05} 
              />
            </mesh>

            {/* Architectural Coping / Top Trim Cap */}
            <mesh position={[0, height / 2 + 0.02, 0]}>
              <boxGeometry args={[length + 0.02, 0.04, wall.thickness + 0.04]} />
              <meshStandardMaterial 
                color={capColor} 
                roughness={0.9} 
              />
            </mesh>

            {/* Architectural Base Skirting Board */}
            <mesh position={[0, -height / 2 + 0.05, 0]}>
              <boxGeometry args={[length, 0.10, wall.thickness + 0.02]} />
              <meshStandardMaterial 
                color="#CBD5E1" 
                roughness={0.8} 
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};
