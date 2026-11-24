/**
 * SILENTRA — Central Reactive State Management (Zustand)
 * 
 * STRICT DATA INTEGRITY:
 * - Operates in DEMO mode when no verified hardware connection exists.
 * - Hardware-bound seats cannot be modified through UI clicks; their state
 *   is strictly driven by verified physical sensor telemetry.
 * - Simulation controls only operate on demo seats.
 */

import { create } from 'zustand';
import { 
  Floor, 
  Zone, 
  Seat, 
  HardwareDevice, 
  RecentActivity, 
  KpiMetrics, 
  ViewMode, 
  SeatStatus,
  AppMode,
  OccupancyStatus
} from '../types';
import { 
  INITIAL_FLOORS, 
  INITIAL_ZONES, 
  INITIAL_SEATS, 
  PHYSICAL_DEVICES, 
  INITIAL_ACTIVITIES, 
  INITIAL_KPIS 
} from '../data/mockData';
import {
  RealtimeConnectionStatus,
  SeatOccupancyChangedPayload,
  SeatOccupancySnapshotPayload,
  DeviceAvailabilityChangedPayload,
  DeviceHeartbeatPayload,
  DeviceStatusChangedPayload,
  GatePassageRecordedPayload,
  GateHeadcountUpdatedPayload,
  AcousticSampleReceivedPayload,
  AcousticZoneAlertChangedPayload,
} from '../services/realtime/types';

interface LibraryState {
  // Operational Mode
  appMode: AppMode;
  
  // Navigation & Selection
  selectedFloorId: string;
  viewMode: ViewMode;
  filterStatus: 'ALL' | SeatStatus;
  selectedSeatId: string | null;
  hoveredSeatId: string | null;

  // Data Collections
  floors: Floor[];
  zones: Zone[];
  seats: Seat[];
  devices: HardwareDevice[];
  activities: RecentActivity[];
  kpis: KpiMetrics;

  // Connection State & Streaming Status
  isBrokerConnected: boolean;
  isEsp32Online: boolean;
  lastSyncTimestamp: string;
  streamingStatus: RealtimeConnectionStatus;
  activeStreamProtocol: 'WEBSOCKET' | 'SSE' | 'OFFLINE';
  lastEventId: string | null;

  // Actions
  setSelectedFloorId: (floorId: string) => void;
  setViewMode: (mode: ViewMode) => void;
  setFilterStatus: (status: 'ALL' | SeatStatus) => void;
  selectSeat: (seatId: string | null) => void;
  hoverSeat: (seatId: string | null) => void;
  simulateDemoSeatToggle: (seatId: string) => void;
  refreshData: () => void;

  // Real-Time Ingestion Actions
  setStreamingStatus: (status: RealtimeConnectionStatus, protocol?: 'WEBSOCKET' | 'SSE' | 'OFFLINE') => void;
  setLastEventId: (eventId: string | null) => void;
  updateSeatOccupancy: (payload: SeatOccupancyChangedPayload, eventId: string, dataOrigin: string) => void;
  applySeatOccupancySnapshot: (payload: SeatOccupancySnapshotPayload) => void;
  updateDeviceTelemetry: (
    payload: DeviceHeartbeatPayload | DeviceAvailabilityChangedPayload | DeviceStatusChangedPayload,
    eventType: string,
    eventId: string,
    dataOrigin: string
  ) => void;
  updateHeadcount: (payload: GateHeadcountUpdatedPayload) => void;
  recordGatePassage: (payload: GatePassageRecordedPayload, eventId: string, dataOrigin: string) => void;
  updateZoneAcoustics: (payload: AcousticSampleReceivedPayload | AcousticZoneAlertChangedPayload, dataOrigin: string) => void;
  reconcileSeatsAndKpis: (seats: Seat[], kpis?: Partial<KpiMetrics>) => void;
}

