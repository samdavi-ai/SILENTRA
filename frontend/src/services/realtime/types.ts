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
  | 'zone.status.updated'
  | 'control.resync_required';

export interface RealtimeEventEnvelope<T = any> {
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

export interface SeatSnapshotItem {
  seat_id: string;
  seat_code: string;
  status: string;
  is_occupied: boolean;
  is_monitored_by_hardware: boolean;
  data_origin: string;
  last_updated?: string;
}

export interface SeatOccupancySnapshotPayload {
  floor_id?: string;
  zone_id?: string;
  total_seats: number;
  occupied_seats: number;
  available_seats: number;
  occupancy_rate: number;
  seats: SeatSnapshotItem[];
  timestamp: string;
}

export interface DeviceStatusChangedPayload {
  device_code: string;
  previous_status: string;
  new_status: string;
  severity: string;
  error_code?: string;
  message?: string;
  timestamp: string;
}

export interface GateHeadcountUpdatedPayload {
  floor_id: string;
  floor_number: number;
  current_occupancy: number;
  net_entries: number;
  net_exits: number;
  timestamp: string;
}

export interface AcousticZoneAlertChangedPayload {
  zone_id: string;
  zone_code: string;
  alert_level: 'NORMAL' | 'WARNING' | 'CRITICAL';
  trigger_value?: number;
  threshold_value?: number;
  timestamp: string;
}

export interface AlertCreatedPayload {
  alert_id: string;
  alert_type: string;
  severity: string;
  status: string;
  zone_id?: string;
  seat_id?: string;
  device_id?: string;
  message: string;
  created_at: string;
}

export interface AlertUpdatedPayload {
  alert_id: string;
  status: string;
  updated_at: string;
  details?: string;
}

export interface AlertTransitionPayload {
  alert_id: string;
  action: 'ACKNOWLEDGE' | 'RESOLVE';
  operator: string;
  timestamp: string;
  notes?: string;
}

export interface FloorStatusUpdatedPayload {
  floor_id: string;
  floor_number: number;
  total_capacity: number;
  current_occupancy: number;
  occupancy_rate: number;
  timestamp: string;
}

export interface ZoneStatusUpdatedPayload {
  zone_id: string;
  zone_code: string;
  floor_id: string;
  current_occupancy: number;
  capacity: number;
  noise_level_status: string;
  timestamp: string;
}

export type RealtimeConnectionStatus =
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'RECONNECTING'
  | 'RESYNCHRONIZING'
  | 'DEGRADED'
  | 'AUTH_REQUIRED';
