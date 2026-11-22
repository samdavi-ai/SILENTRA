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

        // Architectural callout elevation (1.75m above floor, cleanly above desks and carrels)
        const calloutElevation = 1.75;
        const [sX, sY, sZ] = world2DToScene3D(headerX, headerY, calloutElevation);

        let accentColor = '#245B45';
        if (zone.type === 'COLLABORATIVE') accentColor = '#B45309';
        if (zone.type === 'GENERAL') accentColor = '#1E3A8A';

        return (
          <group key={zone.id} position={[sX, sY, sZ]}>
            {/* Architectural Stainless Steel CAD Leader Pin to Floor */}
            <mesh position={[0, -calloutElevation / 2, 0]}>
              <cylinderGeometry args={[0.003, 0.003, calloutElevation, 8]} />
              <meshBasicMaterial color="#94A3B8" />
            </mesh>
            {/* Ground Anchor Point Ring */}
            <mesh position={[0, -calloutElevation + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.04, 0.065, 16]} />
              <meshBasicMaterial color="#94A3B8" />
            </mesh>

            {/* Restrained Architectural CAD Annotation Plaque */}
            <Html
              center
              distanceFactor={19}
              zIndexRange={[40, 0]}
              style={{ pointerEvents: 'none' }}
            >
              <div className="bg-white/98 px-2.5 py-1.5 rounded border border-surface-border shadow-sm text-left font-sans flex items-center gap-2 select-none whitespace-nowrap min-w-[185px]">
                <span 
                  className="w-1.5 h-6 rounded-xs shrink-0" 
                  style={{ backgroundColor: accentColor }} 
                />
                <div className="leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold text-surface-charcoal px-1 py-0.2 bg-surface-grey rounded border border-surface-border">
                      {zone.code}
                    </span>
                    <span className="text-[11px] font-semibold text-surface-charcoal tracking-tight">
                      {zone.name}
                    </span>
                  </div>
                  <div className="text-[9px] font-mono text-surface-charcoal/70 mt-0.5">
                    Acoustic Limit: &lt;{zone.noiseThresholdDb} dB · {zone.isMonitoredByHardware ? 'ESP32 Monitored' : 'Demo Zone'}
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
