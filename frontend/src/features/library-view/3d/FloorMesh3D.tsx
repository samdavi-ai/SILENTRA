import React from 'react';
import * as THREE from 'three';
import { FLOOR_DIMENSIONS, world2DToScene3D } from '../../../utils/coordinateTransform3D';
import { SpatialZone } from '../../../types/spatial';

interface FloorMesh3DProps {
  zones: SpatialZone[];
}

export const FloorMesh3D: React.FC<FloorMesh3DProps> = ({ zones }) => {
  const { widthMeters, lengthMeters, slabThickness } = FLOOR_DIMENSIONS;

  return (
    <group name="floor-baseplate">
      {/* 1. Main Structural Concrete Floor Slab — Warm Architectural Matte Finish */}
      <mesh position={[0, -slabThickness / 2, 0]} receiveShadow>
        <boxGeometry args={[widthMeters, slabThickness, lengthMeters]} />
        <meshStandardMaterial 
          color="#E6EAE5" 
          roughness={0.92} 
          metalness={0.02} 
        />
      </mesh>

      {/* 2. Perimeter Architectural Plinth & Chamfered Sill */}
      <mesh position={[0, -slabThickness - 0.05, 0]}>
        <boxGeometry args={[widthMeters + 0.5, 0.1, lengthMeters + 0.5]} />
        <meshStandardMaterial 
          color="#CBD4CC" 
          roughness={0.9} 
          metalness={0.04} 
        />
      </mesh>

      {/* 3. Subtle Architectural CAD Grid System */}
      {/* Minor 1.0m CAD Grid Lines — Very low contrast, secondary to architecture */}
      <gridHelper 
        args={[36, 36, new THREE.Color('#D8DFD7'), new THREE.Color('#E3E8E2')]} 
        position={[0, 0.002, 0]} 
      />

      {/* Major 5.0m Modular Structural Bay Grid Lines */}
      {/* Explicit major lines at X = ±5m, ±10m, ±15m and Z = ±5m, ±10m */}
      {[-15, -10, -5, 5, 10, 15].map((x) => (
        <mesh key={`grid-x-${x}`} position={[x, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.02, lengthMeters]} />
          <meshBasicMaterial color="#BCC6BC" transparent opacity={0.65} />
        </mesh>
      ))}
      {[-10, -5, 5, 10].map((z) => (
        <mesh key={`grid-z-${z}`} position={[0, 0.003, z]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[widthMeters, 0.02]} />
          <meshBasicMaterial color="#BCC6BC" transparent opacity={0.65} />
        </mesh>
      ))}

      {/* 4. Zone Floor Inlays — Restrained Architectural Material Finishes */}
      {zones.map((zone) => {
        const xs = zone.polygon.map(p => p.x);
        const ys = zone.polygon.map(p => p.y);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);

        const width = maxX - minX;
        const length = maxY - minY;
        const centerX = minX + width / 2;
        const centerY = minY + length / 2;

        const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0.004);

        // Subtle, restrained institutional finishes
        let zoneFinishColor = '#E8ECE7';
        let zoneEdgeColor = '#CCD5CC';

        if (zone.type === 'QUIET') {
          zoneFinishColor = '#E3ECE6'; // Subtle hint of acoustic moss green
          zoneEdgeColor = '#B8C6BA';
        } else if (zone.type === 'COLLABORATIVE') {
          zoneFinishColor = '#ECE9E0'; // Subtle warm institutional linen
          zoneEdgeColor = '#D4CEBF';
        } else if (zone.type === 'GENERAL') {
          zoneFinishColor = '#E6E9E5'; // Balanced neutral grey
          zoneEdgeColor = '#CCD4CC';
        }

        return (
          <group key={zone.id}>
            {/* Zone Surface Inlay Plate */}
            <mesh position={[sX, sY, sZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[width, length]} />
              <meshStandardMaterial 
                color={zoneFinishColor} 
                roughness={0.94} 
                metalness={0.01} 
                transparent 
                opacity={0.55} 
              />
            </mesh>

            {/* Subtle Perimeter Inlay Border Line (0.02m edge strip) */}
            <mesh position={[sX, sY + 0.001, sZ - length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[width, 0.02]} />
              <meshBasicMaterial color={zoneEdgeColor} transparent opacity={0.7} />
            </mesh>
            <mesh position={[sX, sY + 0.001, sZ + length / 2]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[width, 0.02]} />
              <meshBasicMaterial color={zoneEdgeColor} transparent opacity={0.7} />
            </mesh>
            <mesh position={[sX - width / 2, sY + 0.001, sZ]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.02, length]} />
              <meshBasicMaterial color={zoneEdgeColor} transparent opacity={0.7} />
            </mesh>
            <mesh position={[sX + width / 2, sY + 0.001, sZ]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.02, length]} />
              <meshBasicMaterial color={zoneEdgeColor} transparent opacity={0.7} />
            </mesh>
          </group>
        );
      })}

      {/* 5. Central East-West Main Thoroughfare Pathway */}
      {(() => {
        const [pathX, pathY, pathZ] = world2DToScene3D(18.0, 12.0, 0.005);
        return (
          <mesh position={[pathX, pathY, pathZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[35.0, 2.8]} />
            <meshStandardMaterial 
              color="#DEE3DD" 
              roughness={0.96} 
              metalness={0.01} 
              transparent 
              opacity={0.45} 
            />
          </mesh>
        );
      })()}

      {/* 6. North-South Entrance Circulation Path */}
      {(() => {
        const [pathX, pathY, pathZ] = world2DToScene3D(4.75, 6.5, 0.005);
        return (
          <mesh position={[pathX, pathY, pathZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[2.0, 10.0]} />
            <meshStandardMaterial 
              color="#DEE3DD" 
              roughness={0.96} 
              metalness={0.01} 
              transparent 
              opacity={0.45} 
            />
          </mesh>
        );
      })()}
    </group>
  );
};
