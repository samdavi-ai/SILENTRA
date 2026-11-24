/**
 * SILENTRA — Real-Time Streaming Frontend Contracts & Types
 */

export type RealtimeEventType =
  | 'seat.occupancy.changed'
  | 'seat.occupancy.snapshot'
  | 'device.availability.changed'
  | 'device.heartbeat.received'
  | 'device.status.changed'
  | 'gate.passage.recorded'
  | 'gate.headcount.updated'
  | 'acoustic.sample.received'
  | 'acoustic.zone.alert.changed'
  | 'alert.created'
  | 'alert.updated'
  | 'alert.acknowledged'
  | 'alert.resolved'
  | 'floor.status.updated'
  | 'zone.status.updated';

export interface RealtimeEventEnvelope<T = Record<string, unknown>> {
  event_id: string;
  event_type: RealtimeEventType;
  schema_version: string;
  entity_type: string;
  entity_id: string;
  occurred_at: string;
  payload: T;
  correlation_id?: string;
  data_origin: 'HARDWARE' | 'DEMO' | 'ESTIMATED' | 'DERIVED';
}

export interface SeatOccupancyChangedPayload {
  seat_id: string;
  seat_code: string;
  floor_id?: string;
  zone_id?: string;
  floor_number?: number;
  zone_code?: string;
  previous_status: string;
  new_status: string;
  is_occupied: boolean;
  changed_at: string;
  confidence: number;
  duration_seconds: number;
  source: string;
  device_code?: string;
}

export interface DeviceAvailabilityChangedPayload {
  device_code: string;
  previous_status: string;
  new_status: string;
  status_reason?: string;
  timestamp: string;
}

export interface DeviceHeartbeatPayload {
  device_code: string;
  wifi_rssi_dbm?: number;
  free_heap_bytes?: number;
  uptime_seconds?: number;
  battery_pct?: number;
  timestamp: string;
}

export interface GatePassageRecordedPayload {
  gate_id: string;
  floor_id: string;
  floor_number: number;
  direction: 'IN' | 'OUT';
  sensor_channel: string;
  timestamp: string;
}

export interface AcousticSampleReceivedPayload {
  zone_id: string;
  zone_code: string;
  floor_id?: string;
  device_code?: string;
  raw_amplitude?: number;
  peak_decibel?: number;
  is_verified_spl: boolean;
  calibration_status: string;
  sample_window_ms: number;
  timestamp: string;
}

export interface SubscriptionFilters {
  event_types?: RealtimeEventType[];
  floor_id?: string;
  zone_id?: string;
  seat_id?: string;
  device_code?: string;
  min_severity?: string;
}

export type RealtimeConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'RECONNECTING';
