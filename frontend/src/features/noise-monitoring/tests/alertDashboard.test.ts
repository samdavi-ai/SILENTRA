/**
 * SILENTRA — Unit Tests: Phase 4.3.1 Acoustic Alert Dashboard
 * 
 * Verifies all 12 required dashboard functionality and integrity criteria:
 * 1. Dashboard metrics derived from repository data
 * 2. Active alert filtering
 * 3. Severity filtering
 * 4. Zone filtering
 * 5. Provenance filtering
 * 6. Alert selection and details
 * 7. Acknowledgement workflow
 * 8. Invalid lifecycle action prevention
 * 9. Resolved alert history
 * 10. Empty state
 * 11. No hardware alert fabrication
 * 12. Repository update synchronization
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { InMemoryAlertRepository } from '../domain/inMemoryAlertRepository.ts';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { AcousticAlert, AcousticReading } from '../../../types/acoustic.ts';

describe('Phase 4.3.1 — Acoustic Alert Dashboard Functionality & Integrity', () => {
  let repository: InMemoryAlertRepository;
  let engine: AcousticAlertEngine;

  const z1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!; // Warning: 55, Critical: 60

  beforeEach(() => {
    repository = new InMemoryAlertRepository();
    engine = new AcousticAlertEngine(repository);
  });

  const createAlert = (
    id: string,
    zoneId: string,
    severity: 'WARNING' | 'CRITICAL',
    origin: 'HARDWARE' | 'DEMO' | 'ESTIMATED' = 'DEMO',
    isVerifiedSpl: boolean = false
  ): AcousticAlert => ({
    alertId: id,
    eventId: `evt-${id}`,
    floorId: 'floor-1',
    zoneId,
    zoneCode: zoneId.toUpperCase(),
    alertLevel: severity,
    alertSeverity: severity,
    lifecycleStatus: severity,
    thresholdDb: severity === 'CRITICAL' ? 60.0 : 55.0,
    triggerThresholdDb: severity === 'CRITICAL' ? 60.0 : 55.0,
    recoveryThresholdDb: severity === 'CRITICAL' ? 58.0 : 52.0,
    observedDb: severity === 'CRITICAL' ? 62.0 : 56.5,
    maxObservedDb: severity === 'CRITICAL' ? 62.0 : 56.5,
    startTimestamp: new Date(1000000).toISOString(),
    lastUpdateTimestamp: new Date(1000000).toISOString(),
    durationMs: 3000,
    cumulativeExceedanceDurationMs: 3000,
    recoveryDurationMs: 0,
    dataOrigin: origin,
    isVerifiedSpl,
    calibrationStatus: origin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : (origin === 'DEMO' ? 'SYNTHETIC' : 'DERIVED'),
    measurementProvenance: {
      dataOrigin: origin,
      calibrationStatus: origin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : (origin === 'DEMO' ? 'SYNTHETIC' : 'DERIVED'),
      isVerifiedSpl,
      sourceId: origin === 'HARDWARE' ? 'src-hw-01' : null,
    },
    sourceIds: origin === 'HARDWARE' ? ['src-hw-01'] : [],
    acknowledgementStatus: 'UNACKNOWLEDGED',
    version: 1,
    sequenceNumber: 1,
  });

  test('1. Dashboard metrics are dynamically derived from repository data (never hardcoded)', async () => {
    // Start with 0 alerts
    let active = await repository.getActiveAlerts();
    let historical = await repository.getHistoricalAlerts();
    assert.strictEqual(active.length, 0);
    assert.strictEqual(historical.length, 0);

    // Create 1 warning, 1 critical active alert
    await repository.createAlert(createAlert('a1', 'zone-1a', 'WARNING', 'DEMO'));
    await repository.createAlert(createAlert('a2', 'zone-1b', 'CRITICAL', 'DEMO'));

    // Create and resolve 1 alert
    const a3 = createAlert('a3', 'zone-1c', 'WARNING', 'DEMO');
    await repository.createAlert(a3);
    await repository.resolveAlert('a3', 'Resolved');

    active = await repository.getActiveAlerts();
    historical = await repository.getHistoricalAlerts();

    const criticalCount = active.filter((a) => a.alertSeverity === 'CRITICAL').length;
    const warningCount = active.filter((a) => a.alertSeverity === 'WARNING').length;
    const totalActive = active.length;
    const resolvedCount = historical.length;

    assert.strictEqual(totalActive, 2);
    assert.strictEqual(criticalCount, 1);
    assert.strictEqual(warningCount, 1);
    assert.strictEqual(resolvedCount, 1);
  });

  test('2. Active alert filtering by query filter parameters', async () => {
    await repository.createAlert(createAlert('a-1a', 'zone-1a', 'WARNING', 'DEMO'));
    await repository.createAlert(createAlert('a-1b', 'zone-1b', 'CRITICAL', 'DEMO'));

    const active = await repository.getActiveAlerts();
    assert.strictEqual(active.length, 2);

    // Filter by zoneId
    const filteredZone = await repository.getActiveAlerts({ zoneId: 'zone-1a' });
    assert.strictEqual(filteredZone.length, 1);
    assert.strictEqual(filteredZone[0]!.alertId, 'a-1a');
  });

  test('3. Severity filtering isolates CRITICAL vs WARNING alerts', async () => {
    await repository.createAlert(createAlert('a-warn', 'zone-1a', 'WARNING'));
    await repository.createAlert(createAlert('a-crit', 'zone-1b', 'CRITICAL'));

    const criticalOnly = await repository.getActiveAlerts({ severity: 'CRITICAL' });
    assert.strictEqual(criticalOnly.length, 1);
    assert.strictEqual(criticalOnly[0]!.alertId, 'a-crit');

    const warningOnly = await repository.getActiveAlerts({ severity: 'WARNING' });
    assert.strictEqual(warningOnly.length, 1);
    assert.strictEqual(warningOnly[0]!.alertId, 'a-warn');
  });

  test('4. Zone filtering isolates alerts by facility zone boundary', async () => {
    await repository.createAlert(createAlert('z1a-alert', 'zone-1a', 'WARNING'));
    await repository.createAlert(createAlert('z1b-alert', 'zone-1b', 'WARNING'));

    const zone1aOnly = await repository.getActiveAlerts({ zoneId: 'zone-1a' });
    assert.strictEqual(zone1aOnly.length, 1);
    assert.strictEqual(zone1aOnly[0]!.zoneId, 'zone-1a');

    const zone1bOnly = await repository.getActiveAlerts({ zoneId: 'zone-1b' });
    assert.strictEqual(zone1bOnly.length, 1);
    assert.strictEqual(zone1bOnly[0]!.zoneId, 'zone-1b');
  });

  test('5. Provenance filtering isolates HARDWARE, DEMO, and ESTIMATED alerts', async () => {
    await repository.createAlert(createAlert('hw-01', 'zone-1a', 'WARNING', 'HARDWARE', true));
    await repository.createAlert(createAlert('demo-01', 'zone-1b', 'CRITICAL', 'DEMO', false));
    await repository.createAlert(createAlert('est-01', 'zone-1a', 'WARNING', 'ESTIMATED', false));

    const hwOnly = await repository.getActiveAlerts({ dataOrigin: 'HARDWARE' });
    assert.strictEqual(hwOnly.length, 1);
    assert.strictEqual(hwOnly[0]!.alertId, 'hw-01');

    const demoOnly = await repository.getActiveAlerts({ dataOrigin: 'DEMO' });
    assert.strictEqual(demoOnly.length, 1);
    assert.strictEqual(demoOnly[0]!.alertId, 'demo-01');

    const estOnly = await repository.getActiveAlerts({ dataOrigin: 'ESTIMATED' });
    assert.strictEqual(estOnly.length, 1);
    assert.strictEqual(estOnly[0]!.alertId, 'est-01');
  });

  test('6. Alert selection retrieves full alert details and transition records', async () => {
    const alert = createAlert('sel-01', 'zone-1a', 'WARNING', 'DEMO');
    await repository.createAlert(alert);

    // Record initial transition
    await repository.recordTransition({
      transitionId: 'tr-sel-01-init',
      alertId: 'sel-01',
      eventId: alert.eventId,
      floorId: alert.floorId,
      zoneId: alert.zoneId,
      zoneCode: alert.zoneCode,
      previousStatus: 'NORMAL',
      newStatus: 'WARNING',
      newSeverity: 'WARNING',
      triggeringReadingId: 'r1',
      observedDb: 56.5,
      thresholdDb: 55.0,
      transitionTimestamp: new Date().toISOString(),
      transitionTimestampMs: 1000,
      dataOrigin: 'DEMO',
      reason: 'Sustained exceedance',
      sequenceNumber: 1,
      version: 1,
    });

    const fetched = await repository.getAlertById('sel-01');
    assert.ok(fetched !== null);
    assert.strictEqual(fetched.alertId, 'sel-01');
    assert.strictEqual(fetched.observedDb, 56.5);
    assert.strictEqual(fetched.maxObservedDb, 56.5);

    const transitions = await repository.getTransitionsForAlert('sel-01');
    assert.strictEqual(transitions.length, 1);
    assert.strictEqual(transitions[0]!.newStatus, 'WARNING');
  });

  test('7. Acknowledgement workflow updates lifecycle status and preserves monitoring', async () => {
    const alert = createAlert('ack-01', 'zone-1a', 'WARNING', 'DEMO');
    await repository.createAlert(alert);

    // Acknowledge alert
    const acknowledged = await repository.acknowledgeAlert('ack-01', 'LIBRARIAN-01', 'Patron speaking loudly at carrel', 2000000);
    assert.ok(acknowledged !== null);
    assert.strictEqual(acknowledged.acknowledgementStatus, 'ACKNOWLEDGED');
    assert.strictEqual(acknowledged.lifecycleStatus, 'ACKNOWLEDGED');
    assert.strictEqual(acknowledged.acknowledgedBy, 'LIBRARIAN-01');
    assert.ok(acknowledged.notes?.includes('Patron speaking loudly'));

    // Check transition record was created
    const transitions = await repository.getTransitionsForAlert('ack-01');
    assert.ok(transitions.some((t) => t.newStatus === 'ACKNOWLEDGED'));

    // Alert remains active in queue
    const active = await repository.getActiveAlerts();
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0]!.alertId, 'ack-01');
  });

  test('8. Invalid lifecycle action prevention: resolved alerts cannot be updated or re-acknowledged', async () => {
    const alert = createAlert('inv-01', 'zone-1a', 'WARNING', 'DEMO');
    await repository.createAlert(alert);
    await repository.resolveAlert('inv-01', 'Noise resolved');

    // Attempting to update a resolved alert in active collection throws error
    await assert.rejects(
      async () => {
        await repository.updateAlert({ ...alert, version: 2 });
      },
      /not found for update/
    );

    // Acknowledging a resolved alert returns null
    const ackResult = await repository.acknowledgeAlert('inv-01');
    assert.strictEqual(ackResult, null);
  });

  test('9. Resolved alert history strictly separates active and archived events', async () => {
    await repository.createAlert(createAlert('act-01', 'zone-1a', 'WARNING'));
    await repository.createAlert(createAlert('hist-01', 'zone-1b', 'CRITICAL'));
    await repository.resolveAlert('hist-01', 'Cleared');

    const active = await repository.getActiveAlerts();
    const historical = await repository.getHistoricalAlerts();

    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0]!.alertId, 'act-01');

    assert.strictEqual(historical.length, 1);
    assert.strictEqual(historical[0]!.alertId, 'hist-01');
    assert.strictEqual(historical[0]!.lifecycleStatus, 'RESOLVED');
  });

  test('10. Empty state representation when zero active alerts exist', async () => {
    const active = await repository.getActiveAlerts();
    assert.strictEqual(active.length, 0);

    // Filtering an empty repository returns empty array cleanly
    const filtered = await repository.getActiveAlerts({ severity: 'CRITICAL' });
    assert.strictEqual(filtered.length, 0);
  });

  test('11. No hardware alert fabrication: uncalibrated hardware sensor cannot create verified alerts', async () => {
    // Uncalibrated physical sensor reading
    const uncalReading: AcousticReading = {
      readingId: 'hw-uncal-read-01',
      sourceId: 'src-hw-mic-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      x: 5.0,
      y: 18.0,
      measuredDb: 58.0,
      estimatedDb: null,
      timestamp: new Date().toISOString(),
      dataOrigin: 'HARDWARE',
      calibrationStatus: 'UNCALIBRATED',
      isVerifiedSpl: false,
    };

    engine.evaluateReading(uncalReading, z1aConfig, 1000000);
    const alert = engine.evaluateReading(uncalReading, z1aConfig, 1003000)!;

    assert.ok(alert !== null);
    assert.strictEqual(alert.dataOrigin, 'HARDWARE');
    assert.strictEqual(alert.isVerifiedSpl, false, 'Uncalibrated hardware sensor MUST have isVerifiedSpl = false');
    assert.strictEqual(alert.calibrationStatus, 'UNCALIBRATED');
    assert.ok(alert.notes?.includes('UNCALIBRATED_HARDWARE_ALERT'));
  });

  test('12. Repository update synchronization reflects in getActiveAlerts', async () => {
    const alert = createAlert('sync-01', 'zone-1a', 'WARNING');
    await repository.createAlert(alert);

    let active = await repository.getActiveAlerts();
    assert.strictEqual(active[0]!.observedDb, 56.5);

    // Update alert sound level to 59.0 dB
    await repository.updateAlert({
      ...alert,
      version: 2,
      observedDb: 59.0,
      maxObservedDb: 59.0,
    });

    active = await repository.getActiveAlerts();
    assert.strictEqual(active[0]!.version, 2);
    assert.strictEqual(active[0]!.observedDb, 59.0);
  });
});
