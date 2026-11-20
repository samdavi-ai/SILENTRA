import React from 'react';
import { ArchitecturalSeat } from '../../../types/spatial';
import { useLibraryStore } from '../../../store/useLibraryStore';
import { SeatMesh3D } from './SeatMesh3D';

interface SeatsLayer3DProps {
  cadSeats: ArchitecturalSeat[];
  selectedSeatId: string | null;
  onSeatSelect: (seat: ArchitecturalSeat | null) => void;
}

export const SeatsLayer3D: React.FC<SeatsLayer3DProps> = ({
  cadSeats,
  selectedSeatId,
  onSeatSelect,
}) => {
  const { seats: storeSeats, hoveredSeatId, hoverSeat } = useLibraryStore();

  // Merge static architectural CAD seat geometry with dynamic reactive store states
  const synchronizedSeats = React.useMemo(() => {
    return cadSeats.map((cadSeat) => {
      const storeSeat = storeSeats.find((s) => s.id === cadSeat.id);
      if (!storeSeat) return cadSeat;
      return {
        ...cadSeat,
        status: storeSeat.status,
        connectivity: storeSeat.connectivity,
        isSimulated: storeSeat.isSimulated,
        dataOrigin: storeSeat.dataOrigin,
        lastStatusChange: storeSeat.lastStatusChange,
      };
    });
  }, [cadSeats, storeSeats]);

  return (
    <group name="seats-layer">
      {synchronizedSeats.map((seat) => (
        <SeatMesh3D
          key={seat.id}
          seat={seat}
          isSelected={selectedSeatId === seat.id}
          isHovered={hoveredSeatId === seat.id}
          onSelect={(selected) => onSeatSelect(selected)}
          onHover={(seatId) => hoverSeat(seatId)}
        />
      ))}
    </group>
  );
};
