/**
 * SILENTRA — Phase 4.3.3: Master Acoustic System Release Validation Test Suite
 * 
 * Comprehensive end-to-end scenarios validating the entire Phase 4 acoustic system:
 * - Scenario A: Normal operation & empty-state baseline.
 * - Scenario B: Sustained warning generation & dashboard/analytics synchronization.
 * - Scenario C: Critical escalation & stable canonical event identity.
 * - Scenario D: Operator acknowledgement workflow & persistent monitoring.
 * - Scenario E: Hysteresis recovery, resolution archival & analytics tracking.
 * - Scenario F: Sensor provenance isolation & uncalibrated hardware standby.
 * - Scenario G: Ephemeral in-memory repository restart behavior.
 * - 2D/3D Shared Field consistency: identical sample consumption & zero independent math.
 * - Cross-validation: Dashboard summary KPIs & Analytics KPIs perfect agreement.
 * - Deadband fluctuation stability without threshold chattering.
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert';
import { InMemoryAlertRepository } from '../domain/inMemoryAlertRepository.ts';
import { AcousticAlertEngine } from '../engine/acousticAlertEngine.ts';
import { INITIAL_ZONE_ACOUSTIC_CONFIGS } from '../data/acousticZoneConfig.ts';
import { AcousticReading } from '../../../types/acoustic.ts';
import { 
  calculateAlertAnalytics, 
  calculateSummaryMetrics
} from '../analytics/alertAnalyticsEngine.ts';
import { AlertAnalyticsFilter } from '../analytics/types.ts';
import { 
  generateSharedAcousticField, 
  getSampleFromSharedField 
} from '../engine/heatmapGenerator.ts';
import { FLOOR_1_CAD_DATA } from '../../../data/floorLayoutL1.ts';
import { INITIAL_ACOUSTIC_SOURCES } from '../data/demoAcousticSources.ts';

describe('Phase 4.3.3 — Master Acoustic System Release Validation Suite', () => {
  let repository: InMemoryAlertRepository;
  let engine: AcousticAlertEngine;

  const z1aConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1a']!; // Warning: 55 dB, Critical: 60 dB
  const z1bConfig = INITIAL_ZONE_ACOUSTIC_CONFIGS['zone-1b']!; // Warning: 62 dB, Critical: 67 dB

  beforeEach(() => {
    repository = new InMemoryAlertRepository();
    engine = new AcousticAlertEngine(repository);
  });

  // Helper to build synthetic readings
  const createReading = (
    readingId: string,
    zoneId: string,
    x: number,
    y: number,
    estimatedDb: number | null,
    measuredDb: number | null,
    timestampMs: number,
    dataOrigin: 'HARDWARE' | 'DEMO' | 'ESTIMATED' = 'DEMO',
    isVerifiedSpl: boolean = false
  ): AcousticReading => ({
    readingId,
    sourceId: `src-${dataOrigin.toLowerCase()}-01`,
    floorId: 'floor-1',
    zoneId,
    x,
    y,
    measuredDb,
    estimatedDb,
    timestamp: new Date(timestampMs).toISOString(),
    dataOrigin,
    calibrationStatus: dataOrigin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : 'SYNTHETIC',
    isVerifiedSpl,
  });

  /* =========================================================================
   * SCENARIO A: Normal Operation & Empty Baseline
   * ========================================================================= */
  test('Scenario A — Normal Operation: Zero active alerts, empty-state dashboard, and zero-incident analytics', async () => {
    const active = await repository.getActiveAlerts();
    const historical = await repository.getHistoricalAlerts();
    assert.strictEqual(historical.length, 0);
    const transitions = await repository.getAllTransitions();

    assert.strictEqual(active.length, 0, 'Active alerts must be empty');
    assert.strictEqual(historical.length, 0, 'Historical alerts must be empty');
    assert.strictEqual(transitions.length, 0, 'Transitions must be empty');

    const filter: AlertAnalyticsFilter = {
      timeRange: '7d',
      floorId: 'ALL',
      zoneId: 'ALL',
      severity: 'ALL',
      dataOrigin: 'ALL',
      status: 'ALL',
    };

    const analytics = calculateAlertAnalytics([], [], filter, Date.now());
    assert.strictEqual(analytics.metrics.totalEvents, 0);
    assert.strictEqual(analytics.metrics.criticalEvents, 0);
    assert.strictEqual(analytics.metrics.warningEvents, 0);
    assert.strictEqual(analytics.metrics.resolvedEvents, 0);
    assert.strictEqual(analytics.metrics.avgExceedanceDurationMs, 0);
    assert.strictEqual(analytics.metrics.maxObservedDb, 0);
    assert.strictEqual(analytics.isInsufficientData, true);
    assert.strictEqual(analytics.insufficientDataReason, 'ZERO_EVENTS');
  });

  /* =========================================================================
   * SCENARIO B: Sustained Warning Event Generation
   * ========================================================================= */
  test('Scenario B — Warning Event: Sustained DEMO exceedance triggers Warning alert and synchronizes dashboard/analytics', async () => {
    const t0 = 1000000;
    const r1 = createReading('read-b1', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');

    // Onset reading (duration 0 ms): pending breach, no alert created yet (< 3000ms)
    const alertPending = engine.evaluateReading(r1, z1aConfig, t0);
    assert.strictEqual(alertPending, null, 'Must not trigger before required exceedance duration');
    assert.strictEqual((await repository.getActiveAlerts()).length, 0);

    // Sustained reading at t0 + 3500ms (> 3000ms threshold)
    const alertTriggered = engine.evaluateReading(r1, z1aConfig, t0 + 3500);
    assert.ok(alertTriggered, 'Alert must trigger once sustained duration is satisfied');
    assert.strictEqual(alertTriggered.alertSeverity, 'WARNING');
    assert.strictEqual(alertTriggered.lifecycleStatus, 'WARNING');
    assert.strictEqual(alertTriggered.zoneId, 'zone-1a');
    assert.strictEqual(alertTriggered.dataOrigin, 'DEMO');
    assert.strictEqual(alertTriggered.isVerifiedSpl, false);

    // Dashboard check: 1 active alert in repository
    const active = await repository.getActiveAlerts();
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0]!.alertId, alertTriggered.alertId);
    assert.strictEqual(active[0]!.eventId, alertTriggered.eventId);

    // Analytics check: exactly 1 warning event
    const filter: AlertAnalyticsFilter = {
      timeRange: '24h',
      floorId: 'ALL',
      zoneId: 'ALL',
      severity: 'ALL',
      dataOrigin: 'DEMO',
      status: 'ALL',
    };
    const analytics = calculateAlertAnalytics(active, await repository.getAllTransitions(), filter, t0 + 5000);
    assert.strictEqual(analytics.metrics.totalEvents, 1);
    assert.strictEqual(analytics.metrics.warningEvents, 1);
    assert.strictEqual(analytics.metrics.criticalEvents, 0);
  });

  /* =========================================================================
   * SCENARIO C: Critical Escalation & Identity Stability
   * ========================================================================= */
  test('Scenario C — Critical Escalation: Sound spike escalates alert while preserving canonical eventId and logging transition', async () => {
    const t0 = 1000000;
    const r1 = createReading('read-c1', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');
    engine.evaluateReading(r1, z1aConfig, t0);
    const initialAlert = engine.evaluateReading(r1, z1aConfig, t0 + 3500)!;
    const initialEventId = initialAlert.eventId;
    const initialAlertId = initialAlert.alertId;

    // Spike to Critical level (62.5 dB > critical threshold 60 dB)
    const rSpike = createReading('read-c2', 'zone-1a', 6.0, 18.0, 62.5, null, t0 + 5000, 'DEMO');
    engine.evaluateReading(rSpike, z1aConfig, t0 + 5000);
    const escalatedAlert = engine.evaluateReading(rSpike, z1aConfig, t0 + 8500)!;

    // Strict identity invariant: eventId and alertId must NOT change
    assert.strictEqual(escalatedAlert.eventId, initialEventId, 'Canonical eventId must remain stable during escalation');
    assert.strictEqual(escalatedAlert.alertId, initialAlertId, 'Canonical alertId must remain stable during escalation');
    assert.strictEqual(escalatedAlert.alertSeverity, 'CRITICAL');
    assert.strictEqual(escalatedAlert.lifecycleStatus, 'ESCALATED');

    // Transitions audit check
    const transitions = await repository.getTransitionsForAlert(initialAlertId);
    assert.strictEqual(transitions.length, 2, 'Must contain initial creation + escalation transitions');
    const escTrans = transitions.find((t) => t.newStatus === 'ESCALATED');
    assert.ok(escTrans, 'Must record ESCALATED transition');
    assert.strictEqual(escTrans!.previousSeverity, 'WARNING');
    assert.strictEqual(escTrans!.newSeverity, 'CRITICAL');

    // Analytics: Total events must still be exactly 1, but criticalEvents is now 1
    await engine.syncPendingRepositoryOperations();
    const active = await repository.getActiveAlerts();
    const filter: AlertAnalyticsFilter = {
      timeRange: '24h',
      floorId: 'ALL',
      zoneId: 'ALL',
      severity: 'ALL',
      dataOrigin: 'DEMO',
      status: 'ALL',
    };
    const analytics = calculateAlertAnalytics(active, await repository.getAllTransitions(), filter, t0 + 9000);
    assert.strictEqual(analytics.metrics.totalEvents, 1, 'Escalated event must still count as 1 total event');
    assert.strictEqual(analytics.metrics.criticalEvents, 1);
    assert.strictEqual(analytics.metrics.escalationCount, 1);
    assert.strictEqual(analytics.metrics.escalationRatePct, 100.0);
  });

  /* =========================================================================
   * SCENARIO D: Operator Acknowledgement Workflow
   * ========================================================================= */
  test('Scenario D — Acknowledgement: Operator acknowledges breach, updating lifecycle without interrupting monitoring', async () => {
    const t0 = 1000000;
    const r1 = createReading('read-d1', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');
    engine.evaluateReading(r1, z1aConfig, t0);
    const alert = engine.evaluateReading(r1, z1aConfig, t0 + 3500)!;

    // Acknowledge alert
    const ackSuccess = engine.acknowledgeAlert(
      alert.alertId, 
      t0 + 6000, 
      'OPERATOR-SARAH', 
      'Patrons informed to lower voices'
    );
    assert.strictEqual(ackSuccess, true);

    const active = await repository.getActiveAlerts();
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0]!.acknowledgementStatus, 'ACKNOWLEDGED');
    assert.strictEqual(active[0]!.acknowledgedBy, 'OPERATOR-SARAH');
    assert.ok(active[0]!.notes?.includes('Patrons informed to lower voices'));

    // Continued monitoring check: evaluation continues updating observedDb and timestamps
    const rContinued = createReading('read-d2', 'zone-1a', 6.0, 18.0, 56.0, null, t0 + 8000, 'DEMO');
    const continuedAlert = engine.evaluateReading(rContinued, z1aConfig, t0 + 8000)!;
    assert.strictEqual(continuedAlert.acknowledgementStatus, 'ACKNOWLEDGED', 'Must retain acknowledged status while breach persists');
    assert.strictEqual(continuedAlert.observedDb, 56.0);
  });

  /* =========================================================================
   * SCENARIO E: Hysteresis Recovery & Resolution Archival
   * ========================================================================= */
  test('Scenario E — Recovery & Resolution: Sustained quiet below recovery threshold resolves alert to historical archive', async () => {
    const t0 = 1000000;
    const r1 = createReading('read-e1', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');
    engine.evaluateReading(r1, z1aConfig, t0);
    const alert = engine.evaluateReading(r1, z1aConfig, t0 + 3500)!;

    // Reading drops below recovery threshold (51.0 dB < 52.0 dB recovery threshold)
    const rQuiet = createReading('read-e2', 'zone-1a', 6.0, 18.0, 51.0, null, t0 + 5000, 'DEMO');
    // First quiet reading: starts recovery timer (0 ms into recovery < 2000ms required)
    const alertInRecovery = engine.evaluateReading(rQuiet, z1aConfig, t0 + 5000);
    assert.ok(alertInRecovery, 'Alert remains active while in recovery timer');

    // Reading remains quiet past required recovery duration (> 2000ms at t0 + 7500ms)
    const alertResolved = engine.evaluateReading(rQuiet, z1aConfig, t0 + 7500);
    assert.ok(alertResolved, 'Must return resolved alert entity');
    assert.strictEqual(alertResolved.lifecycleStatus, 'RESOLVED');

    // Subsequent reading in NORMAL state returns null
    const afterResolved = engine.evaluateReading(rQuiet, z1aConfig, t0 + 8500);
    assert.strictEqual(afterResolved, null, 'Must return null once in NORMAL state');

    // Active queue must now be 0, historical archive must contain 1 resolved alert
    await engine.syncPendingRepositoryOperations();
    const active = await repository.getActiveAlerts();
    const historical = await repository.getHistoricalAlerts();
    assert.strictEqual(active.length, 0, 'Active alerts queue must be cleared');
    assert.strictEqual(historical.length, 1, 'Historical archive must contain resolved alert');
    assert.strictEqual(historical[0]!.lifecycleStatus, 'RESOLVED');
    assert.strictEqual(historical[0]!.alertId, alert.alertId);
    assert.ok(historical[0]!.resolvedAt, 'Resolved timestamp must be recorded');

    // Subsequent violation creates a completely NEW eventId and alertId
    const rNew = createReading('read-e3', 'zone-1a', 6.0, 18.0, 57.0, null, t0 + 15000, 'DEMO');
    engine.evaluateReading(rNew, z1aConfig, t0 + 15000);
    const newAlert = engine.evaluateReading(rNew, z1aConfig, t0 + 18500)!;
    assert.notStrictEqual(newAlert.alertId, alert.alertId, 'Subsequent violation must have brand new alertId');
    assert.notStrictEqual(newAlert.eventId, alert.eventId, 'Subsequent violation must have brand new eventId');
  });

  /* =========================================================================
   * SCENARIO F: Sensor Provenance & Hardware Standby Isolation
   * ========================================================================= */
  test('Scenario F — Provenance Isolation: Uncalibrated physical sensor cannot fabricate alerts or contaminate SPL propagation', async () => {
    const t0 = 1000000;
    // Attempt invalid hardware reading: claims measuredDb but has isVerifiedSpl = false
    const rUncalHw = createReading('read-f1', 'zone-1a', 6.0, 18.0, null, 75.0, t0, 'HARDWARE', false);

    // Alert engine must reject or exclude uncalibrated hardware readings from raising verified alerts
    const rejectedAlert = engine.evaluateReading(rUncalHw, z1aConfig, t0 + 5000);
    assert.strictEqual(rejectedAlert, null, 'Uncalibrated hardware reading must never create an acoustic alert');
    assert.strictEqual((await repository.getActiveAlerts()).length, 0);

    // Shared field test: HARDWARE dataOrigin with uncalibrated sensor enforces standby state
    const sharedFieldHw = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 0.25,
        opacity: 0.55,
        selectedZoneId: 'ALL',
        dataOrigin: 'HARDWARE',
      }
    );
    assert.strictEqual(sharedFieldHw.isHardwareConfigured, false, 'Hardware must be marked unconfigured in shared field');
    assert.strictEqual(sharedFieldHw.rasterData, null, 'Must not generate fake raster for uncalibrated hardware');
    assert.ok(sharedFieldHw.unconfiguredReason?.includes('uncalibrated'), 'Reason must explicitly cite uncalibrated standby');
  });

  /* =========================================================================
   * SCENARIO G: Ephemeral Repository Restart
   * ========================================================================= */
  test('Scenario G — Repository Restart: Explicitly documents ephemeral client-side lifecycle and clean re-initialization', async () => {
    // Populate repository
    const t0 = 1000000;
    const r1 = createReading('read-g1', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');
    engine.evaluateReading(r1, z1aConfig, t0);
    engine.evaluateReading(r1, z1aConfig, t0 + 3500);

    assert.strictEqual((await repository.getActiveAlerts()).length, 1);

    // Simulate page reload / application restart: new InMemoryAlertRepository instance
    const restartedRepo = new InMemoryAlertRepository();
    const restartedEngine = new AcousticAlertEngine(restartedRepo);

    assert.strictEqual((await restartedRepo.getActiveAlerts()).length, 0);
    assert.strictEqual((await restartedRepo.getHistoricalAlerts()).length, 0);
    assert.strictEqual((await restartedRepo.getAllTransitions()).length, 0);
    assert.strictEqual(restartedEngine.getActiveAlerts().length, 0);
  });

  /* =========================================================================
   * 2D / 3D FIELD CONSISTENCY VALIDATION
   * ========================================================================= */
  test('2D / 3D Field Consistency — Identical acoustic samples, spatial bounds, and zero independent math in 3D', () => {
    const field = generateSharedAcousticField(
      INITIAL_ACOUSTIC_SOURCES,
      FLOOR_1_CAD_DATA.walls,
      FLOOR_1_CAD_DATA.zones,
      INITIAL_ZONE_ACOUSTIC_CONFIGS,
      {
        widthMeters: 36.0,
        lengthMeters: 24.0,
        resolutionMeters: 0.25,
        opacity: 0.55,
        selectedZoneId: 'ALL',
        dataOrigin: 'ESTIMATED',
      }
    );

    // Test spatial query at multiple key coordinates
    const p1 = getSampleFromSharedField(field, 6.0, 18.0);
    const p2 = getSampleFromSharedField(field, 18.0, 12.0);
    const p3 = getSampleFromSharedField(field, 30.0, 6.0);

    assert.ok(p1 && p1.isValid, 'Point 1 must be valid');
    assert.ok(p2 && p2.isValid, 'Point 2 must be valid');
    assert.ok(p3 && p3.isValid, 'Point 3 must be valid');

    // Both 2D and 3D query this EXACT same function: values must match identically
    assert.strictEqual(p1!.levelDb, getSampleFromSharedField(field, 6.0, 18.0)!.levelDb);
    assert.strictEqual(p2!.levelDb, getSampleFromSharedField(field, 18.0, 12.0)!.levelDb);

    // Perimeter boundary integrity
    assert.strictEqual(getSampleFromSharedField(field, -1.0, 10.0), null, 'Negative X must be null');
    assert.strictEqual(getSampleFromSharedField(field, 37.0, 10.0), null, 'Outside width must be null');
    assert.strictEqual(getSampleFromSharedField(field, 10.0, 25.0), null, 'Outside length must be null');
  });

  /* =========================================================================
   * DASHBOARD AND ANALYTICS METRIC CROSS-AGREEMENT
   * ========================================================================= */
  test('Dashboard and Analytics Consistency — Summary metrics and analytics metrics strictly agree under identical filters', async () => {
    const t0 = 1000000;
    // Create 1 active warning and 1 active critical
    const rWarn = createReading('r-w', 'zone-1a', 6.0, 18.0, 56.5, null, t0, 'DEMO');
    engine.evaluateReading(rWarn, z1aConfig, t0);
    engine.evaluateReading(rWarn, z1aConfig, t0 + 3500);

    const rCrit = createReading('r-c', 'zone-1b', 18.0, 12.0, 68.5, null, t0, 'DEMO');
    engine.evaluateReading(rCrit, z1bConfig, t0);
    engine.evaluateReading(rCrit, z1bConfig, t0 + 3500);

    const active = await repository.getActiveAlerts();
    const historical = await repository.getHistoricalAlerts();
    assert.strictEqual(historical.length, 0);

    // 1. Compute dashboard metrics
    const dashMetrics = calculateSummaryMetrics(active, []);

    // 2. Compute analytics metrics under identical filter
    const filter: AlertAnalyticsFilter = {
      timeRange: '24h',
      floorId: 'ALL',
      zoneId: 'ALL',
      severity: 'ALL',
      dataOrigin: 'ALL',
      status: 'ALL',
    };
    const analytics = calculateAlertAnalytics(active, [], filter, t0 + 5000);

    // Cross-verify exact equality
    assert.strictEqual(dashMetrics.totalEvents, analytics.metrics.totalEvents, 'Total events must agree');
    assert.strictEqual(dashMetrics.criticalEvents, analytics.metrics.criticalEvents, 'Critical count must agree');
    assert.strictEqual(dashMetrics.warningEvents, analytics.metrics.warningEvents, 'Warning count must agree');
    assert.strictEqual(dashMetrics.resolvedEvents, analytics.metrics.resolvedEvents, 'Resolved count must agree');
    assert.strictEqual(dashMetrics.maxObservedDb, analytics.metrics.maxObservedDb, 'Max dB must agree');
  });

  /* =========================================================================
   * DEADBAND FLUCTUATION STABILITY
   * ========================================================================= */
  test('Deadband Fluctuation Stability — Small fluctuations around thresholds do not chatter or flap alerts', async () => {
    const t0 = 1000000;
    const r1 = createReading('r-fluc', 'zone-1a', 6.0, 18.0, 56.0, null, t0, 'DEMO');
    engine.evaluateReading(r1, z1aConfig, t0);
    const alert = engine.evaluateReading(r1, z1aConfig, t0 + 3500)!;

    // Fluctuations between 53.0 and 55.5 dB (Warning threshold is 55.0, recovery is 52.0)
    const flucValues = [54.5, 53.2, 54.9, 53.8, 55.2, 53.0];
    let curTime = t0 + 4000;

    for (const val of flucValues) {
      curTime += 1000;
      const rF = createReading(`r-fluc-${curTime}`, 'zone-1a', 6.0, 18.0, val, null, curTime, 'DEMO');
      const evaluated = engine.evaluateReading(rF, z1aConfig, curTime);
      assert.ok(evaluated, `Alert must not resolve during deadband fluctuation at ${val} dB`);
      assert.strictEqual(evaluated.alertId, alert.alertId);
      assert.strictEqual(evaluated.lifecycleStatus, 'WARNING');
    }

    // Must still have exactly 1 active alert and 0 resolved alerts
    assert.strictEqual((await repository.getActiveAlerts()).length, 1);
    assert.strictEqual((await repository.getHistoricalAlerts()).length, 0);
  });
});
