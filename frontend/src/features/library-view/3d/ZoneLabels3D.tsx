import React from 'react';
import { Html } from '@react-three/drei';
import { SpatialZone } from '../../../types/spatial';
import { world2DToScene3D } from '../../../utils/coordinateTransform3D';

interface ZoneLabels3DProps {
  zones: SpatialZone[];
}

export const ZoneLabels3D: React.FC<ZoneLabels3DProps> = ({ zones }) => {
  return (
    <group name="zone-labels-layer">
      {zones.map((zone) => {
        const headerX = zone.headerPosition ? zone.headerPosition.x : 18.0;
        const headerY = zone.headerPosition ? zone.headerPosition.y : 12.0;

        const [sX, sY, sZ] = world2DToScene3D(headerX, headerY, 2.2);

        let accentColor = '#245B45';
        if (zone.type === 'COLLABORATIVE') accentColor = '#B45309';
        if (zone.type === 'GENERAL') accentColor = '#1E3A8A';

        return (
          <group key={zone.id} position={[sX, sY, sZ]}>
            {/* Subtle Vertical Cable Suspension Rod */}
            <mesh position={[0, -0.6, 0]}>
              <cylinderGeometry args={[0.004, 0.004, 1.2, 8]} />
              <meshBasicMaterial color="#94A3B8" />
            </mesh>

            {/* Floating Architectural Zone Badge (Drei HTML Billboard) */}
            <Html
              center
              distanceFactor={32}
              zIndexRange={[50, 0]}
              style={{ pointerEvents: 'none' }}
            >
              <div className="bg-white/95 backdrop-blur-xs px-2.5 py-1 rounded shadow-md border border-surface-border text-left font-sans flex items-center gap-2 select-none whitespace-nowrap">
                <span 
                  className="w-1.5 h-4 rounded-xs shrink-0" 
                  style={{ backgroundColor: accentColor }} 
                />
                <div>
                  <div className="flex items-center gap-1.5 leading-tight">
                    <span className="font-mono text-[9px] font-bold text-surface-charcoal/80">
                      {zone.code}
                    </span>
                    <span className="text-[10px] font-semibold text-surface-charcoal">
                      {zone.name}
                    </span>
                  </div>
                  <div className="text-[8px] font-mono text-surface-charcoal/50">
                    Threshold: {zone.noiseThresholdDb} dB · {zone.isMonitoredByHardware ? 'HW Monitored' : 'Demo Zone'}
                  </div>
                </div>
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
};
