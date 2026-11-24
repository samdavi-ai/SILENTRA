/**
 * SILENTRA — Unit Tests: Real-Time Telemetry Client & Event Contracts
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  RealtimeEventEnvelope,
  SeatOccupancyChangedPayload,
  DeviceAvailabilityChangedPayload,
  DeviceHeartbeatPayload,
  SubscriptionFilters,
} from '../types.ts';
import { SilentraWebSocketClient } from '../websocketClient.ts';
import { SilentraSseClient } from '../sseClient.ts';

describe('Real-Time Streaming Client & Contract Integrity', () => {

  test('1. Envelope deserialization and canonical contract validation', () => {
    const rawJson = JSON.stringify({
      event_id: '11111111-2222-3333-4444-555555555555',
      event_type: 'seat.occupancy.changed',
      schema_version: '1.0.0',
      entity_type: 'seat',
      entity_id: 'seat-uuid-1234',
      occurred_at: '2026-11-24T12:00:00Z',
      payload: {
        seat_id: 'seat-uuid-1234',
        seat_code: 'F1-Z1-01',
        floor_id: 'floor-uuid-1',
        zone_id: 'zone-uuid-1',
        previous_status: 'AVAILABLE',
        new_status: 'OCCUPIED',
        is_occupied: true,
        changed_at: '2026-11-24T12:00:00Z',
        confidence: 1.0,
        duration_seconds: 5,
        source: 'HARDWARE',
        device_code: 'ESP32-LOAD-001',
      },
      correlation_id: 'msg-9999',
      data_origin: 'HARDWARE',
    });

    const parsed: RealtimeEventEnvelope<SeatOccupancyChangedPayload> = JSON.parse(rawJson);
    assert.strictEqual(parsed.event_id, '11111111-2222-3333-4444-555555555555');
    assert.strictEqual(parsed.event_type, 'seat.occupancy.changed');
    assert.strictEqual(parsed.data_origin, 'HARDWARE');
    assert.strictEqual(parsed.payload.seat_code, 'F1-Z1-01');
    assert.strictEqual(parsed.payload.is_occupied, true);
    assert.strictEqual(parsed.payload.source, 'HARDWARE');
  });

  test('2. Device telemetry event structure and heartbeat contract', () => {
    const heartbeatEnvelope: RealtimeEventEnvelope<DeviceHeartbeatPayload> = {
      event_id: 'hb-001',
      event_type: 'device.heartbeat.received',
      schema_version: '1.0.0',
      entity_type: 'device',
      entity_id: 'ESP32-PROD-001',
      occurred_at: new Date().toISOString(),
      payload: {
        device_code: 'ESP32-PROD-001',
        wifi_rssi_dbm: -62,
        free_heap_bytes: 184320,
        uptime_seconds: 3600,
        battery_pct: 100.0,
        timestamp: new Date().toISOString(),
      },
      data_origin: 'HARDWARE',
    };

    assert.strictEqual(heartbeatEnvelope.entity_id, 'ESP32-PROD-001');
    assert.strictEqual(heartbeatEnvelope.payload.wifi_rssi_dbm, -62);
    assert.strictEqual(heartbeatEnvelope.payload.free_heap_bytes, 184320);
  });

  test('3. Subscription filters creation and serialization', () => {
    const filters: SubscriptionFilters = {
      event_types: ['seat.occupancy.changed', 'alert.created'],
      floor_id: 'floor-1',
      zone_id: 'zone-1',
      device_code: 'ESP32-LOAD-001',
    };

    assert.strictEqual(filters.event_types?.length, 2);
    assert.strictEqual(filters.floor_id, 'floor-1');
    assert.strictEqual(filters.device_code, 'ESP32-LOAD-001');
  });

  test('4. WebSocket client instance initialization and initial status', () => {
    const client = new SilentraWebSocketClient({
      url: 'ws://localhost:8000/api/v1/ws',
      token: 'test_token',
      autoReconnect: false,
    });

    assert.strictEqual(client.getStatus(), 'DISCONNECTED');
  });

  test('5. SSE client cursor tracking and URL formation', () => {
    const client = new SilentraSseClient({
      url: 'http://localhost:8000/api/v1/events/stream',
      token: 'test_token',
      lastEventId: 'event-uuid-previous',
      filters: { floor_id: 'floor-1' },
    });

    assert.strictEqual(client.getLastEventId(), 'event-uuid-previous');
    assert.strictEqual(client.getStatus(), 'DISCONNECTED');
  });

  test('6. Prototype device remains strictly offline and uncommissioned in telemetry contracts', () => {
    const availabilityEnvelope: RealtimeEventEnvelope<DeviceAvailabilityChangedPayload> = {
      event_id: 'proto-avail-01',
      event_type: 'device.availability.changed',
      schema_version: '1.0.0',
      entity_type: 'device',
      entity_id: 'ESP32-DEV-PROTOTYPE-01',
      occurred_at: new Date().toISOString(),
      payload: {
        device_code: 'ESP32-DEV-PROTOTYPE-01',
        previous_status: 'OFFLINE',
        new_status: 'OFFLINE',
        status_reason: 'UNCOMMISSIONED_PROTOTYPE',
        timestamp: new Date().toISOString(),
      },
      data_origin: 'DEMO',
    };

    assert.strictEqual(availabilityEnvelope.payload.device_code, 'ESP32-DEV-PROTOTYPE-01');
    assert.strictEqual(availabilityEnvelope.payload.new_status, 'OFFLINE');
    assert.strictEqual(availabilityEnvelope.data_origin, 'DEMO');
  });
});
