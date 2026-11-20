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
      {/* 1. Main Structural Concrete Floor Slab */}
      <mesh position={[0, -slabThickness / 2, 0]} receiveShadow>
        <boxGeometry args={[widthMeters, slabThickness, lengthMeters]} />
        <meshStandardMaterial 
          color="#F1F3F0" 
          roughness={0.85} 
          metalness={0.05} 
        />
      </mesh>

      {/* 2. Perimeter Dark Architectural Bevel / Plinth */}
      <mesh position={[0, -slabThickness - 0.05, 0]}>
        <boxGeometry args={[widthMeters + 0.6, 0.1, lengthMeters + 0.6]} />
        <meshStandardMaterial 
          color="#DDE2DC" 
          roughness={0.9} 
        />
      </mesh>

      {/* 3. Subtle CAD Floor Grid Lines (1m grid on top of slab) */}
      <gridHelper 
        args={[36, 36, new THREE.Color('#D5DDD4'), new THREE.Color('#E6EAE5')]} 
        position={[0, 0.002, 0]} 
      />

      {/* 4. Zone Floor Inlays / Polygons (subtle architectural tints) */}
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

        const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0.003);

        let zoneTintColor = '#FAFAF7';
        if (zone.type === 'QUIET') zoneTintColor = '#EDF5F1'; // subtle forest tint
        if (zone.type === 'COLLABORATIVE') zoneTintColor = '#F5F3ED'; // subtle warm tint
        if (zone.type === 'GENERAL') zoneTintColor = '#F4F5F4';

        return (
          <group key={zone.id}>
            {/* Zone Floor Tint Plate */}
            <mesh position={[sX, sY, sZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <planeGeometry args={[width, length]} />
              <meshStandardMaterial 
                color={zoneTintColor} 
                roughness={0.9} 
                transparent 
                opacity={0.65} 
              />
            </mesh>
          </group>
        );
      })}

      {/* 5. Central East-West Main Thoroughfare Pathway */}
      {(() => {
        const [pathX, pathY, pathZ] = world2DToScene3D(18.0, 12.0, 0.004);
        return (
          <mesh position={[pathX, pathY, pathZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[35.0, 2.8]} />
            <meshStandardMaterial 
              color="#E8ECE7" 
              roughness={0.95} 
              transparent 
              opacity={0.6} 
            />
          </mesh>
        );
      })()}

      {/* 6. North-South Entrance Corridor */}
      {(() => {
        const [pathX, pathY, pathZ] = world2DToScene3D(4.75, 6.5, 0.004);
        return (
          <mesh position={[pathX, pathY, pathZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[2.0, 10.0]} />
            <meshStandardMaterial 
              color="#E8ECE7" 
              roughness={0.95} 
              transparent 
              opacity={0.6} 
            />
          </mesh>
        );
      })()}
    </group>
  );
};
