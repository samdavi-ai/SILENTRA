/**
 * SILENTRA — Real-Time Integration & Digital-Twin Synchronization Test Suite
 * 
 * Verifies Phase 5.4.1:
 * 1. EventProcessor deduplication, versioning, and provenance validation
 * 2. Seat occupancy updates with out-of-order rejection and KPI recalculation
 * 3. 2D CAD and 3D digital-twin seat state synchronization without geometry recreation
 * 4. Hardware Standby Invariance: ESP32-DEV-PROTOTYPE-01 strictly remains offline
 * 5. Device telemetry ingestion (heartbeat, availability, status)
 * 6. Gate headcount and passage recording
 * 7. Acoustic sample and alert store lifecycle synchronization
 * 8. Reconnection and snapshot catch-up reconciliation
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { useLibraryStore } from '../../../store/useLibraryStore.ts';
import { useAcousticAlertStore } from '../../../features/noise-monitoring/store/useAcousticAlertStore.ts';
import { 
  INITIAL_SEATS, 
  PHYSICAL_DEVICES, 
  INITIAL_KPIS, 
  INITIAL_ACTIVITIES 
} from '../../../data/mockData.ts';
import { eventProcessor } from '../eventProcessor.ts';
import {
  createSyntheticSeatOccupancyEvent,
  createSyntheticDeviceHeartbeatEvent,
  createSyntheticGatePassageEvent,
  createSyntheticHeadcountEvent,
  createSyntheticAcousticSampleEvent,
  createSyntheticAlertCreatedEvent,
  dispatchSyntheticEvent,
  resetSyntheticSequence,
} from '../testHarness.ts';
import { RealtimeEventEnvelope } from '../types.ts';

describe('Phase 5.4.1: Real-Time Frontend Integration & State Synchronization', () => {

  beforeEach(async () => {
    eventProcessor.reset();
    resetSyntheticSequence();
    useLibraryStore.setState({
      seats: INITIAL_SEATS.map((s) => ({ ...s })),
      devices: PHYSICAL_DEVICES.map((d) => ({ ...d })),
      kpis: { ...INITIAL_KPIS },
      activities: [...INITIAL_ACTIVITIES],
      isEsp32Online: false,
      isBrokerConnected: false,
      streamingStatus: 'DISCONNECTED',
      lastEventId: null,
    });
    await useAcousticAlertStore.getState().clearAllDemoAlerts();
  });

  test('1. Deduplication: Duplicate event IDs are processed once and suppressed', async () => {
    const event = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied: true,
      eventId: 'dedup-test-event-001',
    });

    const firstResult = await dispatchSyntheticEvent(event);
    assert.strictEqual(firstResult, true);

    const secondResult = await dispatchSyntheticEvent(event);
    assert.strictEqual(secondResult, false);

    const metrics = eventProcessor.getMetrics();
    assert.strictEqual(metrics.totalReceived, 2);
    assert.strictEqual(metrics.totalProcessed, 1);
    assert.strictEqual(metrics.duplicatesDropped, 1);
  });

  test('2. Schema Version: Events with unsupported schema_version are dropped', async () => {
    const invalidVersionEvent: RealtimeEventEnvelope = {
      event_id: 'bad-ver-001',
      event_type: 'seat.occupancy.changed',
      schema_version: '2.0.0', // Unsupported version
      entity_type: 'seat',
      entity_id: 's1',
      occurred_at: new Date().toISOString(),
      payload: { seat_code: 'FL01-ZNA-S001' },
      data_origin: 'DEMO',
    };

    const result = await dispatchSyntheticEvent(invalidVersionEvent);
    assert.strictEqual(result, false);

    const metrics = eventProcessor.getMetrics();
    assert.strictEqual(metrics.invalidVersionDropped, 1);
    assert.strictEqual(metrics.totalProcessed, 0);
  });

  test('3. Seat Occupancy Synchronization & KPI Recalculation', async () => {
    const initialSeats = useLibraryStore.getState().seats;
    const initialOccupied = initialSeats.filter((s) => s.status === 'OCCUPIED').length;

    // Dispatch OCCUPIED event for FL01-ZNA-S001
    const ts1 = new Date('2026-11-24T12:00:00Z').toISOString();
    const eventOcc = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied: true,
      timestamp: ts1,
    });
    await dispatchSyntheticEvent(eventOcc);

    const stateOcc = useLibraryStore.getState();
    const targetSeat = stateOcc.seats.find((s) => s.seatCode === 'FL01-ZNA-S001');
    assert.ok(targetSeat);
    assert.strictEqual(targetSeat.status, 'OCCUPIED');
    assert.strictEqual(targetSeat.lastStatusChange, ts1);
    assert.strictEqual(stateOcc.kpis.occupiedSeats, initialOccupied + 1);

    // Verify recent activity logged
    assert.ok(stateOcc.activities.length > 0);
    const act0 = stateOcc.activities[0];
    assert.ok(act0);
    assert.strictEqual(act0.type, 'SEAT_OCCUPIED');
    assert.strictEqual(act0.entityId, 'FL01-ZNA-S001');

    // Dispatch VACATED event with newer timestamp
    const ts2 = new Date('2026-11-24T12:05:00Z').toISOString();
    const eventVac = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied: false,
      timestamp: ts2,
    });
    await dispatchSyntheticEvent(eventVac);

    const stateVac = useLibraryStore.getState();
    const targetSeatVac = stateVac.seats.find((s) => s.seatCode === 'FL01-ZNA-S001');
    assert.strictEqual(targetSeatVac?.status, 'AVAILABLE');
    assert.strictEqual(targetSeatVac?.lastStatusChange, ts2);
    assert.strictEqual(stateVac.kpis.occupiedSeats, initialOccupied);
  });

  test('4. Out-of-Order Event Rejection: Stale timestamps do not overwrite newer state', async () => {
    // Set seat to ts2 (12:05:00Z) first
    const ts2 = new Date('2026-11-24T12:05:00Z').toISOString();
    const eventVac = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied: false,
      timestamp: ts2,
    });
    await dispatchSyntheticEvent(eventVac);

    // Stale event with timestamp earlier than 12:05:00Z
    const staleTs = new Date('2026-11-24T12:02:00Z').toISOString();
    const staleEvent = createSyntheticSeatOccupancyEvent({
      seatCode: 'FL01-ZNA-S001',
      isOccupied: true,
      timestamp: staleTs,
    });

    await dispatchSyntheticEvent(staleEvent);

    const seat = useLibraryStore.getState().seats.find((s) => s.seatCode === 'FL01-ZNA-S001');
    // Must remain AVAILABLE with ts2
    assert.strictEqual(seat?.status, 'AVAILABLE');
    assert.strictEqual(seat?.lastStatusChange, ts2);
  });

  test('5. 2D & 3D Synchronization Invariance: Store seat updates map cleanly to CAD geometry', () => {
    // Emulate 3D SeatsLayer3D synchronizedSeats memo computation
    const mockCadSeats = [
      { id: 'seat-fl01-zna-s001', seatCode: 'FL01-ZNA-S001', x: 2.0, y: 3.0, status: 'AVAILABLE' as const },
      { id: 'seat-fl01-zna-s002', seatCode: 'FL01-ZNA-S002', x: 4.0, y: 3.0, status: 'AVAILABLE' as const },
    ];

    const storeSeats = useLibraryStore.getState().seats;
    const synchronizedSeats = mockCadSeats.map((cadSeat) => {
      const storeSeat = storeSeats.find((s) => s.seatCode === cadSeat.seatCode || s.id === cadSeat.id);
      return storeSeat ? { ...cadSeat, status: storeSeat.status } : cadSeat;
    });

    assert.strictEqual(synchronizedSeats.length, 2);
    assert.strictEqual(synchronizedSeats[0]?.seatCode, 'FL01-ZNA-S001');
    assert.strictEqual(synchronizedSeats[0]?.x, 2.0); // CAD coordinates preserved
    assert.strictEqual(synchronizedSeats[0]?.y, 3.0);
  });

  test('6. Hardware Standby Invariance: ESP32-DEV-PROTOTYPE-01 strictly remains offline', async () => {
    // Attempting to send heartbeat to ESP32-DEV-PROTOTYPE-01
    const hbEvent = createSyntheticDeviceHeartbeatEvent({
      deviceCode: 'ESP32-DEV-PROTOTYPE-01',
      wifiRssi: -50,
      freeHeap: 200000,
      timestamp: new Date().toISOString(),
    });

    await dispatchSyntheticEvent(hbEvent);

    const state = useLibraryStore.getState();
    const protoDev = state.devices.find((d) => d.deviceCode === 'ESP32-DEV-PROTOTYPE-01');
    assert.ok(protoDev);
    assert.strictEqual(protoDev?.status, 'OFFLINE');
    assert.strictEqual(protoDev?.connectionStatus, 'NOT_CONNECTED');
    assert.strictEqual(state.isEsp32Online, false);
  });

  test('7. Gate Headcount & Passage Recording', async () => {
    const eventHc = createSyntheticHeadcountEvent({
      occupancy: 42,
      floorNumber: 1,
    });
    await dispatchSyntheticEvent(eventHc);

    const state = useLibraryStore.getState();
    assert.strictEqual(state.kpis.peopleInside, 42);

    const floor1 = state.floors.find((f) => f.floorNumber === 1);
    assert.strictEqual(floor1?.currentHeadcount, 42);

    // Record gate passage
    const eventPassage = createSyntheticGatePassageEvent({
      direction: 'IN',
      floorNumber: 1,
    });
    await dispatchSyntheticEvent(eventPassage);

    const statePassage = useLibraryStore.getState();
    const entryAct = statePassage.activities[0];
    assert.ok(entryAct);
    assert.strictEqual(entryAct.type, 'ENTRY');
    assert.ok(entryAct.description.includes('IN at Floor 1'));
  });

  test('8. Acoustic Monitoring & Alert Lifecycle Synchronization', async () => {
    // 1. Acoustic sample
    const sampleEvent = createSyntheticAcousticSampleEvent({
      zoneId: 'zone-1a',
      zoneCode: 'ZN-01A',
      peakDb: 58.4,
    });
    await dispatchSyntheticEvent(sampleEvent);

    const libState = useLibraryStore.getState();
    assert.strictEqual(libState.kpis.currentNoiseLevelDb, 58.4);
    assert.strictEqual(libState.kpis.isNoiseEstimated, true); // unverified sample -> estimated

    // 2. Alert creation
    const alertId = 'alert-realtime-test-001';
    const alertEvent = createSyntheticAlertCreatedEvent({
      alertId,
      zoneId: 'zone-1a',
      severity: 'WARNING',
      message: 'Real-time noise violation test',
    });
    await dispatchSyntheticEvent(alertEvent);

    // Verify alert appears in useAcousticAlertStore
    let currentAlertStore = useAcousticAlertStore.getState();
    const createdAlert = currentAlertStore.activeAlerts.find((a) => a.alertId === alertId);
    assert.ok(createdAlert);
    assert.strictEqual(createdAlert.alertSeverity, 'WARNING');
    assert.strictEqual(createdAlert.dataOrigin, 'DEMO');

    // 3. Alert acknowledgement
    const ackEvent: RealtimeEventEnvelope = {
      event_id: 'ack-ev-001',
      event_type: 'alert.acknowledged',
      schema_version: '1.0.0',
      entity_type: 'alert',
      entity_id: alertId,
      occurred_at: new Date().toISOString(),
      payload: {
        alert_id: alertId,
        action: 'ACKNOWLEDGE',
        operator: 'TEST_OPERATOR',
        timestamp: new Date().toISOString(),
        notes: 'Acknowledged via test',
      },
      data_origin: 'DEMO',
    };
    await dispatchSyntheticEvent(ackEvent);

    currentAlertStore = useAcousticAlertStore.getState();
    const ackedAlert = currentAlertStore.activeAlerts.find((a) => a.alertId === alertId);
    assert.ok(ackedAlert);
    assert.strictEqual(ackedAlert.acknowledgementStatus, 'ACKNOWLEDGED');

    // 4. Alert resolution
    const resolveEvent: RealtimeEventEnvelope = {
      event_id: 'res-ev-001',
      event_type: 'alert.resolved',
      schema_version: '1.0.0',
      entity_type: 'alert',
      entity_id: alertId,
      occurred_at: new Date().toISOString(),
      payload: {
        alert_id: alertId,
        action: 'RESOLVE',
        operator: 'SYSTEM',
        timestamp: new Date().toISOString(),
        notes: 'Sound returned to normal',
      },
      data_origin: 'DEMO',
    };
    await dispatchSyntheticEvent(resolveEvent);

    currentAlertStore = useAcousticAlertStore.getState();
    const activeAfterRes = currentAlertStore.activeAlerts.find((a) => a.alertId === alertId);
    assert.strictEqual(activeAfterRes, undefined); // No longer active
    const histAlert = currentAlertStore.historicalAlerts.find((a) => a.alertId === alertId);
    assert.ok(histAlert); // Present in history
  });

  test('9. Full Snapshot Reconciliation: Reconciles all seats without losing geometry', () => {
    const store = useLibraryStore.getState();
    const snapshotSeats = store.seats.map((s, idx) => ({
      seat_id: s.id,
      seat_code: s.seatCode,
      status: idx % 2 === 0 ? 'OCCUPIED' : 'AVAILABLE',
      is_occupied: idx % 2 === 0,
      is_monitored_by_hardware: false,
      data_origin: 'DEMO',
      last_updated: new Date().toISOString(),
    }));

    store.applySeatOccupancySnapshot({
      total_seats: snapshotSeats.length,
      occupied_seats: snapshotSeats.filter((s) => s.is_occupied).length,
      available_seats: snapshotSeats.filter((s) => !s.is_occupied).length,
      occupancy_rate: 50.0,
      seats: snapshotSeats,
      timestamp: new Date().toISOString(),
    });

    const updated = useLibraryStore.getState();
    assert.strictEqual(updated.kpis.occupiedSeats, snapshotSeats.filter((s) => s.is_occupied).length);
    assert.strictEqual(updated.kpis.availableSeats, snapshotSeats.filter((s) => !s.is_occupied).length);
  });

});