export const useLibraryStore = create<LibraryState>((set) => ({
  // When no verified hardware connection exists, defaults to DEMO mode
  appMode: 'DEMO',
  selectedFloorId: 'floor-1',
  viewMode: '2d',
  filterStatus: 'ALL',
  selectedSeatId: null,
  hoveredSeatId: null,

  floors: INITIAL_FLOORS,
  zones: INITIAL_ZONES,
  seats: INITIAL_SEATS,
  devices: PHYSICAL_DEVICES,
  activities: INITIAL_ACTIVITIES,
  kpis: INITIAL_KPIS,

  // Not connected until live hardware socket / MQTT is verified
  isBrokerConnected: false,
  isEsp32Online: false,
  lastSyncTimestamp: new Date().toLocaleTimeString(),
  streamingStatus: 'DISCONNECTED',
  activeStreamProtocol: 'OFFLINE',
  lastEventId: null,

  setSelectedFloorId: (floorId) => set({ selectedFloorId: floorId, selectedSeatId: null }),
  
  setViewMode: (viewMode) => set({ viewMode }),
  
  setFilterStatus: (filterStatus) => set({ filterStatus }),
  
  selectSeat: (seatId) => set({ selectedSeatId: seatId }),
  
  hoverSeat: (seatId) => set({ hoveredSeatId: seatId }),

  setStreamingStatus: (streamingStatus, protocol) => set((state) => ({
    streamingStatus,
    activeStreamProtocol: protocol ?? state.activeStreamProtocol,
    isBrokerConnected: streamingStatus === 'CONNECTED',
    lastSyncTimestamp: new Date().toLocaleTimeString(),
  })),

  setLastEventId: (lastEventId) => set({ lastEventId }),

  updateSeatOccupancy: (payload, eventId, dataOrigin) => set((state) => {
    const targetSeat = state.seats.find(
      (s) => s.id === payload.seat_id || s.seatCode === payload.seat_code
    );
    if (!targetSeat) return state;

    // Reject out-of-order or stale events
    if (targetSeat.lastStatusChange && payload.changed_at) {
      const currentTs = new Date(targetSeat.lastStatusChange).getTime();
      const eventTs = new Date(payload.changed_at).getTime();
      if (!isNaN(currentTs) && !isNaN(eventTs) && eventTs <= currentTs) {
        return state;
      }
    }

    const nextStatus: OccupancyStatus = payload.is_occupied
      ? 'OCCUPIED'
      : (payload.new_status === 'UNKNOWN' ? 'UNKNOWN' : 'AVAILABLE');
    const isNowOccupied = nextStatus === 'OCCUPIED';
    const isHardware = dataOrigin === 'HARDWARE' || payload.source === 'HARDWARE';

    const updatedSeats = state.seats.map((seat) => {
      if (seat.id === targetSeat.id) {
        return {
          ...seat,
          status: nextStatus,
          lastStatusChange: payload.changed_at || new Date().toISOString(),
          dataOrigin: (isHardware ? 'HARDWARE' : 'DEMO') as 'HARDWARE' | 'DEMO' | 'MANUAL',
          isMonitoredByHardware: isHardware,
          isSimulated: !isHardware,
        };
      }
      return seat;
    });

    const newOccupiedCount = updatedSeats.filter((s) => s.status === 'OCCUPIED').length;
    const newAvailableCount = updatedSeats.filter((s) => s.status === 'AVAILABLE').length;
    const newUnknownCount = updatedSeats.filter((s) => s.status === 'UNKNOWN').length;

    const newActivity: RecentActivity = {
      id: `act-${eventId || Date.now()}`,
      timestamp: 'Just now',
      type: isNowOccupied ? 'SEAT_OCCUPIED' : 'SEAT_VACATED',
      entityId: targetSeat.seatCode,
      description: `Seat ${targetSeat.seatCode} status updated to ${nextStatus} [${dataOrigin}]`,
      dataOrigin: (isHardware ? 'HARDWARE' : 'DEMO') as 'HARDWARE' | 'DEMO' | 'MANUAL',
    };

    return {
      seats: updatedSeats,
      activities: [newActivity, ...state.activities.slice(0, 19)],
      kpis: {
        ...state.kpis,
        occupiedSeats: newOccupiedCount,
        availableSeats: newAvailableCount,
        unknownSeats: newUnknownCount,
      },
      lastSyncTimestamp: new Date().toLocaleTimeString(),
      lastEventId: eventId || state.lastEventId,
    };
  }),

  applySeatOccupancySnapshot: (payload) => set((state) => {
    const seatMap = new Map(payload.seats.map((item) => [item.seat_code, item]));
    const updatedSeats = state.seats.map((seat) => {
      const snapItem = seatMap.get(seat.seatCode);
      if (!snapItem) return seat;

      // Prevent stale snapshot data from overwriting newer live seat telemetry
      if (snapItem.last_updated && seat.lastStatusChange) {
        const snapTime = new Date(snapItem.last_updated).getTime();
        const currentSeatTime = new Date(seat.lastStatusChange).getTime();
        if (!isNaN(snapTime) && !isNaN(currentSeatTime) && snapTime <= currentSeatTime) {
          return seat;
        }
      }

      const status: OccupancyStatus = snapItem.is_occupied
        ? 'OCCUPIED'
        : (snapItem.status === 'UNKNOWN' ? 'UNKNOWN' : 'AVAILABLE');
      return {
        ...seat,
        status,
        lastStatusChange: snapItem.last_updated || new Date().toISOString(),
        isMonitoredByHardware: snapItem.is_monitored_by_hardware,
        dataOrigin: (snapItem.data_origin === 'HARDWARE' ? 'HARDWARE' : 'DEMO') as 'HARDWARE' | 'DEMO' | 'MANUAL',
      };
    });

    return {
      seats: updatedSeats,
      kpis: {
        ...state.kpis,
        totalSeats: payload.total_seats || state.kpis.totalSeats,
        occupiedSeats: payload.occupied_seats ?? updatedSeats.filter((s) => s.status === 'OCCUPIED').length,
        availableSeats: payload.available_seats ?? updatedSeats.filter((s) => s.status === 'AVAILABLE').length,
      },
      lastSyncTimestamp: new Date().toLocaleTimeString(),
    };
  }),

  updateDeviceTelemetry: (payload, eventType, eventId, dataOrigin) => set((state) => {
    const devCode = payload.device_code;
    const device = state.devices.find((d) => d.deviceCode === devCode);
    if (!device) return state;

    // Timestamp ordering check
    if (payload.timestamp && device.lastSeenAt) {
      const currentTs = new Date(device.lastSeenAt).getTime();
      const eventTs = new Date(payload.timestamp).getTime();
      if (!isNaN(currentTs) && !isNaN(eventTs) && eventTs <= currentTs) {
        return state;
      }
    }

    // STRICT REPRODUCIBILITY & INVARIANCE:
    // ESP32-DEV-PROTOTYPE-01 must remain strictly OFFLINE / UNCOMMISSIONED
    // as no physical hardware is deployed or commissioned in this phase.
    const isPrototype = devCode === 'ESP32-DEV-PROTOTYPE-01';

    let nextStatus = device.status;
    let nextConnectionStatus = device.connectionStatus;
    let wifiRssi = device.wifiRssiDbm;
    let freeHeap = device.freeHeapBytes;
    let uptime = device.uptimeSeconds;

    if (isPrototype) {
      // Prototype device strictly remains offline
      nextStatus = 'OFFLINE';
      nextConnectionStatus = 'NOT_CONNECTED';
    } else {
      if (eventType === 'device.heartbeat.received') {
        const hb = payload as DeviceHeartbeatPayload;
        wifiRssi = hb.wifi_rssi_dbm ?? wifiRssi;
        freeHeap = hb.free_heap_bytes ?? freeHeap;
        uptime = hb.uptime_seconds ?? uptime;
        nextStatus = 'ONLINE';
        nextConnectionStatus = 'CONNECTED';
      } else if (eventType === 'device.availability.changed') {
        const ac = payload as DeviceAvailabilityChangedPayload;
        nextStatus = (ac.new_status === 'ONLINE' ? 'ONLINE' : 'OFFLINE') as 'ONLINE' | 'OFFLINE';
        nextConnectionStatus = nextStatus === 'ONLINE' ? 'CONNECTED' : 'NOT_CONNECTED';
      } else if (eventType === 'device.status.changed') {
        const sc = payload as DeviceStatusChangedPayload;
        nextStatus = (sc.new_status === 'ONLINE' ? 'ONLINE' : sc.new_status === 'DEGRADED' ? 'DEGRADED' : 'OFFLINE') as 'ONLINE' | 'OFFLINE' | 'DEGRADED';
        nextConnectionStatus = nextStatus === 'ONLINE' ? 'CONNECTED' : 'NOT_CONNECTED';
      }
    }

    const updatedDevices = state.devices.map((d) => {
      if (d.deviceCode === devCode) {
        return {
          ...d,
          status: nextStatus,
          connectionStatus: nextConnectionStatus,
          wifiRssiDbm: wifiRssi,
          freeHeapBytes: freeHeap,
          uptimeSeconds: uptime,
          lastSeenAt: payload.timestamp || new Date().toISOString(),
        };
      }
      return d;
    });

    const isAnyEsp32Online = updatedDevices.some(
      (d) => d.deviceCode !== 'ESP32-DEV-PROTOTYPE-01' && d.status === 'ONLINE'
    );

    const newActivity: RecentActivity = {
      id: `act-${eventId || Date.now()}`,
      timestamp: 'Just now',
      type: 'HEARTBEAT',
      entityId: devCode,
      description: `Device ${devCode} telemetry received: status=${nextStatus} [${dataOrigin}]`,
      dataOrigin: (dataOrigin === 'HARDWARE' ? 'HARDWARE' : 'DEMO') as 'HARDWARE' | 'DEMO' | 'MANUAL',
    };

    return {
      devices: updatedDevices,
      isEsp32Online: isAnyEsp32Online,
      activities: [newActivity, ...state.activities.slice(0, 19)],
      lastSyncTimestamp: new Date().toLocaleTimeString(),
      lastEventId: eventId || state.lastEventId,
    };
  }),

  updateHeadcount: (payload) => set((state) => {
    const updatedFloors = state.floors.map((fl) => {
      if (fl.id === payload.floor_id || fl.floorNumber === payload.floor_number) {
        return {
          ...fl,
          currentHeadcount: payload.current_occupancy,
        };
      }
      return fl;
    });

    return {
      floors: updatedFloors,
      kpis: {
        ...state.kpis,
        peopleInside: payload.current_occupancy,
      },
      lastSyncTimestamp: new Date().toLocaleTimeString(),
    };
  }),

  recordGatePassage: (payload, eventId, dataOrigin) => set((state) => {
    const newActivity: RecentActivity = {
      id: `act-${eventId || Date.now()}`,
      timestamp: 'Just now',
      type: payload.direction === 'IN' ? 'ENTRY' : 'EXIT',
      entityId: payload.gate_id,
      description: `Gate passage recorded: ${payload.direction} at Floor ${payload.floor_number} [${dataOrigin}]`,
      dataOrigin: (dataOrigin === 'HARDWARE' ? 'HARDWARE' : 'DEMO') as 'HARDWARE' | 'DEMO' | 'MANUAL',
    };

    return {
      activities: [newActivity, ...state.activities.slice(0, 19)],
      lastSyncTimestamp: new Date().toLocaleTimeString(),
      lastEventId: eventId || state.lastEventId,
    };
  }),

  updateZoneAcoustics: (payload, _dataOrigin) => set((state) => {
    const isSample = 'peak_decibel' in payload;
    const zoneId = payload.zone_id;
    const decibel = isSample ? (payload as AcousticSampleReceivedPayload).peak_decibel : undefined;
    const isVerifiedSpl = isSample ? (payload as AcousticSampleReceivedPayload).is_verified_spl : false;
    const alertLevel = !isSample ? (payload as AcousticZoneAlertChangedPayload).alert_level : undefined;

    const updatedZones = state.zones.map((zone) => {
      if (zone.id === zoneId || zone.zoneCode === payload.zone_code) {
        return {
          ...zone,
          currentDecibels: decibel !== undefined ? decibel : zone.currentDecibels,
          isNoiseEstimated: !isVerifiedSpl,
          isViolatingNoise: alertLevel ? alertLevel !== 'NORMAL' : zone.isViolatingNoise,
        };
      }
      return zone;
    });

    let noiseStatus = state.kpis.noiseStatus;
    if (alertLevel === 'CRITICAL') noiseStatus = 'CRITICAL';
    else if (alertLevel === 'WARNING') noiseStatus = 'ELEVATED';
    else if (alertLevel === 'NORMAL') noiseStatus = 'NORMAL';

    return {
      zones: updatedZones,
      kpis: {
        ...state.kpis,
        currentNoiseLevelDb: decibel !== undefined ? decibel : state.kpis.currentNoiseLevelDb,
        isNoiseEstimated: !isVerifiedSpl,
        noiseStatus,
      },
      lastSyncTimestamp: new Date().toLocaleTimeString(),
    };
  }),

  reconcileSeatsAndKpis: (seats, kpis) => set((state) => ({
    seats,
    kpis: kpis ? { ...state.kpis, ...kpis } : state.kpis,
    lastSyncTimestamp: new Date().toLocaleTimeString(),
  })),

  /**
   * Explicit simulation control for DEMO seats only.
   * Hardware-bound seats are strictly guarded and cannot be toggled manually.
   */
  simulateDemoSeatToggle: (seatId) => set((state) => {
    const targetSeat = state.seats.find((s) => s.id === seatId);
    if (!targetSeat) return state;

    // Strict guard: NEVER modify hardware-bound entities through UI simulation
    if (targetSeat.isMonitoredByHardware) {
      console.warn(`[SILENTRA Data Integrity] Seat ${targetSeat.seatCode} is hardware-bound. Manual simulation rejected.`);
      return state;
    }

    const nextStatus: SeatStatus = targetSeat.status === 'AVAILABLE' ? 'OCCUPIED' : 'AVAILABLE';
    const isNowOccupied = nextStatus === 'OCCUPIED';

    const updatedSeats = state.seats.map((seat) => {
      if (seat.id === seatId) {
        return {
          ...seat,
          status: nextStatus,
          lastStatusChange: new Date().toISOString(),
        };
      }
      return seat;
    });

    // Recompute seat KPIs (missing sensor data is UNKNOWN, never counted as available)
    const newOccupiedCount = updatedSeats.filter((s) => s.status === 'OCCUPIED').length;
    const newAvailableCount = updatedSeats.filter((s) => s.status === 'AVAILABLE').length;
    const newUnknownCount = updatedSeats.filter((s) => s.status === 'UNKNOWN').length;

    // Log explicit DEMO activity
    const newActivity: RecentActivity = {
      id: `act-${Date.now()}`,
      timestamp: 'Just now',
      type: isNowOccupied ? 'SEAT_OCCUPIED' : 'SEAT_VACATED',
      entityId: targetSeat.seatCode,
      description: `Simulated seat ${targetSeat.seatCode} state updated to ${nextStatus} [DEMO simulation]`,
      dataOrigin: 'DEMO',
    };

    return {
      seats: updatedSeats,
      activities: [newActivity, ...state.activities.slice(0, 19)],
      kpis: {
        ...state.kpis,
        occupiedSeats: newOccupiedCount,
        availableSeats: newAvailableCount,
        unknownSeats: newUnknownCount,
      },
      lastSyncTimestamp: new Date().toLocaleTimeString(),
    };
  }),

  refreshData: () => set((state) => ({
    lastSyncTimestamp: new Date().toLocaleTimeString(),
    activities: [
      {
        id: `act-${Date.now()}`,
        timestamp: 'Just now',
        type: 'HEARTBEAT',
        entityId: 'SYS-SYNC',
        description: 'Facility status refreshed [DEMO mode]',
        dataOrigin: 'DEMO',
      },
      ...state.activities.slice(0, 19),
    ],
  })),
}));
