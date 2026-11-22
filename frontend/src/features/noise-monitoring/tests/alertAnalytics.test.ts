/**
 * SILENTRA — Unit Tests: Phase 4.3.2 Acoustic Alert History & Analytics
 * 
 * Verifies all 15 required analytics functionality and mathematical integrity criteria:
 * 1. Total event calculation
 * 2. Severity distribution
 * 3. Provenance filtering
 * 4. Date range filtering
 * 5. Zone aggregation
 * 6. Average exceedance duration
 * 7. Maximum observed level
 * 8. Average resolution duration
 * 9. Escalation and de-escalation metrics
 * 10. Acknowledgement rate
 * 11. Duplicate event exclusion
 * 12. Missing or invalid timestamp handling
 * 13. Empty history behavior
 * 14. Insufficient data behavior
 * 15. Chart filtering consistency
 */

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { 
  AcousticAlert, 
  AcousticAlertTransition, 
  AcousticDataOrigin 
} from '../../../types/acoustic.ts';
import { 
  calculateAlertAnalytics, 
  deduplicateAlerts, 
  filterAlertsForAnalytics, 
  calculateSummaryMetrics, 
  aggregateTimeSeriesBuckets 
} from '../analytics/alertAnalyticsEngine.ts';
import { AlertAnalyticsFilter } from '../analytics/types.ts';

