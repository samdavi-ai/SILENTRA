/**
 * SILENTRA — Unit Tests: Phase 4.3.0 Acoustic Alert Domain & Persistence Architecture
 * 
 * Verifies all 15 required domain, lifecycle, concurrency, and persistence criteria:
 * 1. Alert creation
 * 2. Stable event identity
 * 3. Warning-to-critical escalation
 * 4. Critical-to-warning de-escalation
 * 5. Acknowledgement
 * 6. Acknowledged alert recovery
 * 7. Resolution
 * 8. New event after resolution
 * 9. Transition history
 * 10. Duplicate reading suppression
 * 11. Out-of-order reading handling
 * 12. Provenance preservation
 * 13. Repository create/update/retrieve
 * 14. Active versus historical filtering
 * 15. Concurrent state-update conflict handling
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { InMemoryAlertRepository } from '../domain/inMemoryAlertRepository.ts';
import { AlertConcurrencyConflictError } from '../domain/alertRepository.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { AcousticReading, AcousticDataOrigin, AcousticAlert } from '../../../types/acoustic.ts';

describe('Phase 4.3.0 — Acoustic Alert Domain & Persistence Architecture', () => {
  let engine: AcousticAlertEngine;
  let repository: InMemoryAlertRepository;

  // Zone 1A: Warning 55 dB (Recovery 52 dB), Critical 60 dB (Recovery 58 dB)
  // Required Exceedance: 3000ms, Required Recovery: 2000ms
  const zone1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!;

  beforeEach(() => {
    repository = new InMemoryAlertRepository();
    engine = new AcousticAlertEngine(repository);
  });

  const createReading = (
    readingId: string,
    db: number,
    origin: AcousticDataOrigin = 'HARDWARE',
    timestampMs: number = 1000000,
    isVerifiedSpl: boolean = false
  ): AcousticReading => ({
    readingId,
    sourceId: origin === 'HARDWARE' ? 'src-hw-mic-01' : null,
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    x: 5.0,
    y: 18.0,
    measuredDb: origin === 'HARDWARE' ? db : null,
    estimatedDb: origin !== 'HARDWARE' ? db : null,
    timestamp: new Date(timestampMs).toISOString(),
    dataOrigin: origin,
    calibrationStatus: origin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : (origin === 'DEMO' ? 'SYNTHETIC' : 'DERIVED'),
    isVerifiedSpl: origin === 'HARDWARE' && isVerifiedSpl,
    calibrationMetadata: isVerifiedSpl ? {
      calibrationDate: '2026-11-20T00:00:00Z',
      calibratorModel: 'Class 1 Calibrator',
      referenceSoundLevelDb: 94.0,
      rawAdcOffsetDb: -42.5,
    } : undefined,
  });

  test('1. Alert creation with canonical domain fields', () => {
    const baseTime = 1000000;
    // t=0ms: 56.0 dB (exceeds 55 dB warning threshold)
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    // t=2000ms: Still pending exceedance duration (< 3000ms)
    assert.strictEqual(engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 2000), zone1aConfig, baseTime + 2000), null);
    // t=3000ms: Exceedance duration satisfied -> Alert created!
    const alert = engine.evaluateReading(createReading('r3', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000);

    assert.ok(alert !== null, 'Alert must be created');
    assert.ok(alert.alertId.startsWith('alert-zone-1a-'));
    assert.ok(alert.eventId.startsWith('evt-zone-1a-'));
    assert.strictEqual(alert.floorId, 'floor-1');
    assert.strictEqual(alert.zoneId, 'zone-1a');
    assert.strictEqual(alert.zoneCode, 'ZN-01A');
    assert.strictEqual(alert.alertSeverity, 'WARNING');
    assert.strictEqual(alert.lifecycleStatus, 'WARNING');
    assert.strictEqual(alert.triggerThresholdDb, 55.0);
    assert.strictEqual(alert.recoveryThresholdDb, 52.0);
    assert.strictEqual(alert.observedDb, 56.0);
    assert.strictEqual(alert.maxObservedDb, 56.0);
    assert.strictEqual(alert.acknowledgementStatus, 'UNACKNOWLEDGED');
    assert.strictEqual(alert.version, 1);
    assert.strictEqual(alert.sequenceNumber, 1);
    assert.strictEqual(alert.sourceIds.length, 1);
    assert.strictEqual(alert.sourceIds[0], 'src-hw-mic-01');
    assert.ok(alert.measurementProvenance !== undefined);
  });

  test('2. Stable event identity across transitions and updates', () => {
    const baseTime = 2000000;
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const initialAlert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    const initialAlertId = initialAlert.alertId;
    const initialEventId = initialAlert.eventId;

    // Fluctuation in deadband (54.0 dB at t=4000ms)
    const deadbandAlert = engine.evaluateReading(createReading('r3', 54.0, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000)!;
    assert.strictEqual(deadbandAlert.alertId, initialAlertId, 'alertId must remain stable');
    assert.strictEqual(deadbandAlert.eventId, initialEventId, 'eventId must remain stable');

    // Level rises to 57.0 dB at t=5000ms (maxObservedDb updates to 57.0 dB)
    const peakAlert = engine.evaluateReading(createReading('r4', 57.0, 'HARDWARE', baseTime + 5000), zone1aConfig, baseTime + 5000)!;
    assert.strictEqual(peakAlert.alertId, initialAlertId);
    assert.strictEqual(peakAlert.eventId, initialEventId);
    assert.strictEqual(peakAlert.maxObservedDb, 57.0);
  });

  test('3. Warning-to-critical escalation preserves event identity and records transition', () => {
    const baseTime = 3000000;
    // Trigger WARNING alert
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const warnAlert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    const canonicalAlertId = warnAlert.alertId;
    const canonicalEventId = warnAlert.eventId;

    // Critical exceedance starts at t=4000ms (62.0 dB >= 60.0 dB)
    engine.evaluateReading(createReading('r3', 62.0, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000);
    // Escalates at t=7000ms (3000ms sustained exceedance)
    const escalatedAlert = engine.evaluateReading(createReading('r4', 62.0, 'HARDWARE', baseTime + 7000), zone1aConfig, baseTime + 7000)!;

    assert.strictEqual(escalatedAlert.alertId, canonicalAlertId);
    assert.strictEqual(escalatedAlert.eventId, canonicalEventId);
    assert.strictEqual(escalatedAlert.alertSeverity, 'CRITICAL');
    assert.strictEqual(escalatedAlert.lifecycleStatus, 'ESCALATED');
    assert.strictEqual(escalatedAlert.thresholdDb, 60.0);
    assert.strictEqual(escalatedAlert.triggerThresholdDb, 60.0);
    assert.strictEqual(escalatedAlert.recoveryThresholdDb, 58.0);
    assert.strictEqual(escalatedAlert.maxObservedDb, 62.0);
    assert.ok(escalatedAlert.sequenceNumber > 1);

    // Verify transition was recorded
    const transitions = engine.getTransitionsForAlert(canonicalAlertId);
    assert.ok(transitions.some((t) => t.newStatus === 'ESCALATED' && t.newSeverity === 'CRITICAL'));
  });

  test('4. Critical-to-warning de-escalation preserves event identity and records transition', () => {
    const baseTime = 4000000;
    // Trigger CRITICAL alert directly (62.0 dB for 3000ms)
    engine.evaluateReading(createReading('r1', 62.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const critAlert = engine.evaluateReading(createReading('r2', 62.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    const canonicalAlertId = critAlert.alertId;
    const canonicalEventId = critAlert.eventId;

    // Drops to 57.0 dB (below 58 dB critical recovery, but above 52 dB warning recovery) at t=4000ms
    engine.evaluateReading(createReading('r3', 57.0, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000);
    // Sustained recovery duration (2000ms) satisfied at t=6000ms
    const deescalatedAlert = engine.evaluateReading(createReading('r4', 57.0, 'HARDWARE', baseTime + 6000), zone1aConfig, baseTime + 6000)!;

    assert.strictEqual(deescalatedAlert.alertId, canonicalAlertId);
    assert.strictEqual(deescalatedAlert.eventId, canonicalEventId);
    assert.strictEqual(deescalatedAlert.alertSeverity, 'WARNING');
    assert.strictEqual(deescalatedAlert.lifecycleStatus, 'DE_ESCALATED');
    assert.strictEqual(deescalatedAlert.thresholdDb, 55.0);

    const transitions = engine.getTransitionsForAlert(canonicalAlertId);
    assert.ok(transitions.some((t) => t.newStatus === 'DE_ESCALATED' && t.newSeverity === 'WARNING'));
  });

  test('5. Acknowledgement preserves monitoring and updates lifecycle status', () => {
    const baseTime = 5000000;
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;

    const ackSuccess = engine.acknowledgeAlert(alert.alertId, baseTime + 3500, 'LIBRARIAN-04', 'Investigating zone carrels');
    assert.strictEqual(ackSuccess, true);

    const ackAlert = engine.getActiveAlerts().find((a) => a.alertId === alert.alertId)!;
    assert.strictEqual(ackAlert.acknowledgementStatus, 'ACKNOWLEDGED');
    assert.strictEqual(ackAlert.lifecycleStatus, 'ACKNOWLEDGED');
    assert.strictEqual(ackAlert.acknowledgedBy, 'LIBRARIAN-04');
    assert.ok(ackAlert.acknowledgedAt !== undefined);

    // Monitoring continues: subsequent reading updates telemetry
    const ongoing = engine.evaluateReading(createReading('r3', 57.5, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000)!;
    assert.strictEqual(ongoing.acknowledgementStatus, 'ACKNOWLEDGED');
    assert.strictEqual(ongoing.observedDb, 57.5);
    assert.strictEqual(ongoing.maxObservedDb, 57.5);
  });

  test('6. Acknowledged alert recovery adheres to hysteresis and resolves', () => {
    const baseTime = 6000000;
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    engine.acknowledgeAlert(alert.alertId, baseTime + 3100, 'LIBRARIAN');

    // Noise level drops to 49.0 dB (<= 52 dB warning recovery) at t=4000ms
    engine.evaluateReading(createReading('r3', 49.0, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000);
    // At t=6000ms (2000ms recovery duration satisfied) -> Alert resolves!
    const resolved = engine.evaluateReading(createReading('r4', 49.0, 'HARDWARE', baseTime + 6000), zone1aConfig, baseTime + 6000)!;

    assert.strictEqual(resolved.acknowledgementStatus, 'RESOLVED');
    assert.strictEqual(resolved.lifecycleStatus, 'RESOLVED');
    assert.ok(resolved.resolvedAt !== undefined);
    assert.strictEqual(engine.getActiveAlerts().length, 0);
  });

  test('7. Resolution archives alert and records final event details', () => {
    const baseTime = 7000000;
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;

    // Manual resolution
    const resSuccess = engine.resolveAlert(alert.alertId, baseTime + 4000, 'Staff addressed noisy patron');
    assert.strictEqual(resSuccess, true);

    assert.strictEqual(engine.getActiveAlerts().length, 0);
    const history = engine.getAlertHistory();
    assert.strictEqual(history.length, 1);
    assert.strictEqual(history[0]!.alertId, alert.alertId);
    assert.strictEqual(history[0]!.acknowledgementStatus, 'RESOLVED');
    assert.strictEqual(history[0]!.lifecycleStatus, 'RESOLVED');
    assert.ok(history[0]!.notes?.includes('Staff addressed noisy patron'));
  });

  test('8. New event after resolution creates a brand new eventId and alertId', () => {
    const baseTime = 8000000;
    // First alert
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const alert1 = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    engine.resolveAlert(alert1.alertId, baseTime + 3500);

    // Second violation 10 minutes later (t=600,000ms later)
    const violationTime = baseTime + 600000;
    engine.evaluateReading(createReading('r3', 56.0, 'HARDWARE', violationTime), zone1aConfig, violationTime);
    const alert2 = engine.evaluateReading(createReading('r4', 56.0, 'HARDWARE', violationTime + 3000), zone1aConfig, violationTime + 3000)!;

    assert.notStrictEqual(alert2.alertId, alert1.alertId, 'alertId must be distinct for a new event');
    assert.notStrictEqual(alert2.eventId, alert1.eventId, 'eventId must be distinct for a new event');
    assert.strictEqual(alert2.acknowledgementStatus, 'UNACKNOWLEDGED');
    assert.strictEqual(alert2.version, 1);

    // Verify historical alert1 was not overwritten
    const history = engine.getAlertHistory();
    assert.strictEqual(history.length, 1);
    assert.strictEqual(history[0]!.alertId, alert1.alertId);
  });

  test('9. Transition history records full audit trail deterministically', () => {
    const baseTime = 9000000;
    // 1. Initial warning alert (t=3000)
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 3000), zone1aConfig, baseTime + 3000)!;
    // 2. Escalation to critical (t=7000)
    engine.evaluateReading(createReading('r3', 62.0, 'HARDWARE', baseTime + 4000), zone1aConfig, baseTime + 4000);
    engine.evaluateReading(createReading('r4', 62.0, 'HARDWARE', baseTime + 7000), zone1aConfig, baseTime + 7000);
    // 3. Acknowledged (t=8000)
    engine.acknowledgeAlert(alert.alertId, baseTime + 8000, 'LIBRARIAN');
    // 4. Resolved (t=12000)
    engine.resolveAlert(alert.alertId, baseTime + 12000, 'Normal levels restored');

    const transitions = engine.getTransitionsForAlert(alert.alertId);
    assert.ok(transitions.length >= 4, 'Must have recorded at least 4 transitions');

    assert.strictEqual(transitions[0]!.previousStatus, 'NORMAL');
    assert.strictEqual(transitions[0]!.newStatus, 'WARNING');

    assert.strictEqual(transitions[1]!.previousStatus, 'WARNING');
    assert.strictEqual(transitions[1]!.newStatus, 'ESCALATED');

    assert.strictEqual(transitions[2]!.previousStatus, 'ESCALATED');
    assert.strictEqual(transitions[2]!.newStatus, 'ACKNOWLEDGED');

    assert.strictEqual(transitions[3]!.previousStatus, 'ACKNOWLEDGED');
    assert.strictEqual(transitions[3]!.newStatus, 'RESOLVED');

    // Monotonic sequences
    for (let i = 1; i < transitions.length; i++) {
      assert.ok(transitions[i]!.sequenceNumber > transitions[i - 1]!.sequenceNumber);
    }
  });

  test('10. Duplicate reading suppression prevents redundant processing', () => {
    const baseTime = 10000000;
    const reading = createReading('dup-01', 56.0, 'HARDWARE', baseTime);

    engine.evaluateReading(reading, zone1aConfig, baseTime);
    // Redundant re-delivery of identical readingId at same timestamp
    const duplicate = engine.evaluateReading(reading, zone1aConfig, baseTime);

    assert.strictEqual(duplicate, null);
    // Check that state did not trigger premature exceedance
    const state = engine.getZoneState('zone-1a');
    assert.strictEqual(state?.exceedanceDurationMs, 0);
  });

  test('11. Out-of-order reading handling rejects regressive timestamps', () => {
    const baseTime = 11000000;
    engine.evaluateReading(createReading('r1', 56.0, 'HARDWARE', baseTime), zone1aConfig, baseTime);
    engine.evaluateReading(createReading('r2', 56.0, 'HARDWARE', baseTime + 2000), zone1aConfig, baseTime + 2000);

    // Stale out-of-order reading timestamp (baseTime + 500ms < baseTime + 2000ms)
    const staleReading = createReading('r-stale', 45.0, 'HARDWARE', baseTime + 500);
    engine.evaluateReading(staleReading, zone1aConfig, baseTime + 500);

    // State machine duration must not have regressed
    const state = engine.getZoneState('zone-1a');
    assert.strictEqual(state?.exceedanceDurationMs, 2000);
    assert.strictEqual(state?.lastEvaluationTimestampMs, baseTime + 2000);
  });

  test('12. Data provenance preservation: uncalibrated hardware cannot claim verified SPL', () => {
    const baseTime = 12000000;
    // Uncalibrated hardware reading (isVerifiedSpl = false)
    const uncalReading = createReading('hw-uncal', 58.0, 'HARDWARE', baseTime, false);
    engine.evaluateReading(uncalReading, zone1aConfig, baseTime);
    const uncalAlert = engine.evaluateReading(uncalReading, zone1aConfig, baseTime + 3000)!;

    assert.strictEqual(uncalAlert.dataOrigin, 'HARDWARE');
    assert.strictEqual(uncalAlert.isVerifiedSpl, false, 'Uncalibrated hardware alert CANNOT claim isVerifiedSpl = true');
    assert.strictEqual(uncalAlert.calibrationStatus, 'UNCALIBRATED');
    assert.ok(uncalAlert.notes?.includes('UNCALIBRATED_HARDWARE_ALERT'));

    // Field-calibrated hardware reading (isVerifiedSpl = true)
    engine.resetAll();
    const calReading = createReading('hw-cal', 58.0, 'HARDWARE', baseTime, true);
    engine.evaluateReading(calReading, zone1aConfig, baseTime);
    const calAlert = engine.evaluateReading(calReading, zone1aConfig, baseTime + 3000)!;

    assert.strictEqual(calAlert.dataOrigin, 'HARDWARE');
    assert.strictEqual(calAlert.isVerifiedSpl, true);
    assert.strictEqual(calAlert.calibrationStatus, 'FIELD_CALIBRATED');
  });

  test('13. Repository create, update, and retrieve operations', async () => {
    const testAlert: AcousticAlert = {
      alertId: 'alert-repo-01',
      eventId: 'evt-repo-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      zoneCode: 'ZN-01A',
      alertLevel: 'WARNING',
      alertSeverity: 'WARNING',
      lifecycleStatus: 'WARNING',
      thresholdDb: 55.0,
      triggerThresholdDb: 55.0,
      recoveryThresholdDb: 52.0,
      observedDb: 56.4,
      maxObservedDb: 56.4,
      startTimestamp: '2026-11-22T10:00:00.000Z',
      lastUpdateTimestamp: '2026-11-22T10:00:00.000Z',
      durationMs: 3000,
      cumulativeExceedanceDurationMs: 3000,
      recoveryDurationMs: 0,
      dataOrigin: 'HARDWARE',
      isVerifiedSpl: true,
      calibrationStatus: 'FIELD_CALIBRATED',
      measurementProvenance: {
        dataOrigin: 'HARDWARE',
        calibrationStatus: 'FIELD_CALIBRATED',
        isVerifiedSpl: true,
        sourceId: 'src-01',
      },
      sourceIds: ['src-01'],
      acknowledgementStatus: 'UNACKNOWLEDGED',
      version: 1,
      sequenceNumber: 1,
    };

    // Create
    const created = await repository.createAlert(testAlert);
    assert.strictEqual(created.alertId, 'alert-repo-01');

    // Retrieve by alertId & eventId
    const fetchedById = await repository.getAlertById('alert-repo-01');
    assert.strictEqual(fetchedById?.alertId, 'alert-repo-01');
    const fetchedByEventId = await repository.getAlertByEventId('evt-repo-01');
    assert.strictEqual(fetchedByEventId?.eventId, 'evt-repo-01');

    // Update with version bump
    const updatedPayload = { ...testAlert, version: 2, observedDb: 58.2, maxObservedDb: 58.2 };
    const updated = await repository.updateAlert(updatedPayload);
    assert.strictEqual(updated.version, 2);
    assert.strictEqual(updated.observedDb, 58.2);

    const reFetched = await repository.getAlertById('alert-repo-01');
    assert.strictEqual(reFetched?.version, 2);
  });

  test('14. Active versus historical filtering with multi-parameter criteria', async () => {
    // Populate active alerts
    await repository.createAlert({
      alertId: 'act-01',
      eventId: 'evt-01',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      zoneCode: 'ZN-01A',
      alertLevel: 'WARNING',
      alertSeverity: 'WARNING',
      lifecycleStatus: 'WARNING',
      thresholdDb: 55.0,
      triggerThresholdDb: 55.0,
      recoveryThresholdDb: 52.0,
      observedDb: 56.0,
      maxObservedDb: 56.0,
      startTimestamp: '2026-11-22T08:00:00.000Z',
      lastUpdateTimestamp: '2026-11-22T08:00:00.000Z',
      durationMs: 3000,
      cumulativeExceedanceDurationMs: 3000,
      recoveryDurationMs: 0,
      dataOrigin: 'HARDWARE',
      isVerifiedSpl: true,
      calibrationStatus: 'FIELD_CALIBRATED',
      measurementProvenance: { dataOrigin: 'HARDWARE', calibrationStatus: 'FIELD_CALIBRATED', isVerifiedSpl: true, sourceId: null },
      sourceIds: [],
      acknowledgementStatus: 'UNACKNOWLEDGED',
      version: 1,
      sequenceNumber: 1,
    });

    await repository.createAlert({
      alertId: 'act-02',
      eventId: 'evt-02',
      floorId: 'floor-1',
      zoneId: 'zone-1b',
      zoneCode: 'ZN-01B',
      alertLevel: 'CRITICAL',
      alertSeverity: 'CRITICAL',
      lifecycleStatus: 'CRITICAL',
      thresholdDb: 67.0,
      triggerThresholdDb: 67.0,
      recoveryThresholdDb: 65.0,
      observedDb: 68.5,
      maxObservedDb: 68.5,
      startTimestamp: '2026-11-22T09:00:00.000Z',
      lastUpdateTimestamp: '2026-11-22T09:00:00.000Z',
      durationMs: 5000,
      cumulativeExceedanceDurationMs: 5000,
      recoveryDurationMs: 0,
      dataOrigin: 'DEMO',
      isVerifiedSpl: false,
      calibrationStatus: 'SYNTHETIC',
      measurementProvenance: { dataOrigin: 'DEMO', calibrationStatus: 'SYNTHETIC', isVerifiedSpl: false, sourceId: null },
      sourceIds: [],
      acknowledgementStatus: 'UNACKNOWLEDGED',
      version: 1,
      sequenceNumber: 1,
    });

    // Resolve act-02 to make it historical
    await repository.resolveAlert('act-02', 'Resolved demo alert');

    // Query active alerts
    const activeAlerts = await repository.getActiveAlerts();
    assert.strictEqual(activeAlerts.length, 1);
    assert.strictEqual(activeAlerts[0]!.alertId, 'act-01');

    // Query historical alerts
    const historicalAlerts = await repository.getHistoricalAlerts();
    assert.strictEqual(historicalAlerts.length, 1);
    assert.strictEqual(historicalAlerts[0]!.alertId, 'act-02');

    // Filter historical by dataOrigin: DEMO
    const demoHistorical = await repository.getHistoricalAlerts({ dataOrigin: 'DEMO' });
    assert.strictEqual(demoHistorical.length, 1);

    // Filter historical by dataOrigin: HARDWARE (should be empty)
    const hwHistorical = await repository.getHistoricalAlerts({ dataOrigin: 'HARDWARE' });
    assert.strictEqual(hwHistorical.length, 0);
  });

  test('15. Concurrent state-update conflict handling rejects stale version', async () => {
    const alert: AcousticAlert = {
      alertId: 'concurrency-alert',
      eventId: 'evt-conc',
      floorId: 'floor-1',
      zoneId: 'zone-1a',
      zoneCode: 'ZN-01A',
      alertLevel: 'WARNING',
      alertSeverity: 'WARNING',
      lifecycleStatus: 'WARNING',
      thresholdDb: 55.0,
      triggerThresholdDb: 55.0,
      recoveryThresholdDb: 52.0,
      observedDb: 56.0,
      maxObservedDb: 56.0,
      startTimestamp: '2026-11-22T10:00:00.000Z',
      lastUpdateTimestamp: '2026-11-22T10:00:00.000Z',
      durationMs: 3000,
      cumulativeExceedanceDurationMs: 3000,
      recoveryDurationMs: 0,
      dataOrigin: 'HARDWARE',
      isVerifiedSpl: true,
      calibrationStatus: 'FIELD_CALIBRATED',
      measurementProvenance: { dataOrigin: 'HARDWARE', calibrationStatus: 'FIELD_CALIBRATED', isVerifiedSpl: true, sourceId: null },
      sourceIds: [],
      acknowledgementStatus: 'UNACKNOWLEDGED',
      version: 2,
      sequenceNumber: 2,
    };

    await repository.createAlert(alert);

    // Attempt concurrent update with stale version 2 (version must be > 2)
    const staleUpdate = { ...alert, version: 2, observedDb: 57.0 };
    await assert.rejects(
      async () => {
        await repository.updateAlert(staleUpdate);
      },
      (err: unknown) => {
        assert.ok(err instanceof AlertConcurrencyConflictError);
        assert.strictEqual((err as AlertConcurrencyConflictError).expectedVersion, 3);
        assert.strictEqual((err as AlertConcurrencyConflictError).actualVersion, 2);
        return true;
      }
    );

    // Valid update with version 3 succeeds
    const validUpdate = { ...alert, version: 3, observedDb: 57.0 };
    const result = await repository.updateAlert(validUpdate);
    assert.strictEqual(result.version, 3);
    assert.strictEqual(result.observedDb, 57.0);
  });
});
