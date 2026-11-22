/**
 * SILENTRA — Unit Tests: Acoustic Alert Evaluation Engine
 * 
 * Tests for:
 * 7. Zone threshold evaluation (Normal, Warning, Critical).
 * 8. Continuous exceedance duration (Enforcement before alert emission).
 * 9. Alert reset behavior (Reset duration & resolve alert when level drops).
 * 10. Duplicate alert prevention (Single continuous alert updated across ticks).
 * 11. Hardware vs Demo vs Estimated origin preservation in alerts.
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { AcousticReading } from '../../../types/acoustic.ts';

describe('Acoustic Alert Evaluation Engine', () => {
  let engine: AcousticAlertEngine;
  const zone1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!; // Warning: 55 dB, Critical: 60 dB, Duration: 3000ms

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
  });

  test('7. Zone threshold evaluation correctly identifies Normal, Warning, and Critical thresholds', () => {
    const baseTime = 1000000;

    // Normal: 50.0 dB (< 55.0 dB warning threshold)
    const normalReading = createReading(50.0);
    const alertNormal = engine.evaluateReading(normalReading, zone1aConfig, baseTime);
    assert.strictEqual(alertNormal, null, 'Normal sound level must not produce an alert');
    const stateNormal = engine.getZoneState('zone-1a');
    assert.strictEqual(stateNormal?.currentAlertLevel, 'NORMAL');

    // Warning level: 56.5 dB (>= 55.0 dB, < 60.0 dB) at t = baseTime + 1000 (only 0ms duration so far)
    const warnReading = createReading(56.5);
    const alertWarnEarly = engine.evaluateReading(warnReading, zone1aConfig, baseTime + 1000);
    assert.strictEqual(alertWarnEarly, null, 'Warning reading under duration requirement must not trigger alert');
    const stateWarn = engine.getZoneState('zone-1a');
    assert.strictEqual(stateWarn?.exceedanceDurationMs, 0);

    // Sustained warning at t = baseTime + 4500 (duration = 3500ms >= 3000ms)
    const alertWarnSustained = engine.evaluateReading(warnReading, zone1aConfig, baseTime + 4500);
    assert.ok(alertWarnSustained !== null, 'Sustained warning reading must trigger alert');
    assert.strictEqual(alertWarnSustained.alertLevel, 'WARNING');
    assert.strictEqual(alertWarnSustained.thresholdDb, 55.0);
    assert.strictEqual(alertWarnSustained.observedDb, 56.5);
  });

  test('8. Continuous exceedance duration is strictly enforced before triggering an alert', () => {
    const baseTime = 2000000;
    const loudReading = createReading(65.0); // Critical violation (>= 60.0 dB)

    // Tick 0 (t = 0ms): start of exceedance
    const a0 = engine.evaluateReading(loudReading, zone1aConfig, baseTime);
    assert.strictEqual(a0, null, 'Tick 0: 0ms duration, no alert');

    // Tick 1 (t = 1500ms): duration = 1500ms < 3000ms
    const a1 = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 1500);
    assert.strictEqual(a1, null, 'Tick 1: 1500ms duration, no alert');

    // Tick 2 (t = 2999ms): duration = 2999ms < 3000ms
    const a2 = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 2999);
    assert.strictEqual(a2, null, 'Tick 2: 2999ms duration, still under threshold, no alert');

    // Tick 3 (t = 3000ms): duration = 3000ms >= 3000ms -> Alert triggers!
    const a3 = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 3000);
    assert.ok(a3 !== null, 'Tick 3: 3000ms duration satisfies threshold -> Alert triggered');
    assert.strictEqual(a3.alertLevel, 'CRITICAL');
    assert.strictEqual(a3.durationMs, 3000);
  });

  test('9. Alert reset behavior: duration resets and active alert resolves when level drops below threshold', () => {
    const baseTime = 3000000;
    const loudReading = createReading(62.0); // Critical
    const quietReading = createReading(48.0); // Normal

    // Trigger alert after 3500ms
    engine.evaluateReading(loudReading, zone1aConfig, baseTime);
    const triggered = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 3500);
    assert.ok(triggered !== null, 'Alert should be triggered');
    assert.strictEqual(triggered.acknowledgementStatus, 'UNACKNOWLEDGED');

    // Level drops to quiet at t = baseTime + 5000
    const resolved = engine.evaluateReading(quietReading, zone1aConfig, baseTime + 5000);
    assert.ok(resolved !== null, 'Resolving evaluation returns resolved alert');
    assert.strictEqual(resolved.acknowledgementStatus, 'RESOLVED');
    assert.ok(resolved.resolvedAt !== undefined, 'resolvedAt timestamp must be set');

    // Zone state is reset to NORMAL with zero duration
    const state = engine.getZoneState('zone-1a');
    assert.strictEqual(state?.currentAlertLevel, 'NORMAL');
    assert.strictEqual(state?.exceedanceDurationMs, 0);
    assert.strictEqual(state?.exceedanceStartTimestampMs, null);
    assert.strictEqual(state?.activeAlert, null);

    // Active alerts list is now empty
    assert.strictEqual(engine.getActiveAlerts().length, 0);

    // Alert history contains the archived resolved alert
    const history = engine.getAlertHistory();
    assert.strictEqual(history.length, 1);
    assert.strictEqual(history[0]?.acknowledgementStatus, 'RESOLVED');
  });

  test('10. Duplicate alert prevention: continuous violation updates the same alert without duplicate IDs', () => {
    const baseTime = 4000000;
    const loudReading = createReading(58.0); // Warning level (>= 55.0 dB)

    // Start event
    engine.evaluateReading(loudReading, zone1aConfig, baseTime);

    // Trigger alert at t = 3000ms
    const firstAlert = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 3000);
    assert.ok(firstAlert !== null);
    const canonicalAlertId = firstAlert.alertId;

    // Continue violation at t = 4000ms with higher level 59.2 dB
    const tick4s = engine.evaluateReading(createReading(59.2), zone1aConfig, baseTime + 4000);
    assert.ok(tick4s !== null);
    assert.strictEqual(tick4s.alertId, canonicalAlertId, 'Alert ID must be preserved during continuous violation');
    assert.strictEqual(tick4s.observedDb, 59.2, 'Observed dB must be updated');
    assert.strictEqual(tick4s.durationMs, 4000, 'Duration must be updated to 4000ms');

    // Continue violation at t = 6000ms with escalation to CRITICAL (63.0 dB)
    const tick6s = engine.evaluateReading(createReading(63.0), zone1aConfig, baseTime + 6000);
    assert.ok(tick6s !== null);
    assert.strictEqual(tick6s.alertId, canonicalAlertId, 'Escalated alert must preserve original alert ID');
    assert.strictEqual(tick6s.alertLevel, 'CRITICAL', 'Level must escalate to CRITICAL');
    assert.strictEqual(tick6s.thresholdDb, 60.0, 'Threshold must update to critical threshold');

    // Ensure only 1 active alert exists
    const activeAlerts = engine.getActiveAlerts();
    assert.strictEqual(activeAlerts.length, 1, 'Exactly one continuous alert must exist in active list');
  });

  test('11. Data origin preservation in generated alerts', () => {
    const baseTime = 5000000;

    // 1. Hardware reading -> Hardware alert
    const hwReading = createReading(58.0, 'HARDWARE');
    engine.evaluateReading(hwReading, zone1aConfig, baseTime);
    const hwAlert = engine.evaluateReading(hwReading, zone1aConfig, baseTime + 3500);
    assert.ok(hwAlert !== null);
    assert.strictEqual(hwAlert.dataOrigin, 'HARDWARE', 'Alert from hardware reading must have dataOrigin: HARDWARE');

    engine.resetAll();

    // 2. Estimated reading -> Estimated alert
    const estReading = createReading(58.0, 'ESTIMATED');
    engine.evaluateReading(estReading, zone1aConfig, baseTime);
    const estAlert = engine.evaluateReading(estReading, zone1aConfig, baseTime + 3500);
    assert.ok(estAlert !== null);
    assert.strictEqual(estAlert.dataOrigin, 'ESTIMATED', 'Alert from estimated reading must have dataOrigin: ESTIMATED');
  });

  test('Acknowledgement workflow (UNACKNOWLEDGED -> ACKNOWLEDGED -> RESOLVED)', () => {
    const baseTime = 6000000;
    const loudReading = createReading(61.0);

    engine.evaluateReading(loudReading, zone1aConfig, baseTime);
    const alert = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 3500)!;
    assert.strictEqual(alert.acknowledgementStatus, 'UNACKNOWLEDGED');

    // Librarian acknowledges alert
    const ackSuccess = engine.acknowledgeAlert(alert.alertId, baseTime + 4000);
    assert.strictEqual(ackSuccess, true);
    assert.strictEqual(alert.acknowledgementStatus, 'ACKNOWLEDGED');
    assert.ok(alert.acknowledgedAt !== undefined);

    // Librarian manually resolves alert
    const resolveSuccess = engine.resolveAlert(alert.alertId, baseTime + 5000);
    assert.strictEqual(resolveSuccess, true);
    assert.strictEqual(engine.getActiveAlerts().length, 0);
  });

  test('Transient spikes / flickering readings reset duration counter preventing false alerts', () => {
    const baseTime = 7000000;
    const loudReading = createReading(65.0);
    const quietReading = createReading(45.0);

    // Spike for 2000ms
    engine.evaluateReading(loudReading, zone1aConfig, baseTime);
    engine.evaluateReading(loudReading, zone1aConfig, baseTime + 2000);

    // Dips below threshold for 1 tick at t = 2500ms
    engine.evaluateReading(quietReading, zone1aConfig, baseTime + 2500);
    const stateAfterDip = engine.getZoneState('zone-1a');
    assert.strictEqual(stateAfterDip?.exceedanceDurationMs, 0, 'Exceedance duration must reset after dip');

    // Rises again for 1500ms at t = 4000ms (total time since baseTime is 4000ms, but continuous duration is only 1500ms)
    engine.evaluateReading(loudReading, zone1aConfig, baseTime + 2501);
    const alert = engine.evaluateReading(loudReading, zone1aConfig, baseTime + 4000);

    assert.strictEqual(alert, null, 'Flickering noise that does not sustain continuous duration must not trigger an alert');
  });
});
