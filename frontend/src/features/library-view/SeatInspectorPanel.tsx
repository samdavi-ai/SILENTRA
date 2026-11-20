import React from 'react';
import { ArchitecturalSeat } from '../../types/spatial';
import { useLibraryStore } from '../../store/useLibraryStore';
import { StatusBadge, ConnectivityBadge } from '../../components/common/StatusBadge';
import { DataOriginBadge } from '../../components/common/DataOriginBadge';
import { 
  X, 
  MapPin, 
  Zap, 
  Cpu, 
  Sparkles, 
  Layers, 
  Clock, 
  RotateCw,
  ShieldCheck
} from 'lucide-react';
import { cn } from '../../lib/utils';

interface SeatInspectorPanelProps {
  seat: ArchitecturalSeat | null;
  onClose: () => void;
  className?: string;
}

export const SeatInspectorPanel: React.FC<SeatInspectorPanelProps> = ({
  seat,
  onClose,
  className,
}) => {
  const { simulateDemoSeatToggle, seats: storeSeats } = useLibraryStore();

  // Retrieve current reactive state from store
  const liveSeat = seat ? storeSeats.find((s) => s.id === seat.id) || seat : null;

  if (!liveSeat) {
    return (
      <aside
        className={cn(
          "w-80 bg-white border-l border-surface-border flex flex-col justify-between p-4 shadow-sm select-none",
          className
        )}
      >
        <div className="flex flex-col items-center justify-center text-center h-full text-surface-charcoal/60 my-auto p-4">
          <div className="w-12 h-12 rounded-full bg-surface-grey flex items-center justify-center mb-3 text-surface-charcoal/40 border border-surface-border">
            <Layers className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-semibold text-surface-charcoal mb-1">
            No Seat Selected
          </h4>
          <p className="text-xs text-surface-charcoal/60 leading-relaxed max-w-[210px]">
            Click any seat on the floor plan or 3D digital twin to inspect its architectural coordinates, furniture specs, and sensor telemetry.
          </p>
        </div>

        <div className="pt-3 border-t border-surface-border text-[11px] text-surface-charcoal/50 flex items-center justify-between">
          <span>Ground Floor (L1)</span>
          <span className="font-mono">24 Configured Seats</span>
        </div>
      </aside>
    );
  }

  const isHardware = liveSeat.isMonitoredByHardware;

  return (
    <aside
      className={cn(
        "w-88 bg-white border-l border-surface-border flex flex-col h-full shadow-sm select-none overflow-y-auto",
        className
      )}
    >
      {/* 1. PANEL HEADER */}
      <div className="p-4 border-b border-surface-border bg-surface-grey/30">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div>
            <div className="text-[10px] font-semibold text-surface-charcoal/60 uppercase tracking-wider mb-0.5">
              Seat Inspector
            </div>
            <h3 className="font-mono text-base font-bold text-forest tracking-tight">
              {liveSeat.seatCode}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-surface-border text-surface-charcoal/70 hover:text-surface-charcoal transition-colors"
            title="Close Inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Badges Row */}
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          <StatusBadge status={liveSeat.status} />
          <ConnectivityBadge connectivity={liveSeat.connectivity} />
          <DataOriginBadge origin={liveSeat.dataOrigin} />
        </div>
      </div>

      {/* 2. BODY CONTENT */}
      <div className="p-4 space-y-5 text-xs flex-1">
        
        {/* SECTION A: SPATIAL & ARCHITECTURAL LOCATION */}
        <div>
          <h4 className="text-[11px] font-semibold text-surface-charcoal/70 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-forest" />
            Spatial & Architectural Specs
          </h4>
          
          <div className="bg-surface-grey/50 rounded border border-surface-border p-2.5 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Floor:</span>
              <span className="font-medium text-surface-charcoal">Ground Floor (L1)</span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Zone:</span>
              <span className="font-medium text-surface-charcoal">{liveSeat.zoneName}</span>
            </div>

            <div className="flex justify-between items-center font-mono">
              <span className="text-surface-charcoal/60 font-sans">CAD Coordinates:</span>
              <span className="font-semibold text-forest bg-forest/5 px-1.5 py-0.5 rounded border border-forest/15">
                X: {liveSeat.coordX.toFixed(3)}m, Y: {liveSeat.coordY.toFixed(3)}m
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Footprint:</span>
              <span className="font-mono text-surface-charcoal">
                {(liveSeat.widthMeters && liveSeat.heightMeters) ? `${liveSeat.widthMeters.toFixed(2)}m × ${liveSeat.heightMeters.toFixed(2)}m` : '0.65m × 0.65m'}
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Orientation:</span>
              <span className="font-mono text-surface-charcoal">
                {liveSeat.rotationDeg}° ({liveSeat.rotationDeg === 0 ? 'North' : liveSeat.rotationDeg === 180 ? 'South' : liveSeat.rotationDeg === 90 ? 'East' : 'West'})
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Furniture Type:</span>
              <span className="font-medium text-surface-charcoal">
                {liveSeat.seatType === 'CARREL' ? 'Acoustic Study Carrel' : 'Ergonomic Desk Chair'}
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-surface-charcoal/60">Power Outlet:</span>
              <span className="flex items-center gap-1 font-medium text-surface-charcoal">
                <Zap className={cn("w-3 h-3", liveSeat.hasPowerOutlet ? "text-forest fill-forest" : "text-surface-charcoal/30")} />
                {liveSeat.hasPowerOutlet ? 'Available (230V AC)' : 'None'}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION B: TELEMETRY & HARDWARE INTEGRATION */}
        <div>
          <h4 className="text-[11px] font-semibold text-surface-charcoal/70 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            {isHardware ? (
              <Cpu className="w-3.5 h-3.5 text-forest" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#D9A441]" />
            )}
            Telemetry & Data Provenance
          </h4>

          {isHardware ? (
            <div className="space-y-2.5">
              <div className="bg-forest/5 rounded border border-forest/20 p-2.5 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-surface-charcoal/60">Binding Type:</span>
                  <span className="font-semibold text-forest">PHYSICAL IOT PROTOTYPE</span>
                </div>
                <div className="flex justify-between items-center font-mono">
                  <span className="text-surface-charcoal/60 font-sans">Controller:</span>
                  <span className="text-surface-charcoal">{liveSeat.hardwareDeviceCode || 'ESP32-DEV-PROTOTYPE-01'}</span>
                </div>
                <div className="flex justify-between items-center font-mono">
                  <span className="text-surface-charcoal/60 font-sans">Sensor Input:</span>
                  <span className="font-semibold text-forest">{liveSeat.hardwarePin || (liveSeat.seatCode.endsWith('001') ? 'GPIO 14' : 'GPIO 27')}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-surface-charcoal/60">Mechanism:</span>
                  <span className="text-surface-charcoal">KW11-3Z Mechanical Microswitch</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-surface-charcoal/60">Telemetry State:</span>
                  <span className="text-surface-charcoal/70 italic font-mono text-[11px]">
                    {liveSeat.connectivity === 'DISCONNECTED' ? 'Standby / Awaiting Link' : 'Active Telemetry'}
                  </span>
                </div>
              </div>

              {/* Data Integrity Warning */}
              <div className="bg-surface-grey border border-surface-border rounded p-2.5 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-forest shrink-0 mt-0.5" />
                <div className="text-[11px] text-surface-charcoal/70 leading-relaxed">
                  <span className="font-semibold text-surface-charcoal block mb-0.5">Hardware Integrity Guard</span>
                  Manual simulation is structurally disabled. Occupancy state is strictly driven by the physical microswitch on the ESP32.
                </div>
              </div>

              {/* Disabled Simulation Button */}
              <button
                disabled
                className="w-full py-2 px-3 rounded text-xs font-medium bg-surface-grey text-surface-charcoal/40 border border-surface-border cursor-not-allowed flex items-center justify-center gap-1.5"
              >
                <Cpu className="w-3.5 h-3.5" />
                Simulation Locked (Hardware Monitored)
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="bg-surface-grey/50 rounded border border-surface-border p-2.5 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-surface-charcoal/60">Source Origin:</span>
                  <span className="font-semibold text-surface-charcoal">SYNTHETIC DEMO FEED</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-surface-charcoal/60">Sensor Model:</span>
                  <span className="text-surface-charcoal">Simulated Optical Sensor</span>
                </div>
                <div className="flex justify-between items-center font-mono">
                  <span className="text-surface-charcoal/60 font-sans">Simulated State:</span>
                  <span className={cn(
                    "font-semibold",
                    liveSeat.status === 'AVAILABLE' ? "text-forest" : "text-status-occupied"
                  )}>
                    {liveSeat.status}
                  </span>
                </div>
              </div>

              {/* Simulation Action Control */}
              <button
                onClick={() => simulateDemoSeatToggle(liveSeat.id)}
                className="w-full py-2 px-3 rounded text-xs font-semibold bg-white hover:bg-surface-grey text-forest border border-forest/30 shadow-xs hover:border-forest transition-colors flex items-center justify-center gap-2"
              >
                <RotateCw className="w-3.5 h-3.5 text-forest" />
                Simulate State Change [DEMO]
              </button>
              <p className="text-[10px] text-surface-charcoal/50 text-center leading-normal">
                Toggles between AVAILABLE and OCCUPIED for demonstration testing without affecting hardware streams.
              </p>
            </div>
          )}
        </div>

        {/* SECTION C: AUDIT TRAIL */}
        <div>
          <h4 className="text-[11px] font-semibold text-surface-charcoal/70 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-surface-charcoal/60" />
            Audit Information
          </h4>

          <div className="bg-surface-grey/50 rounded border border-surface-border p-2.5 space-y-1.5 text-[11px]">
            <div className="flex justify-between">
              <span className="text-surface-charcoal/60">Last State Event:</span>
              <span className="font-mono text-surface-charcoal/80 text-right">
                {liveSeat.lastStatusChange || 'System Initialization'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-surface-charcoal/60">User Assignment:</span>
              <span className="text-surface-charcoal/80">
                {liveSeat.allocatedStudentName || 'Unassigned (Open Seating)'}
              </span>
            </div>
          </div>
        </div>

      </div>

      {/* 3. PANEL FOOTER */}
      <div className="p-3 border-t border-surface-border bg-surface-grey/30 flex items-center justify-between text-[11px] text-surface-charcoal/60">
        <span className="font-mono">SILENTRA CAD ENGINE</span>
        <span className="font-semibold text-forest">v2.0 Configured Floor Plan</span>
      </div>
    </aside>
  );
};
