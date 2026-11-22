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
        const centerX = item.x + item.width / 2;
        const centerY = item.y + item.length / 2;

        switch (item.type) {
          // ====================================================================
          // A. BOOKSHELF STACKS (Range 01, 02, 03)
          // ====================================================================
          case 'BOOKSHELF': {
            const stackHeight = 2.10;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            // 7 bays along the 8.5m length (bays are ~1.15m wide)
            const bayCount = 7;
            const bayWidth = (item.width - 0.08) / bayCount;
            const shelfTiers = [0.35, 0.75, 1.15, 1.55, 1.95];

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Structural End Panels (Finished Architectural Oak Endcaps) */}
                <mesh position={[-item.width / 2 + 0.02, stackHeight / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[0.04, stackHeight, item.length]} />
                  <meshStandardMaterial color="#B8A894" roughness={0.72} metalness={0.04} />
                </mesh>
                <mesh position={[item.width / 2 - 0.02, stackHeight / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[0.04, stackHeight, item.length]} />
                  <meshStandardMaterial color="#B8A894" roughness={0.72} metalness={0.04} />
                </mesh>

                {/* Central Longitudinal Divider Panel */}
                <mesh position={[0, stackHeight / 2, 0]}>
                  <boxGeometry args={[item.width - 0.08, stackHeight - 0.08, 0.03]} />
                  <meshStandardMaterial color="#9E8E7A" roughness={0.8} />
                </mesh>

                {/* Top Canopy / Dust Cover Plate */}
                <mesh position={[0, stackHeight - 0.015, 0]} castShadow>
                  <boxGeometry args={[item.width, 0.03, item.length]} />
                  <meshStandardMaterial color="#B8A894" roughness={0.72} />
                </mesh>

                {/* Plinth Baseboard at Floor */}
                <mesh position={[0, 0.05, 0]}>
                  <boxGeometry args={[item.width, 0.10, item.length]} />
                  <meshStandardMaterial color="#334155" roughness={0.7} />
                </mesh>

                {/* Intermediate Vertical Bay Uprights (Mullions) */}
                {Array.from({ length: bayCount - 1 }).map((_, idx) => {
                  const bayX = -item.width / 2 + 0.04 + (idx + 1) * bayWidth;
                  return (
                    <mesh key={`mullion-${idx}`} position={[bayX, stackHeight / 2, 0]}>
                      <boxGeometry args={[0.02, stackHeight - 0.1, item.length - 0.02]} />
                      <meshStandardMaterial color="#475569" roughness={0.5} metalness={0.5} />
                    </mesh>
                  );
                })}

                {/* Horizontal Continuous Steel/Oak Shelf Plates */}
                {shelfTiers.map((tierH, idx) => (
                  <group key={`tier-${idx}`}>
                    {/* Shelf Plate */}
                    <mesh position={[0, tierH, 0]} castShadow receiveShadow>
                      <boxGeometry args={[item.width - 0.08, 0.022, item.length - 0.02]} />
                      <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.55} />
                    </mesh>

                    {/* Architectural Book Blocks (North Side & South Side) */}
                    {idx < shelfTiers.length - 1 && (
                      <>
                        {/* North Side Bay Books */}
                        {Array.from({ length: bayCount }).map((_, bIdx) => {
                          const bX = -item.width / 2 + 0.04 + bIdx * bayWidth + bayWidth / 2;
                          const bookH = 0.28 + ((bIdx + idx) % 3) * 0.03;
                          const bookColors = ['#2C3E35', '#3B4A3F', '#364152', '#4B5563', '#4A5568', '#2E382E'];
                          const bookColor = bookColors[(bIdx * 2 + idx) % bookColors.length];
                          return (
                            <mesh 
                              key={`book-n-${bIdx}`} 
                              position={[bX, tierH + bookH / 2 + 0.011, item.length / 4]} 
                              castShadow
                            >
                              <boxGeometry args={[bayWidth - 0.06, bookH, item.length / 2 - 0.05]} />
                              <meshStandardMaterial color={bookColor} roughness={0.92} />
                            </mesh>
                          );
                        })}

                        {/* South Side Bay Books */}
                        {Array.from({ length: bayCount }).map((_, bIdx) => {
                          const bX = -item.width / 2 + 0.04 + bIdx * bayWidth + bayWidth / 2;
                          const bookH = 0.27 + ((bIdx + idx + 1) % 3) * 0.03;
                          const bookColors = ['#364152', '#2C3E35', '#4A5568', '#3B4A3F', '#52525B', '#334155'];
                          const bookColor = bookColors[(bIdx * 3 + idx) % bookColors.length];
                          return (
                            <mesh 
                              key={`book-s-${bIdx}`} 
                              position={[bX, tierH + bookH / 2 + 0.011, -item.length / 4]} 
                              castShadow
                            >
                              <boxGeometry args={[bayWidth - 0.06, bookH, item.length / 2 - 0.05]} />
                              <meshStandardMaterial color={bookColor} roughness={0.92} />
                            </mesh>
                          );
                        })}
                      </>
                    )}
                  </group>
                ))}

                {/* Range Callout Plaque on West Endcap (Facing Corridor) */}
                <group position={[-item.width / 2 - 0.021, stackHeight * 0.65, 0]}>
                  {/* Metal Plaque Backplate */}
                  <mesh>
                    <boxGeometry args={[0.005, 0.22, 0.42]} />
                    <meshStandardMaterial color="#1E3D30" roughness={0.4} metalness={0.6} />
                  </mesh>
                  {/* Inset Label Trim */}
                  <mesh position={[-0.003, 0, 0]}>
                    <boxGeometry args={[0.002, 0.18, 0.38]} />
                    <meshStandardMaterial color="#FAFAF7" roughness={0.8} />
                  </mesh>
                </group>
              </group>
            );
          }

          // ====================================================================
          // B. MODULAR STUDY TABLES (Tables T1 & T2)
          // ====================================================================
          case 'STUDY_TABLE': {
            const tableHeight = 0.75;
            const topThickness = 0.032;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            const legSize = 0.045;
            const legH = tableHeight - topThickness;
            const offsetX = item.width / 2 - 0.10;
            const offsetZ = item.length / 2 - 0.10;

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Tabletop Surface — Institutional Natural Light Oak */}
                <mesh 
                  position={[0, tableHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#D0C4B4" 
                    roughness={0.68} 
                    metalness={0.03} 
                  />
                </mesh>

                {/* Under-table Steel Support Apron Frame */}
                <mesh position={[0, tableHeight - topThickness - 0.02, 0]}>
                  <boxGeometry args={[item.width - 0.16, 0.04, item.length - 0.16]} />
                  <meshStandardMaterial color="#2D3748" roughness={0.5} metalness={0.5} />
                </mesh>

                {/* Flush Central Power / Connectivity Raceway Trough */}
                <mesh position={[0, tableHeight - topThickness / 2 + 0.001, 0]}>
                  <boxGeometry args={[item.width * 0.65, 0.002, 0.12]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.7} />
                </mesh>

                {/* 4 Square Tubular Steel Legs with Floor Glides */}
                {([
                  [-offsetX, -offsetZ],
                  [offsetX, -offsetZ],
                  [-offsetX, offsetZ],
                  [offsetX, offsetZ],
                ] as const).map(([lx, lz], idx) => (
                  <group key={`leg-${idx}`} position={[lx, 0, lz]}>
                    {/* Main Leg Column */}
                    <mesh position={[0, legH / 2, 0]} castShadow>
                      <boxGeometry args={[legSize, legH, legSize]} />
                      <meshStandardMaterial color="#2D3748" roughness={0.45} metalness={0.55} />
                    </mesh>
                    {/* Floor Leveler Glide Foot */}
                    <mesh position={[0, 0.012, 0]}>
                      <cylinderGeometry args={[0.025, 0.025, 0.024, 12]} />
                      <meshStandardMaterial color="#1E293B" roughness={0.6} />
                    </mesh>
                  </group>
                ))}
              </group>
            );
          }

          // ====================================================================
          // C. CARREL STUDY DESKS (Quiet Zone & East Wall)
          // ====================================================================
          case 'CARREL_DESK': {
            const deskHeight = 0.75;
            const topThickness = 0.028;
            const baffleTotalHeight = 1.25;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            const isRow1 = item.y > 18.0;
            const isRow2 = item.y < 18.0 && item.x < 20.0;
            const isEastWall = item.x > 30.0;

            const baffleH = baffleTotalHeight - deskHeight;
            const baffleMidY = deskHeight + baffleH / 2;

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Desktop Work Surface */}
                <mesh 
                  position={[0, deskHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#D8CEC2" 
                    roughness={0.68} 
                    metalness={0.02} 
                  />
                </mesh>

                {/* Sled Base Steel Legs (Welded Rectangular Tube Frame) */}
                <mesh position={[-item.width / 2 + 0.04, (deskHeight - topThickness) / 2, 0]} castShadow>
                  <boxGeometry args={[0.025, deskHeight - topThickness, item.length * 0.85]} />
                  <meshStandardMaterial color="#2D3748" roughness={0.45} metalness={0.5} />
                </mesh>
                <mesh position={[item.width / 2 - 0.04, (deskHeight - topThickness) / 2, 0]} castShadow>
                  <boxGeometry args={[0.025, deskHeight - topThickness, item.length * 0.85]} />
                  <meshStandardMaterial color="#2D3748" roughness={0.45} metalness={0.5} />
                </mesh>

                {/* Acoustic Felt Sound-Absorbing Baffle Panels (3-sided wrap) */}
                {isRow1 && (
                  <group>
                    {/* Back Panel (North Side = -Z in 3D) */}
                    <mesh position={[0, baffleMidY, -item.length / 2 + 0.015]} castShadow>
                      <boxGeometry args={[item.width, baffleH, 0.025]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* West Side Wing Baffle */}
                    <mesh position={[-item.width / 2 + 0.015, baffleMidY, 0]} castShadow>
                      <boxGeometry args={[0.025, baffleH, item.length]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* East Side Wing Baffle */}
                    <mesh position={[item.width / 2 - 0.015, baffleMidY, 0]} castShadow>
                      <boxGeometry args={[0.025, baffleH, item.length]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                  </group>
                )}

                {isRow2 && (
                  <group>
                    {/* Back Panel (South Side = +Z in 3D) */}
                    <mesh position={[0, baffleMidY, item.length / 2 - 0.015]} castShadow>
                      <boxGeometry args={[item.width, baffleH, 0.025]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* West Side Wing Baffle */}
                    <mesh position={[-item.width / 2 + 0.015, baffleMidY, 0]} castShadow>
                      <boxGeometry args={[0.025, baffleH, item.length]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* East Side Wing Baffle */}
                    <mesh position={[item.width / 2 - 0.015, baffleMidY, 0]} castShadow>
                      <boxGeometry args={[0.025, baffleH, item.length]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                  </group>
                )}

                {isEastWall && (
                  <group>
                    {/* Back Panel against East Wall (+X in 3D) */}
                    <mesh position={[item.width / 2 - 0.015, baffleMidY, 0]} castShadow>
                      <boxGeometry args={[0.025, baffleH, item.length]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* North Side Wing Baffle */}
                    <mesh position={[0, baffleMidY, -item.length / 2 + 0.015]} castShadow>
                      <boxGeometry args={[item.width, baffleH, 0.025]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
                    </mesh>
                    {/* South Side Wing Baffle */}
                    <mesh position={[0, baffleMidY, item.length / 2 - 0.015]} castShadow>
                      <boxGeometry args={[item.width, baffleH, 0.025]} />
                      <meshStandardMaterial color="#4A5950" roughness={0.92} />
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
            const topThickness = 0.038;
            const [sX, sY, sZ] = world2DToScene3D(centerX, centerY, 0);

            return (
              <group key={item.id} position={[sX, sY, sZ]}>
                {/* Conference Tabletop Surface */}
                <mesh 
                  position={[0, tableHeight - topThickness / 2, 0]} 
                  castShadow 
                  receiveShadow
                >
                  <boxGeometry args={[item.width, topThickness, item.length]} />
                  <meshStandardMaterial 
                    color="#CDC1B0" 
                    roughness={0.65} 
                    metalness={0.03} 
                  />
                </mesh>

                {/* Flush Central AV / Network Pop-up Unit */}
                <mesh position={[0, tableHeight + 0.001, 0]}>
                  <boxGeometry args={[0.55, 0.002, 0.22]} />
                  <meshStandardMaterial color="#1E293B" roughness={0.35} metalness={0.7} />
                </mesh>

                {/* Twin Architectural Cylindrical Column Pedestals with Heavy Bases */}
                {[-item.width * 0.28, item.width * 0.28].map((px, idx) => (
                  <group key={`pedestal-${idx}`} position={[px, 0, 0]}>
                    {/* Column Shaft */}
                    <mesh position={[0, (tableHeight - topThickness) / 2, 0]} castShadow>
                      <cylinderGeometry args={[0.18, 0.20, tableHeight - topThickness, 24]} />
                      <meshStandardMaterial color="#2D3748" roughness={0.45} metalness={0.55} />
                    </mesh>
                    {/* Circular Floor Baseplate */}
                    <mesh position={[0, 0.012, 0]}>
                      <cylinderGeometry args={[0.38, 0.40, 0.024, 28]} />
                      <meshStandardMaterial color="#1E293B" roughness={0.4} metalness={0.6} />
                    </mesh>
                  </group>
                ))}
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
                {/* Smooth Cast Architectural Concrete Column */}
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[item.width, pillarHeight, item.length]} />
                  <meshStandardMaterial 
                    color="#CCD1CC" 
                    roughness={0.92} 
                    metalness={0.05} 
                  />
                </mesh>
                {/* Recessed Architectural Base Reveal Skirting */}
                <mesh position={[0, -pillarHeight / 2 + 0.06, 0]}>
                  <boxGeometry args={[item.width + 0.02, 0.12, item.length + 0.02]} />
                  <meshStandardMaterial color="#94A3B8" roughness={0.7} metalness={0.2} />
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
                {/* Institutional White Laminate Counter Carcass */}
                <mesh position={[0, counterHeight / 2, 0]} castShadow receiveShadow>
                  <boxGeometry args={[item.width, counterHeight, item.length]} />
                  <meshStandardMaterial 
                    color="#F3F5F2" 
                    roughness={0.82} 
                    metalness={0.03} 
                  />
                </mesh>

                {/* Natural Solid Oak Transaction Ledge */}
                <mesh position={[0, counterHeight + 0.015, 0]} castShadow>
                  <boxGeometry args={[item.width + 0.08, 0.03, item.length + 0.06]} />
                  <meshStandardMaterial 
                    color="#BAAA94" 
                    roughness={0.55} 
                    metalness={0.05} 
                  />
                </mesh>

                {/* Recessed Forest Green Base Kickplate */}
                <mesh position={[0, 0.05, 0]}>
                  <boxGeometry args={[item.width + 0.02, 0.10, item.length + 0.02]} />
                  <meshStandardMaterial color="#245B45" roughness={0.6} />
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
        const turnstileHeight = 1.00;

        return (
          <group key={gate.id} position={[sX, sY, sZ]}>
            {/* Left Brushed Stainless Steel Pedestal Post */}
            <mesh position={[-gate.width / 2 + 0.12, turnstileHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.20, turnstileHeight, 0.65]} />
              <meshStandardMaterial color="#5A6878" roughness={0.3} metalness={0.8} />
            </mesh>
            {/* Right Brushed Stainless Steel Pedestal Post */}
            <mesh position={[gate.width / 2 - 0.12, turnstileHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.20, turnstileHeight, 0.65]} />
              <meshStandardMaterial color="#5A6878" roughness={0.3} metalness={0.8} />
            </mesh>

            {/* Clear Tempered Glass Optical Barrier Swing Wings */}
            <mesh position={[0, turnstileHeight * 0.58, 0]}>
              <boxGeometry args={[gate.width - 0.35, 0.42, 0.015]} />
              <meshStandardMaterial 
                color="#A4D4B4" 
                transparent 
                opacity={0.35} 
                roughness={0.08} 
              />
            </mesh>

            {/* Restrained Optical Passage Status LED Ring */}
            <mesh position={[-gate.width / 2 + 0.12, turnstileHeight + 0.005, 0.18]}>
              <cylinderGeometry args={[0.03, 0.03, 0.01, 16]} />
              <meshBasicMaterial color="#39966A" />
            </mesh>
            <mesh position={[gate.width / 2 - 0.12, turnstileHeight + 0.005, 0.18]}>
              <cylinderGeometry args={[0.03, 0.03, 0.01, 16]} />
              <meshBasicMaterial color="#39966A" />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};