describe('Phase 4.3.2 — Acoustic Alert History & Analytics Engine Integrity', () => {
  const referenceNow = 1770000000000; // Fixed epoch ms for deterministic testing

  const createAlert = (
    id: string,
    zoneId: string,
    severity: 'WARNING' | 'CRITICAL',
    status: 'WARNING' | 'CRITICAL' | 'RESOLVED' | 'ACKNOWLEDGED',
    observedDb: number,
    startTimestampMs: number,
    durationMs: number,
    dataOrigin: AcousticDataOrigin = 'DEMO',
    isVerifiedSpl: boolean = false,
    opts?: Partial<AcousticAlert>
  ): AcousticAlert => ({
    alertId: id,
    eventId: `event-${id}`,
    floorId: 'floor-1',
    zoneId,
    zoneCode: zoneId === 'zone-1a' ? 'ZN-01A' : zoneId === 'zone-1b' ? 'ZN-01B' : 'ZN-01C',
    alertLevel: severity,
    alertSeverity: severity,
    lifecycleStatus: status,
    thresholdDb: severity === 'CRITICAL' ? 60.0 : 55.0,
    triggerThresholdDb: severity === 'CRITICAL' ? 60.0 : 55.0,
    recoveryThresholdDb: severity === 'CRITICAL' ? 58.0 : 52.0,
    observedDb,
    maxObservedDb: observedDb + 2.5,
    startTimestamp: new Date(startTimestampMs).toISOString(),
    lastUpdateTimestamp: new Date(startTimestampMs + durationMs).toISOString(),
    durationMs,
    cumulativeExceedanceDurationMs: durationMs,
    recoveryDurationMs: status === 'RESOLVED' ? 20000 : 0,
    dataOrigin,
    isVerifiedSpl,
    calibrationStatus: dataOrigin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : 'SYNTHETIC',
    measurementProvenance: {
      dataOrigin,
      calibrationStatus: dataOrigin === 'HARDWARE' ? (isVerifiedSpl ? 'FIELD_CALIBRATED' : 'UNCALIBRATED') : 'SYNTHETIC',
      isVerifiedSpl,
      sourceId: 'src-test-01',
    },
    sourceIds: ['src-test-01'],
    acknowledgementStatus: status === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : (status === 'RESOLVED' ? 'RESOLVED' : 'UNACKNOWLEDGED'),
    resolvedAt: status === 'RESOLVED' ? new Date(startTimestampMs + durationMs).toISOString() : undefined,
    version: 1,
    sequenceNumber: 1,
    ...opts,
  });

  const defaultFilter: AlertAnalyticsFilter = {
    timeRange: '7d',
    floorId: 'ALL',
    zoneId: 'ALL',
    severity: 'ALL',
    dataOrigin: 'ALL',
    status: 'ALL',
  };

  test('1. Total event calculation counts distinct events accurately', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000),
      createAlert('a2', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 7200000, 120000),
      createAlert('a3', 'zone-1c', 'WARNING', 'RESOLVED', 58.0, referenceNow - 10800000, 180000),
    ];

    const result = calculateAlertAnalytics(alerts, [], defaultFilter, referenceNow);
    assert.strictEqual(result.metrics.totalEvents, 3);
    assert.strictEqual(result.matchingAlerts.length, 3);
  });

  test('2. Severity distribution correctly partitions Warning versus Critical events', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000),
      createAlert('a2', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 7200000, 120000),
      createAlert('a3', 'zone-1a', 'CRITICAL', 'CRITICAL', 65.0, referenceNow - 10800000, 90000),
      createAlert('a4', 'zone-1c', 'WARNING', 'RESOLVED', 58.0, referenceNow - 14400000, 180000),
    ];

    const result = calculateAlertAnalytics(alerts, [], defaultFilter, referenceNow);
    assert.strictEqual(result.metrics.criticalEvents, 2);
    assert.strictEqual(result.metrics.warningEvents, 2);
    assert.strictEqual(result.metrics.totalEvents, 4);
  });

  test('3. Provenance filtering strictly isolates HARDWARE, DEMO, and ESTIMATED records', () => {
    const alerts: AcousticAlert[] = [
      // Uncalibrated hardware alert (isVerifiedSpl = false)
      createAlert('hw-uncal', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000, 'HARDWARE', false),
      // Calibrated hardware alert (isVerifiedSpl = true)
      createAlert('hw-cal', 'zone-1a', 'CRITICAL', 'CRITICAL', 62.0, referenceNow - 7200000, 120000, 'HARDWARE', true),
      // Synthetic demo alert
      createAlert('demo-01', 'zone-1b', 'WARNING', 'RESOLVED', 58.0, referenceNow - 10800000, 90000, 'DEMO', false),
      // Estimated alert
      createAlert('est-01', 'zone-1c', 'WARNING', 'WARNING', 57.0, referenceNow - 14400000, 45000, 'ESTIMATED', false),
    ];

    // Filter by HARDWARE: uncalibrated hardware must be excluded, only verified hardware counts
    const hwFilter: AlertAnalyticsFilter = { ...defaultFilter, dataOrigin: 'HARDWARE' };
    const hwResult = calculateAlertAnalytics(alerts, [], hwFilter, referenceNow);
    assert.strictEqual(hwResult.metrics.totalEvents, 1);
    assert.strictEqual(hwResult.matchingAlerts[0]!.alertId, 'hw-cal');
    assert.strictEqual(hwResult.isInsufficientData, true); // HARDWARE triggers standby notice

    // Filter by DEMO
    const demoFilter: AlertAnalyticsFilter = { ...defaultFilter, dataOrigin: 'DEMO' };
    const demoResult = calculateAlertAnalytics(alerts, [], demoFilter, referenceNow);
    assert.strictEqual(demoResult.metrics.totalEvents, 1);
    assert.strictEqual(demoResult.matchingAlerts[0]!.alertId, 'demo-01');

    // Filter by ESTIMATED
    const estFilter: AlertAnalyticsFilter = { ...defaultFilter, dataOrigin: 'ESTIMATED' };
    const estResult = calculateAlertAnalytics(alerts, [], estFilter, referenceNow);
    assert.strictEqual(estResult.metrics.totalEvents, 1);
    assert.strictEqual(estResult.matchingAlerts[0]!.alertId, 'est-01');
  });

  test('4. Date range filtering respects 24h, 7d, 30d, and custom boundaries', () => {
    const now = referenceNow;
    const alerts: AcousticAlert[] = [
      createAlert('a-recent', 'zone-1a', 'WARNING', 'WARNING', 56.0, now - 2 * 3600000, 60000), // 2 hours ago
      createAlert('a-3days', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, now - 3 * 86400000, 120000), // 3 days ago
      createAlert('a-15days', 'zone-1c', 'WARNING', 'RESOLVED', 58.0, now - 15 * 86400000, 90000), // 15 days ago
      createAlert('a-45days', 'zone-1a', 'WARNING', 'RESOLVED', 57.0, now - 45 * 86400000, 45000), // 45 days ago
    ];

    // 24h filter: only a-recent
    const res24h = calculateAlertAnalytics(alerts, [], { ...defaultFilter, timeRange: '24h' }, now);
    assert.strictEqual(res24h.metrics.totalEvents, 1);
    assert.strictEqual(res24h.matchingAlerts[0]!.alertId, 'a-recent');

    // 7d filter: a-recent and a-3days
    const res7d = calculateAlertAnalytics(alerts, [], { ...defaultFilter, timeRange: '7d' }, now);
    assert.strictEqual(res7d.metrics.totalEvents, 2);

    // 30d filter: a-recent, a-3days, a-15days (a-45days excluded)
    const res30d = calculateAlertAnalytics(alerts, [], { ...defaultFilter, timeRange: '30d' }, now);
    assert.strictEqual(res30d.metrics.totalEvents, 3);

    // Custom date range: exactly covering 10 to 20 days ago
    const customFilter: AlertAnalyticsFilter = {
      ...defaultFilter,
      timeRange: 'custom',
      customStartDate: new Date(now - 20 * 86400000).toISOString(),
      customEndDate: new Date(now - 10 * 86400000).toISOString(),
    };
    const resCustom = calculateAlertAnalytics(alerts, [], customFilter, now);
    assert.strictEqual(resCustom.metrics.totalEvents, 1);
    assert.strictEqual(resCustom.matchingAlerts[0]!.alertId, 'a-15days');
  });

  test('5. Zone aggregation correctly groups metrics for ZN-01A, ZN-01B, and ZN-01C', () => {
    const alerts: AcousticAlert[] = [
      createAlert('z1a-1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000),
      createAlert('z1a-2', 'zone-1a', 'CRITICAL', 'CRITICAL', 62.0, referenceNow - 7200000, 120000),
      createAlert('z1b-1', 'zone-1b', 'CRITICAL', 'RESOLVED', 68.0, referenceNow - 10800000, 180000),
      // zone-1c has zero events
    ];

    const result = calculateAlertAnalytics(alerts, [], defaultFilter, referenceNow);
    const zSummaries = result.zoneSummaries;

    const z1a = zSummaries.find((z) => z.zoneId === 'zone-1a')!;
    assert.strictEqual(z1a.totalEvents, 2);
    assert.strictEqual(z1a.criticalEvents, 1);
    assert.strictEqual(z1a.warningEvents, 1);
    assert.strictEqual(z1a.avgDurationMs, 90000);
    assert.strictEqual(z1a.hasEvents, true);

    const z1b = zSummaries.find((z) => z.zoneId === 'zone-1b')!;
    assert.strictEqual(z1b.totalEvents, 1);
    assert.strictEqual(z1b.criticalEvents, 1);
    assert.strictEqual(z1b.hasEvents, true);

    const z1c = zSummaries.find((z) => z.zoneId === 'zone-1c')!;
    assert.strictEqual(z1c.totalEvents, 0);
    assert.strictEqual(z1c.hasEvents, false);
    assert.strictEqual(z1c.maxObservedDb, 0);

    // Most frequently affected zone is zone-1a
    assert.strictEqual(result.metrics.mostFrequentlyAffectedZone?.zoneId, 'zone-1a');
  });

  test('6. Average exceedance duration is calculated mathematically without distortion', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 30000), // 30s
      createAlert('a2', 'zone-1a', 'CRITICAL', 'CRITICAL', 62.0, referenceNow - 7200000, 90000), // 90s
      createAlert('a3', 'zone-1b', 'WARNING', 'RESOLVED', 58.0, referenceNow - 10800000, 60000), // 60s
    ];

    const metrics = calculateSummaryMetrics(alerts);
    // (30000 + 90000 + 60000) / 3 = 60000 ms
    assert.strictEqual(metrics.avgExceedanceDurationMs, 60000);
    assert.strictEqual(metrics.formattedAvgExceedanceDuration, '1m');
    assert.strictEqual(metrics.maxExceedanceDurationMs, 90000);
  });

  test('7. Maximum observed level correctly identifies peak sound pressure level', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 30000, 'DEMO', false, { maxObservedDb: 58.5 }),
      createAlert('a2', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 7200000, 90000, 'DEMO', false, { maxObservedDb: 73.4 }),
      createAlert('a3', 'zone-1c', 'WARNING', 'RESOLVED', 58.0, referenceNow - 10800000, 60000, 'DEMO', false, { maxObservedDb: 61.2 }),
    ];

    const metrics = calculateSummaryMetrics(alerts);
    assert.strictEqual(metrics.maxObservedDb, 73.4);
  });

  test('8. Average resolution duration accurately computes time-to-resolution for resolved alerts', () => {
    const start1 = referenceNow - 3600000;
    const res1 = start1 + 120000; // 120s resolution
    const start2 = referenceNow - 7200000;
    const res2 = start2 + 240000; // 240s resolution

    const alerts: AcousticAlert[] = [
      createAlert('r1', 'zone-1a', 'WARNING', 'RESOLVED', 56.0, start1, 120000, 'DEMO', false, {
        resolvedAt: new Date(res1).toISOString(),
      }),
      createAlert('r2', 'zone-1b', 'CRITICAL', 'RESOLVED', 68.0, start2, 240000, 'DEMO', false, {
        resolvedAt: new Date(res2).toISOString(),
      }),
      // Active alert (must not distort resolution duration)
      createAlert('act-1', 'zone-1c', 'WARNING', 'WARNING', 57.0, referenceNow - 1000000, 50000),
    ];

    const metrics = calculateSummaryMetrics(alerts);
    // (120000 + 240000) / 2 = 180000 ms = 3 minutes
    assert.strictEqual(metrics.avgResolutionDurationMs, 180000);
    assert.strictEqual(metrics.formattedAvgResolutionDuration, '3m');
    assert.strictEqual(metrics.resolvedEvents, 2);
  });

  test('9. Escalation and de-escalation metrics evaluate transitions without double-counting', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 3600000, 60000),
      createAlert('a2', 'zone-1b', 'WARNING', 'WARNING', 57.0, referenceNow - 7200000, 120000),
    ];

    const transitions: AcousticAlertTransition[] = [
      // Event 1 escalated from WARNING to CRITICAL
      {
        transitionId: 't1',
        alertId: 'a1',
        eventId: 'event-a1',
        floorId: 'floor-1',
        zoneId: 'zone-1a',
        zoneCode: 'ZN-01A',
        previousStatus: 'WARNING',
        newStatus: 'ESCALATED',
        previousSeverity: 'WARNING',
        newSeverity: 'CRITICAL',
        triggeringReadingId: 'r1',
        observedDb: 68.0,
        thresholdDb: 60.0,
        transitionTimestamp: new Date(referenceNow - 3500000).toISOString(),
        transitionTimestampMs: referenceNow - 3500000,
        dataOrigin: 'DEMO',
        reason: 'Breach exceeded critical threshold',
        sequenceNumber: 2,
        version: 2,
      },
      // Event 1 has another duplicate transition (e.g. repeated reading)
      {
        transitionId: 't2',
        alertId: 'a1',
        eventId: 'event-a1',
        floorId: 'floor-1',
        zoneId: 'zone-1a',
        zoneCode: 'ZN-01A',
        previousStatus: 'WARNING',
        newStatus: 'ESCALATED',
        previousSeverity: 'WARNING',
        newSeverity: 'CRITICAL',
        triggeringReadingId: 'r2',
        observedDb: 69.0,
        thresholdDb: 60.0,
        transitionTimestamp: new Date(referenceNow - 3400000).toISOString(),
        transitionTimestampMs: referenceNow - 3400000,
        dataOrigin: 'DEMO',
        reason: 'Continued critical exceedance',
        sequenceNumber: 3,
        version: 3,
      },
      // Event 2 de-escalated from CRITICAL to WARNING
      {
        transitionId: 't3',
        alertId: 'a2',
        eventId: 'event-a2',
        floorId: 'floor-1',
        zoneId: 'zone-1b',
        zoneCode: 'ZN-01B',
        previousStatus: 'CRITICAL',
        newStatus: 'DE_ESCALATED',
        previousSeverity: 'CRITICAL',
        newSeverity: 'WARNING',
        triggeringReadingId: 'r3',
        observedDb: 57.0,
        thresholdDb: 60.0,
        transitionTimestamp: new Date(referenceNow - 7100000).toISOString(),
        transitionTimestampMs: referenceNow - 7100000,
        dataOrigin: 'DEMO',
        reason: 'Sound level dropped below critical recovery threshold',
        sequenceNumber: 2,
        version: 2,
      },
    ];

    const metrics = calculateSummaryMetrics(alerts, transitions);
    // Event a1 escalated once (deduplicated across t1 and t2) -> 1/2 = 50%
    assert.strictEqual(metrics.escalationCount, 1);
    assert.strictEqual(metrics.escalationRatePct, 50.0);
    // Event a2 de-escalated once -> 1/2 = 50%
    assert.strictEqual(metrics.deEscalationCount, 1);
    assert.strictEqual(metrics.deEscalationRatePct, 50.0);
  });

  test('10. Acknowledgement rate is calculated accurately across alerts and audit history', () => {
    const alerts: AcousticAlert[] = [
      createAlert('a1', 'zone-1a', 'WARNING', 'ACKNOWLEDGED', 56.0, referenceNow - 3600000, 60000),
      createAlert('a2', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 7200000, 120000),
      createAlert('a3', 'zone-1c', 'WARNING', 'RESOLVED', 58.0, referenceNow - 10800000, 180000),
      createAlert('a4', 'zone-1a', 'WARNING', 'WARNING', 57.0, referenceNow - 14400000, 45000),
    ];

    const metrics = calculateSummaryMetrics(alerts, []);
    // 1 acknowledged out of 4 total -> 25.0%
    assert.strictEqual(metrics.acknowledgementCount, 1);
    assert.strictEqual(metrics.acknowledgementRatePct, 25.0);
  });

  test('11. Duplicate event exclusion maintains single canonical event identity', () => {
    const alertV1 = createAlert('dup-1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000, 'DEMO', false, {
      version: 1,
      lastUpdateTimestamp: new Date(referenceNow - 3600000).toISOString(),
    });
    const alertV2 = createAlert('dup-1', 'zone-1a', 'CRITICAL', 'CRITICAL', 65.0, referenceNow - 3600000, 120000, 'DEMO', false, {
      version: 2,
      lastUpdateTimestamp: new Date(referenceNow - 3500000).toISOString(),
    });

    const deduplicated = deduplicateAlerts([alertV1, alertV2]);
    assert.strictEqual(deduplicated.length, 1);
    assert.strictEqual(deduplicated[0]!.version, 2);
    assert.strictEqual(deduplicated[0]!.alertSeverity, 'CRITICAL');
  });

  test('12. Missing or invalid timestamp handling safely excludes corrupt entries', () => {
    const alerts: AcousticAlert[] = [
      createAlert('valid-1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000),
      createAlert('invalid-ts', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, 0, 120000, 'DEMO', false, {
        startTimestamp: 'invalid-iso-string-not-a-date',
      }),
    ];

    const filtered = filterAlertsForAnalytics(alerts, defaultFilter, referenceNow);
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0]!.alertId, 'valid-1');
  });

  test('13. Empty history behavior returns deterministic zero metrics without throwing', () => {
    const result = calculateAlertAnalytics([], [], defaultFilter, referenceNow);
    assert.strictEqual(result.metrics.totalEvents, 0);
    assert.strictEqual(result.metrics.criticalEvents, 0);
    assert.strictEqual(result.metrics.warningEvents, 0);
    assert.strictEqual(result.metrics.avgExceedanceDurationMs, 0);
    assert.strictEqual(result.metrics.maxObservedDb, 0);
    assert.strictEqual(result.isInsufficientData, true);
    assert.strictEqual(result.insufficientDataReason, 'ZERO_EVENTS');
  });

  test('14. Insufficient data behavior cleanly flags sparse data without fake smoothing', () => {
    const singleAlert = [
      createAlert('single-1', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 3600000, 60000),
    ];

    const result = calculateAlertAnalytics(singleAlert, [], defaultFilter, referenceNow);
    assert.strictEqual(result.metrics.totalEvents, 1);
    assert.strictEqual(result.isInsufficientData, false);
    assert.strictEqual(result.insufficientDataReason, 'SPARSE_DATA');
  });

  test('15. Chart filtering consistency: time-series buckets align with matching alerts', () => {
    const alerts: AcousticAlert[] = [
      createAlert('b1-alert', 'zone-1a', 'WARNING', 'WARNING', 56.0, referenceNow - 1 * 3600000, 60000),
      createAlert('b2-alert', 'zone-1b', 'CRITICAL', 'CRITICAL', 68.0, referenceNow - 5 * 3600000, 120000),
    ];

    const filter24h: AlertAnalyticsFilter = { ...defaultFilter, timeRange: '24h' };
    const buckets = aggregateTimeSeriesBuckets(alerts, filter24h, referenceNow);

    const activeBuckets = buckets.filter((b) => b.totalCount > 0);
    assert.strictEqual(activeBuckets.length, 2);

    const totalInBuckets = buckets.reduce((sum, b) => sum + b.totalCount, 0);
    assert.strictEqual(totalInBuckets, alerts.length);

    // Each bucket with events contains the exact matching alert entity
    const b1 = activeBuckets.find((b) => b.events.some((e) => e.alertId === 'b1-alert'));
    assert.ok(b1);
    assert.strictEqual(b1!.warningCount, 1);
    assert.strictEqual(b1!.criticalCount, 0);
  });
});
