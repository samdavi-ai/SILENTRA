/**
 * SILENTRA — Synthetic Real-Time Telemetry Test Harness
 * 
 * Strict Domain & Physical Boundary:
 * - Physical ESP32 hardware is not commissioned or connected in this phase.
 * - All generated events are explicitly tagged with data_origin: 'DEMO'.
 * - Never claims physical hardware origin or verified dB SPL.
 * - Used for integration testing, demo simulations, and automated contract verification.
 */
import {
  RealtimeEventEnvelope,
  SeatOccupancyChangedPayload,
  DeviceHeartbeatPayload,
  GatePassageRecordedPayload,
  GateHeadcountUpdatedPayload,
  AcousticSampleReceivedPayload,
  AlertCreatedPayload,
} from './types';
import { eventProcessor } from './eventProcessor';

let syntheticSequence = 1;

export function generateSyntheticEventId(): string {
  const seq = syntheticSequence++;
  return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
}

export function resetSyntheticSequence(): void {
  syntheticSequence = 1;
}

export function createSyntheticSeatOccupancyEvent(params: {
  seatId?: string;
  seatCode: string;
  isOccupied: boolean;
  dataOrigin?: 'DEMO' | 'HARDWARE';
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<SeatOccupancyChangedPayload> {
  const now = params.timestamp || new Date().toISOString();
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'seat.occupancy.changed',
    schema_version: '1.0.0',
    entity_type: 'seat',
    entity_id: params.seatId || `seat-${params.seatCode}`,
    occurred_at: now,
    data_origin: params.dataOrigin || 'DEMO',
    payload: {
      seat_id: params.seatId || `seat-${params.seatCode}`,
      seat_code: params.seatCode,
      floor_number: 1,
      zone_code: 'ZN-01A',
      previous_status: params.isOccupied ? 'AVAILABLE' : 'OCCUPIED',
      new_status: params.isOccupied ? 'OCCUPIED' : 'AVAILABLE',
      is_occupied: params.isOccupied,
      changed_at: now,
      confidence: 1.0,
      duration_seconds: 12,
      source: params.dataOrigin || 'DEMO',
    },
  };
}

export function createSyntheticDeviceHeartbeatEvent(params: {
  deviceCode?: string;
  wifiRssi?: number;
  freeHeap?: number;
  uptime?: number;
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<DeviceHeartbeatPayload> {
  const now = params.timestamp || new Date().toISOString();
  const code = params.deviceCode || 'ESP32-DEMO-TEST';
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'device.heartbeat.received',
    schema_version: '1.0.0',
    entity_type: 'device',
    entity_id: code,
    occurred_at: now,
    data_origin: 'DEMO',
    payload: {
      device_code: code,
      wifi_rssi_dbm: params.wifiRssi ?? -65,
      free_heap_bytes: params.freeHeap ?? 192000,
      uptime_seconds: params.uptime ?? 7200,
      battery_pct: 100,
      timestamp: now,
    },
  };
}

export function createSyntheticGatePassageEvent(params: {
  gateId?: string;
  direction: 'IN' | 'OUT';
  floorNumber?: number;
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<GatePassageRecordedPayload> {
  const now = params.timestamp || new Date().toISOString();
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'gate.passage.recorded',
    schema_version: '1.0.0',
    entity_type: 'gate',
    entity_id: params.gateId || 'FL01-GATE-MAIN',
    occurred_at: now,
    data_origin: 'DEMO',
    payload: {
      gate_id: params.gateId || 'FL01-GATE-MAIN',
      floor_id: 'floor-1',
      floor_number: params.floorNumber ?? 1,
      direction: params.direction,
      sensor_channel: 'IR_BEAM_01',
      timestamp: now,
    },
  };
}

export function createSyntheticHeadcountEvent(params: {
  occupancy: number;
  floorNumber?: number;
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<GateHeadcountUpdatedPayload> {
  const now = params.timestamp || new Date().toISOString();
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'gate.headcount.updated',
    schema_version: '1.0.0',
    entity_type: 'gate',
    entity_id: 'FL01-GATE-MAIN',
    occurred_at: now,
    data_origin: 'DERIVED',
    payload: {
      floor_id: 'floor-1',
      floor_number: params.floorNumber ?? 1,
      current_occupancy: params.occupancy,
      net_entries: params.occupancy + 10,
      net_exits: 10,
      timestamp: now,
    },
  };
}

export function createSyntheticAcousticSampleEvent(params: {
  zoneId: string;
  zoneCode: string;
  peakDb: number;
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<AcousticSampleReceivedPayload> {
  const now = params.timestamp || new Date().toISOString();
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'acoustic.sample.received',
    schema_version: '1.0.0',
    entity_type: 'acoustic_sample',
    entity_id: `sample-${params.zoneId}-${Date.now()}`,
    occurred_at: now,
    data_origin: 'DEMO',
    payload: {
      zone_id: params.zoneId,
      zone_code: params.zoneCode,
      peak_decibel: params.peakDb,
      is_verified_spl: false,
      calibration_status: 'SYNTHETIC',
      sample_window_ms: 1000,
      timestamp: now,
    },
  };
}

export function createSyntheticAlertCreatedEvent(params: {
  alertId: string;
  zoneId?: string;
  severity: 'WARNING' | 'CRITICAL';
  message?: string;
  timestamp?: string;
  eventId?: string;
}): RealtimeEventEnvelope<AlertCreatedPayload> {
  const now = params.timestamp || new Date().toISOString();
  return {
    event_id: params.eventId || generateSyntheticEventId(),
    event_type: 'alert.created',
    schema_version: '1.0.0',
    entity_type: 'alert',
    entity_id: params.alertId,
    occurred_at: now,
    data_origin: 'DEMO',
    payload: {
      alert_id: params.alertId,
      alert_type: 'NOISE_VIOLATION',
      severity: params.severity,
      status: params.severity,
      zone_id: params.zoneId || 'zone-1a',
      message: params.message || `Synthetic ${params.severity} noise violation alert`,
      created_at: now,
    },
  };
}

export async function dispatchSyntheticEvent(envelope: RealtimeEventEnvelope): Promise<boolean> {
  return await eventProcessor.processEvent(envelope);
}

export async function simulateDemoTelemetryBurst(totalCycles = 5): Promise<void> {
  for (let i = 0; i < totalCycles; i++) {
    const isOccupied = i % 2 === 0;
    const seatEvent = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied,
      timestamp: new Date(Date.now() + i * 1000).toISOString(),
    });
    await dispatchSyntheticEvent(seatEvent);
  }
}
