import React from 'react';
import { FurnitureItem, EntranceGate } from '../../../types/spatial';
import { world2DToScene3D } from '../../../utils/coordinateTransform3D';

interface FurnitureMesh3DProps {
  furniture: FurnitureItem[];
  gates?: EntranceGate[];
}

export const FurnitureMesh3D: React.FC<FurnitureMesh3DProps> = ({ 
  furniture, 
  gates = [] 
}) => {
  return (
    <group name="furniture-layer">
      {/* 1. ARCHITECTURAL FURNITURE ITEMS */}
      {furniture.map((item) => {
        // Compute center point in 2D
        const centerX = item.x + item.width / 2;
        const centerY = item.y + item.length / 2;

        switch (item.type) {
          // ====================================================================
          // A. BOOKSHELF STACKS (Range 01, 02, 03)
          // ====================================================================
          case 'BOOKSHELF': {
            const stackHeight = 2.10;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, stackHeight / 2);

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Main Double-Sided Shelving Unit Box */}
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[item.width, stackHeight, item.length]} />
                  <meshStandardMaterial 
                    color="#C4B49F" 
                    roughness={0.7} 
                    metalness={0.05} 
                  />
                </mesh>

                {/* Central Longitudinal Divider */}
                <mesh position={[0, 0, 0]}>
                  <boxGeometry args={[item.width - 0.04, stackHeight - 0.1, 0.04]} />
                  <meshStandardMaterial color="#8C7A65" roughness={0.8} />
                </mesh>

                {/* Finished End Panels (Endcaps) */}
                <mesh position={[-item.width / 2, 0, 0]} castShadow>
                  <boxGeometry args={[0.06, stackHeight + 0.04, item.length + 0.04]} />
                  <meshStandardMaterial color="#A6947E" roughness={0.6} />
                </mesh>
                <mesh position={[item.width / 2, 0, 0]} castShadow>
                  <boxGeometry args={[0.06, stackHeight + 0.04, item.length + 0.04]} />
                  <meshStandardMaterial color="#A6947E" roughness={0.6} />
                </mesh>

                {/* Architectural End-Cap Metal Plaque (Left side facing corridor) */}
                <mesh position={[-item.width / 2 - 0.035, stackHeight * 0.25, 0]}>
                  <boxGeometry args={[0.01, 0.25, 0.45]} />
                  <meshStandardMaterial color="#245B45" roughness={0.4} metalness={0.5} />
                </mesh>

                {/* Horizontal Shelf Dividers (4 tiers on North & South sides) */}
                {[-0.6, -0.2, 0.2, 0.6].map((tierY, idx) => (
                  <group key={idx}>
                    {/* North Face Shelf Books */}
                    <mesh position={[0, tierY + 0.15, item.length / 4]}>
                      <boxGeometry args={[item.width - 0.2, 0.28, item.length / 2 - 0.04]} />
                      <meshStandardMaterial 
                        color={idx % 2 === 0 ? '#3A5A40' : '#475569'} 
                        roughness={0.9} 
                      />
                    </mesh>
                    {/* South Face Shelf Books */}
                    <mesh position={[0, tierY + 0.15, -item.length / 4]}>
                      <boxGeometry args={[item.width - 0.2, 0.28, item.length / 2 - 0.04]} />
                      <meshStandardMaterial 
                        color={idx % 2 === 0 ? '#588157' : '#64748B'} 
                        roughness={0.9} 
                      />
                    </mesh>
                  </group>
                ))}
              </group>
            );
          }

          // ====================================================================
          // B. MODULAR STUDY TABLES (Tables T1 & T2)
          // ====================================================================
          case 'STUDY_TABLE': {
            const tableHeight = 0.75;
            const topThickness = 0.04;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            const legW = 0.05;
            const legH = tableHeight - topThickness;
            const offsetX = item.width / 2 - 0.12;
            const offsetZ = item.length / 2 - 0.12;

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Tabletop Surface (Light Oak Finish) */}
                <mesh 
                  position={[0, tableHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#D8CCB8" 
                    roughness={0.65} 
                    metalness={0.05} 
                  />
                </mesh>

                {/* Center Power & Cable Management Race */}
                <mesh position={[0, tableHeight - topThickness / 2 + 0.002, 0]}>
                  <boxGeometry args={[item.width * 0.7, 0.003, 0.14]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.7} />
                </mesh>

                {/* 4 Steel Powder-Coated Legs */}
                <mesh position={[-offsetX, legH / 2, -offsetZ]} castShadow>
                  <boxGeometry args={[legW, legH, legW]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
                <mesh position={[offsetX, legH / 2, -offsetZ]} castShadow>
                  <boxGeometry args={[legW, legH, legW]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
                <mesh position={[-offsetX, legH / 2, offsetZ]} castShadow>
                  <boxGeometry args={[legW, legH, legW]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
                <mesh position={[offsetX, legH / 2, offsetZ]} castShadow>
                  <boxGeometry args={[legW, legH, legW]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
              </group>
            );
          }

          // ====================================================================
          // C. CARREL STUDY DESKS (Quiet Zone & East Wall)
          // ====================================================================
          case 'CARREL_DESK': {
            const deskHeight = 0.75;
            const topThickness = 0.035;
            const baffleTotalHeight = 1.30;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            // Orientation check
            // Row 1 (Y ~ 20.4): Chair is at South, faces North. Desk back is North (+Z in 3D is South, so back is -Z).
            // Row 2 (Y ~ 15.1): Chair is at North, faces South. Desk back is South (+Z).
            // East Wall (X ~ 34.4): Chair is at West, faces East. Desk back is East (+X).
            const isRow1 = item.y > 18.0;
            const isRow2 = item.y < 18.0 && item.x < 20.0;
            const isEastWall = item.x > 30.0;

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Desktop Surface */}
                <mesh 
                  position={[0, deskHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#DFD7CA" 
                    roughness={0.65} 
                  />
                </mesh>

                {/* Steel Sled Base Legs */}
                <mesh position={[-item.width / 2 + 0.05, (deskHeight - topThickness) / 2, 0]} castShadow>
                  <boxGeometry args={[0.03, deskHeight - topThickness, item.length * 0.8]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
                </mesh>
                <mesh position={[item.width / 2 - 0.05, (deskHeight - topThickness) / 2, 0]} castShadow>
                  <boxGeometry args={[0.03, deskHeight - topThickness, item.length * 0.8]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
                </mesh>

                {/* Acoustic Felt Privacy Baffle Panels (3-sided wrap) */}
                {isRow1 && (
                  <group>
                    {/* Back Panel (North side = -Z in 3D) */}
                    <mesh position={[0, baffleTotalHeight / 2 + 0.15, -item.length / 2 + 0.02]} castShadow>
                      <boxGeometry args={[item.width, baffleTotalHeight - 0.3, 0.03]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* West Side Baffle */}
                    <mesh position={[-item.width / 2 + 0.02, baffleTotalHeight / 2 + 0.15, 0]} castShadow>
                      <boxGeometry args={[0.03, baffleTotalHeight - 0.3, item.length]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* East Side Baffle */}
                    <mesh position={[item.width / 2 - 0.02, baffleTotalHeight / 2 + 0.15, 0]} castShadow>
                      <boxGeometry args={[0.03, baffleTotalHeight - 0.3, item.length]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                  </group>
                )}

                {isRow2 && (
                  <group>
                    {/* Back Panel (South side = +Z in 3D) */}
                    <mesh position={[0, baffleTotalHeight / 2 + 0.15, item.length / 2 - 0.02]} castShadow>
                      <boxGeometry args={[item.width, baffleTotalHeight - 0.3, 0.03]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* West Side Baffle */}
                    <mesh position={[-item.width / 2 + 0.02, baffleTotalHeight / 2 + 0.15, 0]} castShadow>
                      <boxGeometry args={[0.03, baffleTotalHeight - 0.3, item.length]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* East Side Baffle */}
                    <mesh position={[item.width / 2 - 0.02, baffleTotalHeight / 2 + 0.15, 0]} castShadow>
                      <boxGeometry args={[0.03, baffleTotalHeight - 0.3, item.length]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                  </group>
                )}

                {isEastWall && (
                  <group>
                    {/* Back Panel against East Wall (+X in 3D) */}
                    <mesh position={[item.width / 2 - 0.02, baffleTotalHeight / 2 + 0.15, 0]} castShadow>
                      <boxGeometry args={[0.03, baffleTotalHeight - 0.3, item.length]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* North Side Baffle */}
                    <mesh position={[0, baffleTotalHeight / 2 + 0.15, -item.length / 2 + 0.02]} castShadow>
                      <boxGeometry args={[item.width, baffleTotalHeight - 0.3, 0.03]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                    {/* South Side Baffle */}
                    <mesh position={[0, baffleTotalHeight / 2 + 0.15, item.length / 2 - 0.02]} castShadow>
                      <boxGeometry args={[item.width, baffleTotalHeight - 0.3, 0.03]} />
                      <meshStandardMaterial color="#5C6F63" roughness={0.85} />
                    </mesh>
                  </group>
                )}
              </group>
            );
          }

          // ====================================================================
          // D. GROUP COLLABORATIVE MEETING TABLES (Pods A & B)
          // ====================================================================
          case 'MEETING_TABLE': {
            const tableHeight = 0.75;
            const topThickness = 0.045;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Racetrack / Conference Tabletop */}
                <mesh 
                  position={[0, tableHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#D3C7B5" 
                    roughness={0.6} 
                    metalness={0.05} 
                  />
                </mesh>

                {/* Pop-up AV & Power Module */}
                <mesh position={[0, tableHeight + 0.005, 0]}>
                  <boxGeometry args={[0.6, 0.01, 0.25]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.3} metalness={0.8} />
                </mesh>

                {/* Twin Architectural Column Pedestals */}
                <mesh position={[-item.width * 0.28, tableHeight / 2, 0]} castShadow>
                  <cylinderGeometry args={[0.22, 0.25, tableHeight - topThickness, 24]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
                <mesh position={[item.width * 0.28, tableHeight / 2, 0]} castShadow>
                  <cylinderGeometry args={[0.22, 0.25, tableHeight - topThickness, 24]} />
                  <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.6} />
                </mesh>
              </group>
            );
          }

          // ====================================================================
          // E. STRUCTURAL CONCRETE PILLARS (C1-C4)
          // ====================================================================
          case 'PILLAR': {
            const pillarHeight = 3.20;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, pillarHeight / 2);

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[item.width, pillarHeight, item.length]} />
                  <meshStandardMaterial 
                    color="#D1D5DB" 
                    roughness={0.85} 
                    metalness={0.1} 
                  />
                </mesh>
                {/* Column Base Plinth Ring */}
                <mesh position={[0, -pillarHeight / 2 + 0.08, 0]}>
                  <boxGeometry args={[item.width + 0.06, 0.16, item.length + 0.06]} />
                  <meshStandardMaterial color="#94A3B8" roughness={0.7} />
                </mesh>
              </group>
            );
          }

          // ====================================================================
          // F. SERVICE & CIRCULATION COUNTER
          // ====================================================================
          case 'SERVICE_COUNTER': {
            const counterHeight = 1.05;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Counter Main Body (Clean Architectural White) */}
                <mesh position={[0, counterHeight / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[item.width, counterHeight, item.length]} />
                  <meshStandardMaterial 
                    color="#F8FAFC" 
                    roughness={0.8} 
                    metalness={0.05} 
                  />
                </mesh>

                {/* Hardwood Transaction Ledge on Top */}
                <mesh position={[0, counterHeight + 0.02, 0]} castShadow>
                  <boxGeometry args={[item.width + 0.1, 0.04, item.length + 0.08]} />
                  <meshStandardMaterial 
                    color="#C4B49F" 
                    roughness={0.5} 
                    metalness={0.1} 
                  />
                </mesh>

                {/* Architectural Accent Base Band */}
                <mesh position={[0, 0.06, 0]}>
                  <boxGeometry args={[item.width + 0.04, 0.12, item.length + 0.04]} />
                  <meshStandardMaterial color="#245B45" roughness={0.5} />
                </mesh>
              </group>
            );
          }

          default:
            return null;
        }
      })}

      {/* 2. MAIN ENTRANCE OPTICAL TURNSTILES (GATES) */}
      {gates.map((gate) => {
        const [sX, sY, sZ] = world2DToScene3D(gate.x, gate.y, 0);
        const turnstileHeight = 1.02;

        return (
          <group key={gate.id} position={[sX, sY, sZ]}>
            {/* Left Pedestal Turnstile Post */}
            <mesh position={[-gate.width / 2 + 0.12, turnstileHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.22, turnstileHeight, 0.70]} />
              <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.8} />
            </mesh>
            {/* Right Pedestal Turnstile Post */}
            <mesh position={[gate.width / 2 - 0.12, turnstileHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.22, turnstileHeight, 0.70]} />
              <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.8} />
            </mesh>

            {/* Acrylic Optical Swing Barrier Flaps */}
            <mesh position={[0, turnstileHeight * 0.6, 0]}>
              <boxGeometry args={[gate.width - 0.35, 0.45, 0.02]} />
              <meshStandardMaterial 
                color="#39966A" 
                transparent 
                opacity={0.4} 
                roughness={0.1} 
              />
            </mesh>

            {/* Sensor Status LED Indicator Ring */}
            <mesh position={[-gate.width / 2 + 0.12, turnstileHeight + 0.01, 0.2]}>
              <cylinderGeometry args={[0.04, 0.04, 0.02, 16]} />
              <meshBasicMaterial color="#39966A" />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};
