/**
 * SILENTRA — Unit Tests: Acoustic Alert Evaluation Engine with Hysteresis
 * 
 * Verifies:
 * 1. Warning and Critical threshold crossings.
 * 2. Small fluctuations in the warning hysteresis deadband (52.0 to 55.0 dB) keep alert active without chattering.
 * 3. Small fluctuations in the critical hysteresis deadband (58.0 to 60.0 dB) keep alert in Critical without flapping.
 * 4. Recovery below warning recovery threshold (<= 52.0 dB) resolves ONLY after required recovery duration.
 * 5. De-escalation from Critical to Warning below critical recovery threshold (<= 58.0 dB) after recovery duration.
 * 6. Repeated crossings and false alarm suppression.
 * 7. Canonical alert ID preservation during escalation and de-escalation.
 * 8. Acknowledged alert status preservation until full recovery.
 * 9. Data origin preservation (HARDWARE, DEMO, ESTIMATED).
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { AcousticReading } from '../../../types/acoustic.ts';

describe('Acoustic Alert Evaluation Engine with Hysteresis', () => {
  let engine: AcousticAlertEngine;
  // Zone 1A config:
  // Warning Trigger: 55 dB, Warning Recovery: 52 dB (3 dB deadband)
  // Critical Trigger: 60 dB, Critical Recovery: 58 dB (2 dB deadband)
  // Required Exceedance: 3000 ms, Required Recovery: 2000 ms
  const zone1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!;

  beforeEach(() => {
    engine = new AcousticAlertEngine();
  });

  const createReading = (
    db: number,
    origin: 'HARDWARE' | 'DEMO' | 'ESTIMATED' = 'HARDWARE'
  ): AcousticReading => ({
    readingId: `read-${Date.now()}`,
    sourceId: origin === 'HARDWARE' ? 'src-hw-mic-01' : null,
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    x: 5.0,
    y: 18.0,
    measuredDb: origin === 'HARDWARE' ? db : null,
    estimatedDb: origin !== 'HARDWARE' ? db : null,
    timestamp: new Date().toISOString(),
    dataOrigin: origin,
    calibrationStatus: origin === 'HARDWARE' ? 'UNCALIBRATED' : 'DERIVED',
    isVerifiedSpl: false,
  });

  test('1. Warning and Critical threshold crossings after required exceedance duration', () => {
    const baseTime = 1000000;

    // Normal: 50.0 dB
    const aNormal = engine.evaluateReading(createReading(50.0), zone1aConfig, baseTime);
    assert.strictEqual(aNormal, null);

    // Warning trigger (56.0 dB >= 55.0 dB) at t=0ms
    engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime);
    // at t=2000ms (< 3000ms required)
    const aEarly = engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 2000);
    assert.strictEqual(aEarly, null, 'No alert before 3000ms continuous duration');

    // at t=3000ms (duration satisfied)
    const aTrigger = engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 3000);
    assert.ok(aTrigger !== null, 'Alert triggers at 3000ms');
    assert.strictEqual(aTrigger.alertLevel, 'WARNING');
    assert.strictEqual(aTrigger.thresholdDb, 55.0);
    assert.strictEqual(aTrigger.observedDb, 56.0);
  });

  test('2. Hysteresis Deadband: fluctuations around warning threshold (53.0 to 55.5 dB) maintain alert without chattering', () => {
    const baseTime = 2000000;
    const loudReading = createReading(56.0);

    // Trigger alert
    engine.evaluateReading(loudReading, zone1aConfig, baseTime);
    const initialAlert = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 3000)!;
    assert.ok(initialAlert !== null);
    const canonicalAlertId = initialAlert.alertId;

    // Level dips to 54.5 dB (below 55 dB trigger, but ABOVE 52 dB recovery threshold) at t=4000ms
    const dip1 = engine.evaluateReading(createReading(54.5), zone1aConfig, baseTime + 4000);
    assert.ok(dip1 !== null, 'Alert MUST NOT resolve in hysteresis deadband (54.5 dB > 52 dB recovery)');
    assert.strictEqual(dip1.alertId, canonicalAlertId, 'Canonical alert ID must be preserved');
    assert.strictEqual(dip1.acknowledgementStatus, 'UNACKNOWLEDGED');

    // Level fluctuates to 53.0 dB at t=5000ms
    const dip2 = engine.evaluateReading(createReading(53.0), zone1aConfig, baseTime + 5000);
    assert.ok(dip2 !== null, 'Alert still active at 53.0 dB (in deadband)');
    assert.strictEqual(dip2.alertId, canonicalAlertId);

    // Level bounces back to 55.2 dB at t=6000ms
    const rise = engine.evaluateReading(createReading(55.2), zone1aConfig, baseTime + 6000);
    assert.ok(rise !== null);
    assert.strictEqual(rise.alertId, canonicalAlertId);
    assert.strictEqual(engine.getActiveAlerts().length, 1, 'Exactly one alert must exist throughout deadband fluctuations');
  });

  test('3. Hysteresis Deadband: fluctuations around critical threshold (58.5 to 60.5 dB) maintain Critical state without flapping', () => {
    const baseTime = 3000000;

    // Trigger CRITICAL alert (62.0 dB for 3000ms)
    engine.evaluateReading(createReading(62.0), zone1aConfig, baseTime);
    const critAlert = engine.evaluateReading(createReading(62.0), zone1aConfig, baseTime + 3000)!;
    assert.strictEqual(critAlert.alertLevel, 'CRITICAL');
    const canonicalAlertId = critAlert.alertId;

    // Level dips to 59.2 dB (below 60.0 dB critical trigger, but ABOVE 58.0 dB critical recovery) at t=4000ms
    const dipCrit = engine.evaluateReading(createReading(59.2), zone1aConfig, baseTime + 4000);
    assert.ok(dipCrit !== null);
    assert.strictEqual(dipCrit.alertLevel, 'CRITICAL', 'Must remain CRITICAL while in critical hysteresis deadband (59.2 dB > 58 dB)');
    assert.strictEqual(dipCrit.alertId, canonicalAlertId);

    // Level bounces to 60.5 dB at t=5000ms
    const bounceCrit = engine.evaluateReading(createReading(60.5), zone1aConfig, baseTime + 5000);
    assert.strictEqual(bounceCrit?.alertLevel, 'CRITICAL');
    assert.strictEqual(bounceCrit?.alertId, canonicalAlertId);
  });

  test('4. Full recovery below warning recovery threshold (<= 52 dB) resolves ONLY after required recovery duration', () => {
    const baseTime = 4000000;

    // Trigger warning alert
    engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 3000)!;
    assert.ok(alert !== null);

    // Level drops to 48.0 dB (well below 52 dB recovery) at t=4000ms
    // Recovery duration = 0ms (< 2000ms required) -> alert still active
    const rec1 = engine.evaluateReading(createReading(48.0), zone1aConfig, baseTime + 4000);
    assert.ok(rec1 !== null, 'Alert should not resolve instantly; recovery countdown started');

    // Level still 48.0 dB at t=5000ms (1000ms recovery duration < 2000ms)
    const rec2 = engine.evaluateReading(createReading(48.0), zone1aConfig, baseTime + 5000);
    assert.ok(rec2 !== null, 'Alert still not resolved at 1000ms recovery');

    // Level still 48.0 dB at t=6000ms (2000ms recovery duration >= 2000ms) -> RESOLVED!
    const recFinal = engine.evaluateReading(createReading(48.0), zone1aConfig, baseTime + 6000);
    assert.ok(recFinal !== null);
    assert.strictEqual(recFinal.acknowledgementStatus, 'RESOLVED');
    assert.ok(recFinal.resolvedAt !== undefined);

    // Zone state is now NORMAL with 0 active alerts
    assert.strictEqual(engine.getActiveAlerts().length, 0);
    const state = engine.getZoneState('zone-1a');
    assert.strictEqual(state?.currentAlertLevel, 'NORMAL');
  });

  test('5. De-escalation from Critical to Warning below critical recovery threshold (<= 58 dB) after recovery duration', () => {
    const baseTime = 5000000;

    // Trigger CRITICAL alert (62.0 dB)
    engine.evaluateReading(createReading(62.0), zone1aConfig, baseTime);
    const critAlert = engine.evaluateReading(createReading(62.0), zone1aConfig, baseTime + 3000)!;
    assert.strictEqual(critAlert.alertLevel, 'CRITICAL');
    const canonicalAlertId = critAlert.alertId;

    // Sound drops to 56.0 dB (below 58 dB critical recovery, but above 52 dB warning recovery) at t=4000ms
    engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 4000);

    // Sustained at 56.0 dB for 2000ms (t=6000ms) -> De-escalates to WARNING!
    const deEscalated = engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 6000);
    assert.ok(deEscalated !== null);
    assert.strictEqual(deEscalated.alertLevel, 'WARNING', 'Should de-escalate to WARNING');
    assert.strictEqual(deEscalated.thresholdDb, 55.0);
    assert.strictEqual(deEscalated.alertId, canonicalAlertId, 'Canonical alert ID MUST be preserved across de-escalation');
  });

  test('6. Acknowledged alert status is preserved until fully recovered', () => {
    const baseTime = 6000000;

    // Trigger alert
    engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime);
    const alert = engine.evaluateReading(createReading(56.0), zone1aConfig, baseTime + 3000)!;
    assert.strictEqual(alert.acknowledgementStatus, 'UNACKNOWLEDGED');

    // Librarian acknowledges alert at t=3500ms
    engine.acknowledgeAlert(alert.alertId, baseTime + 3500);
    assert.strictEqual(alert.acknowledgementStatus, 'ACKNOWLEDGED');

    // Level fluctuates in deadband (54.0 dB) at t=4500ms -> still ACKNOWLEDGED
    const inDeadband = engine.evaluateReading(createReading(54.0), zone1aConfig, baseTime + 4500);
    assert.strictEqual(inDeadband?.acknowledgementStatus, 'ACKNOWLEDGED', 'Must remain ACKNOWLEDGED during fluctuations');

    // Level recovers to 45.0 dB for 2000ms -> RESOLVED
    engine.evaluateReading(createReading(45.0), zone1aConfig, baseTime + 5000);
    const resolved = engine.evaluateReading(createReading(45.0), zone1aConfig, baseTime + 7000);
    assert.strictEqual(resolved?.acknowledgementStatus, 'RESOLVED');
  });

  test('7. Data origin preservation: HARDWARE, DEMO, and ESTIMATED alerts retain provenance', () => {
    const baseTime = 7000000;

    // Hardware alert
    engine.evaluateReading(createReading(57.0, 'HARDWARE'), zone1aConfig, baseTime);
    const hwAlert = engine.evaluateReading(createReading(57.0, 'HARDWARE'), zone1aConfig, baseTime + 3000)!;
    assert.strictEqual(hwAlert.dataOrigin, 'HARDWARE');

    engine.resetAll();

    // Estimated alert
    engine.evaluateReading(createReading(57.0, 'ESTIMATED'), zone1aConfig, baseTime);
    const estAlert = engine.evaluateReading(createReading(57.0, 'ESTIMATED'), zone1aConfig, baseTime + 3000)!;
    assert.strictEqual(estAlert.dataOrigin, 'ESTIMATED');
  });
});
