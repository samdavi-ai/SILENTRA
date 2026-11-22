/**
 * SILENTRA — Acoustic Alert Analytics & Aggregation Engine
 * 
 * Pure mathematical and analytical calculation engine for acoustic violations:
 * - Deterministic, zero-side-effect computation over canonical alert and transition records.
 * - Strict Data Origin partitioning (HARDWARE, DEMO, ESTIMATED).
 * - Exact KPI formulas (Total, Critical, Warning, Exceedance Duration, Max dB, Recovery).
 * - Time-series bucketing with hourly and daily resolution.
 * - Zone comparison matrix for ZN-01A, ZN-01B, and ZN-01C.
 * - Monotonic transition rate calculations (Escalation, De-escalation, Acknowledgement).
 * - Honest handling of sparse, zero, or unverified hardware states without fake curves.
 */

import { 
  AcousticAlert, 
  AcousticAlertTransition 
} from '../../../types/acoustic.ts';
import { 
  AlertAnalyticsFilter, 
  AlertAnalyticsResult, 
  AnalyticsSummaryMetrics, 
  DurationSeverityMetrics, 
  TimeSeriesBucket, 
  ZoneAnalyticsSummary 
} from './types.ts';

export const MONITORED_ZONE_REGISTRY: Record<string, { code: string; name: string }> = {
  'zone-1a': { code: 'ZN-01A', name: 'Quiet Study Carrels' },
  'zone-1b': { code: 'ZN-01B', name: 'Central Stacks & Reference Desks' },
  'zone-1c': { code: 'ZN-01C', name: 'Collaborative Study Pods' },
};

export function formatDurationMs(ms: number): string {
  if (ms <= 0 || isNaN(ms)) return '0s';
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  if (remainingSeconds === 0) {
    return `${minutes}m`;
  }
  return `${minutes}m ${remainingSeconds.toString().padStart(2, '0')}s`;
}

/**
 * Deduplicate alerts across active and historical collections by stable eventId / alertId.
 * If duplicates occur, preserves the latest version or update timestamp.
 */
export function deduplicateAlerts(alerts: AcousticAlert[]): AcousticAlert[] {
  const alertMap = new Map<string, AcousticAlert>();

  for (const alert of alerts) {
    if (!alert || !alert.alertId) continue;
    const key = alert.eventId || alert.alertId;
    const existing = alertMap.get(key);
    if (!existing) {
      alertMap.set(key, alert);
    } else {
      // Pick newer version or newer lastUpdateTimestamp
      const existingVer = existing.version || 0;
      const incomingVer = alert.version || 0;
      if (incomingVer > existingVer) {
        alertMap.set(key, alert);
      } else if (incomingVer === existingVer) {
        const existingTime = new Date(existing.lastUpdateTimestamp || 0).getTime();
        const incomingTime = new Date(alert.lastUpdateTimestamp || 0).getTime();
        if (incomingTime > existingTime) {
          alertMap.set(key, alert);
        }
      }
    }
  }

  return Array.from(alertMap.values());
}

/**
 * Filter alerts based on the analytics filter parameters.
 */
export function filterAlertsForAnalytics(
  alerts: AcousticAlert[],
  filter: AlertAnalyticsFilter,
  referenceNowMs: number = Date.now()
): AcousticAlert[] {
  // Determine time bounds
  let fromMs = 0;
  let toMs = referenceNowMs;

  switch (filter.timeRange) {
    case '24h':
      fromMs = referenceNowMs - 24 * 60 * 60 * 1000;
      break;
    case '7d':
      fromMs = referenceNowMs - 7 * 24 * 60 * 60 * 1000;
      break;
    case '30d':
      fromMs = referenceNowMs - 30 * 24 * 60 * 60 * 1000;
      break;
    case 'custom':
      if (filter.customStartDate) {
        const start = new Date(filter.customStartDate).getTime();
        if (!isNaN(start)) fromMs = start;
      }
      if (filter.customEndDate) {
        const end = new Date(filter.customEndDate).getTime();
        if (!isNaN(end)) toMs = end;
      }
      break;
  }

  return alerts.filter((alert) => {
    // 1. Data Origin & Calibration Validation
    if (filter.dataOrigin !== 'ALL') {
      if (alert.dataOrigin !== filter.dataOrigin) {
        return false;
      }
      // Strict Provenance: physical HARDWARE alerts must possess verified SPL calibration
      if (filter.dataOrigin === 'HARDWARE' && !alert.isVerifiedSpl) {
        return false;
      }
    } else {
      // In ALL mode, uncalibrated hardware readings cannot claim valid alert status
      if (alert.dataOrigin === 'HARDWARE' && !alert.isVerifiedSpl) {
        return false;
      }
    }

    // 2. Timestamp Validation & Boundary Handling
    const alertTime = new Date(alert.startTimestamp).getTime();
    if (isNaN(alertTime)) {
      // Discard invalid timestamps
      return false;
    }
    if (alertTime < fromMs || alertTime > toMs) {
      return false;
    }

    // 3. Floor Filter
    if (filter.floorId !== 'ALL' && alert.floorId !== filter.floorId) {
      return false;
    }

    // 4. Zone Filter
    if (filter.zoneId !== 'ALL' && alert.zoneId !== filter.zoneId) {
      return false;
    }

    // 5. Severity Filter
    if (filter.severity !== 'ALL') {
      const matchSeverity = alert.alertSeverity === filter.severity || alert.alertLevel === filter.severity;
      if (!matchSeverity) return false;
    }

    // 6. Lifecycle Status Filter
    if (filter.status !== 'ALL') {
      if (filter.status === 'ACTIVE' && alert.lifecycleStatus === 'RESOLVED') {
        return false;
      }
      if (filter.status === 'RESOLVED' && alert.lifecycleStatus !== 'RESOLVED') {
        return false;
      }
      if (filter.status === 'ACKNOWLEDGED' && alert.acknowledgementStatus !== 'ACKNOWLEDGED') {
        return false;
      }
    }

    // 7. Search Query
    if (filter.searchQuery && filter.searchQuery.trim() !== '') {
      const q = filter.searchQuery.toLowerCase();
      const matchId = (alert.alertId || '').toLowerCase().includes(q) || (alert.eventId || '').toLowerCase().includes(q);
      const matchZone = (alert.zoneCode || '').toLowerCase().includes(q);
      const matchNotes = (alert.notes || '').toLowerCase().includes(q);
      if (!matchId && !matchZone && !matchNotes) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Compute primary summary metrics from filtered alert set.
 */
export function calculateSummaryMetrics(
  alerts: AcousticAlert[],
  transitions: AcousticAlertTransition[] = []
): AnalyticsSummaryMetrics {
  const totalEvents = alerts.length;
  if (totalEvents === 0) {
    return {
      totalEvents: 0,
      criticalEvents: 0,
      warningEvents: 0,
      resolvedEvents: 0,
      activeEvents: 0,
      avgExceedanceDurationMs: 0,
      formattedAvgExceedanceDuration: '0s',
      maxExceedanceDurationMs: 0,
      formattedMaxExceedanceDuration: '0s',
      maxObservedDb: 0,
      avgResolutionDurationMs: 0,
      formattedAvgResolutionDuration: '0s',
      avgRecoveryDurationMs: 0,
      formattedAvgRecoveryDuration: '0s',
      mostFrequentlyAffectedZone: null,
      escalationCount: 0,
      escalationRatePct: 0,
      deEscalationCount: 0,
      deEscalationRatePct: 0,
      acknowledgementCount: 0,
      acknowledgementRatePct: 0,
    };
  }

  // Event Severity Partition
  const criticalEvents = alerts.filter(
    (a) => a.alertSeverity === 'CRITICAL' || a.alertLevel === 'CRITICAL'
  ).length;
  const warningEvents = alerts.filter(
    (a) => a.alertSeverity === 'WARNING' || a.alertLevel === 'WARNING'
  ).length;
  const resolvedEvents = alerts.filter((a) => a.lifecycleStatus === 'RESOLVED').length;
  const activeEvents = totalEvents - resolvedEvents;

  // Durations
  const validDurationAlerts = alerts.filter((a) => a.durationMs > 0);
  const totalDurationMs = validDurationAlerts.reduce((sum, a) => sum + a.durationMs, 0);
  const avgExceedanceDurationMs = validDurationAlerts.length > 0 
    ? Math.round(totalDurationMs / validDurationAlerts.length) 
    : 0;

  const maxExceedanceDurationMs = alerts.reduce((max, a) => Math.max(max, a.durationMs || 0), 0);

  // Peak Observed Decibels
  const maxObservedDb = alerts.reduce(
    (max, a) => Math.max(max, a.maxObservedDb || a.observedDb || 0), 
    0
  );

  // Resolution Duration (for resolved events)
  const resolvedAlerts = alerts.filter((a) => a.lifecycleStatus === 'RESOLVED');
  let totalResolutionDurationMs = 0;
  let resolvedWithDurationCount = 0;

  for (const a of resolvedAlerts) {
    if (a.resolvedAt && a.startTimestamp) {
      const resMs = new Date(a.resolvedAt).getTime();
      const startMs = new Date(a.startTimestamp).getTime();
      if (!isNaN(resMs) && !isNaN(startMs) && resMs >= startMs) {
        totalResolutionDurationMs += (resMs - startMs);
        resolvedWithDurationCount++;
        continue;
      }
    }
    if (a.durationMs > 0) {
      totalResolutionDurationMs += a.durationMs;
      resolvedWithDurationCount++;
    }
  }

  const avgResolutionDurationMs = resolvedWithDurationCount > 0
    ? Math.round(totalResolutionDurationMs / resolvedWithDurationCount)
    : 0;

  // Recovery Duration
  const recoveryAlerts = alerts.filter((a) => (a.recoveryDurationMs || 0) > 0);
  const totalRecoveryMs = recoveryAlerts.reduce((sum, a) => sum + (a.recoveryDurationMs || 0), 0);
  const avgRecoveryDurationMs = recoveryAlerts.length > 0
    ? Math.round(totalRecoveryMs / recoveryAlerts.length)
    : 0;

  // Most Frequently Affected Zone
  const zoneCounts: Record<string, { code: string; count: number }> = {};
  for (const a of alerts) {
    if (!zoneCounts[a.zoneId]) {
      zoneCounts[a.zoneId] = {
        code: a.zoneCode || MONITORED_ZONE_REGISTRY[a.zoneId]?.code || a.zoneId,
        count: 0,
      };
    }
    zoneCounts[a.zoneId]!.count++;
  }

  let topZoneId: string | null = null;
  let topZoneCode = '';
  let topZoneCount = 0;

  for (const [zId, entry] of Object.entries(zoneCounts)) {
    if (entry.count > topZoneCount) {
      topZoneCount = entry.count;
      topZoneId = zId;
      topZoneCode = entry.code;
    }
  }

  const mostFrequentlyAffectedZone = topZoneId ? {
    zoneId: topZoneId,
    zoneCode: topZoneCode,
    count: topZoneCount,
  } : null;

  // Transitions: Escalations, De-escalations, Acknowledgements
  const alertIdSet = new Set(alerts.map((a) => a.alertId));
  const eventIdSet = new Set(alerts.map((a) => a.eventId));

  const relevantTransitions = transitions.filter(
    (t) => alertIdSet.has(t.alertId) || eventIdSet.has(t.eventId)
  );

  const escalatedEvents = new Set<string>();
  const deEscalatedEvents = new Set<string>();
  const acknowledgedEvents = new Set<string>();

  for (const t of relevantTransitions) {
    const eventKey = t.eventId || t.alertId;
    if (t.previousSeverity === 'WARNING' && t.newSeverity === 'CRITICAL') {
      escalatedEvents.add(eventKey);
    }
    if (t.previousSeverity === 'CRITICAL' && t.newSeverity === 'WARNING') {
      deEscalatedEvents.add(eventKey);
    }
    if (t.newStatus === 'ACKNOWLEDGED') {
      acknowledgedEvents.add(eventKey);
    }
  }

  // Also include alerts flagged as acknowledged in the alert entity
  for (const a of alerts) {
    if (a.acknowledgementStatus === 'ACKNOWLEDGED') {
      acknowledgedEvents.add(a.eventId || a.alertId);
    }
  }

  const escalationCount = escalatedEvents.size;
  const escalationRatePct = totalEvents > 0 ? Number(((escalationCount / totalEvents) * 100).toFixed(1)) : 0;

  const deEscalationCount = deEscalatedEvents.size;
  const deEscalationRatePct = totalEvents > 0 ? Number(((deEscalationCount / totalEvents) * 100).toFixed(1)) : 0;

  const acknowledgementCount = acknowledgedEvents.size;
  const acknowledgementRatePct = totalEvents > 0 ? Number(((acknowledgementCount / totalEvents) * 100).toFixed(1)) : 0;

  return {
    totalEvents,
    criticalEvents,
    warningEvents,
    resolvedEvents,
    activeEvents,
    avgExceedanceDurationMs,
    formattedAvgExceedanceDuration: formatDurationMs(avgExceedanceDurationMs),
    maxExceedanceDurationMs,
    formattedMaxExceedanceDuration: formatDurationMs(maxExceedanceDurationMs),
    maxObservedDb: Number(maxObservedDb.toFixed(1)),
    avgResolutionDurationMs,
    formattedAvgResolutionDuration: formatDurationMs(avgResolutionDurationMs),
    avgRecoveryDurationMs,
    formattedAvgRecoveryDuration: formatDurationMs(avgRecoveryDurationMs),
    mostFrequentlyAffectedZone,
    escalationCount,
    escalationRatePct,
    deEscalationCount,
    deEscalationRatePct,
    acknowledgementCount,
    acknowledgementRatePct,
  };
}

/**
 * Aggregate alerts into time-series buckets for trend visualization.
 */
export function aggregateTimeSeriesBuckets(
  alerts: AcousticAlert[],
  filter: AlertAnalyticsFilter,
  referenceNowMs: number = Date.now()
): TimeSeriesBucket[] {
  let bucketIntervalMs = 60 * 60 * 1000; // default 1 hour
  let numBuckets = 24;
  let startMs = referenceNowMs - 24 * 60 * 60 * 1000;
  let isDaily = false;

  if (filter.timeRange === '7d') {
    bucketIntervalMs = 24 * 60 * 60 * 1000;
    numBuckets = 7;
    startMs = referenceNowMs - 7 * 24 * 60 * 60 * 1000;
    isDaily = true;
  } else if (filter.timeRange === '30d') {
    bucketIntervalMs = 24 * 60 * 60 * 1000;
    numBuckets = 30;
    startMs = referenceNowMs - 30 * 24 * 60 * 60 * 1000;
    isDaily = true;
  } else if (filter.timeRange === 'custom') {
    const s = filter.customStartDate ? new Date(filter.customStartDate).getTime() : startMs;
    const e = filter.customEndDate ? new Date(filter.customEndDate).getTime() : referenceNowMs;
    const diff = Math.max(1000, e - s);
    if (diff <= 48 * 60 * 60 * 1000) {
      bucketIntervalMs = 60 * 60 * 1000;
      numBuckets = Math.max(1, Math.ceil(diff / bucketIntervalMs));
      isDaily = false;
    } else {
      bucketIntervalMs = 24 * 60 * 60 * 1000;
      numBuckets = Math.max(1, Math.min(60, Math.ceil(diff / bucketIntervalMs)));
      isDaily = true;
    }
    startMs = s;
  }

  // Initialize buckets
  const buckets: TimeSeriesBucket[] = [];
  for (let i = 0; i < numBuckets; i++) {
    const bStart = startMs + i * bucketIntervalMs;
    const bDate = new Date(bStart);
    
    let displayLabel = '';
    if (isDaily) {
      displayLabel = bDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } else {
      displayLabel = bDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
    }

    buckets.push({
      bucketKey: bDate.toISOString(),
      displayLabel,
      timestampMs: bStart,
      warningCount: 0,
      criticalCount: 0,
      resolvedCount: 0,
      totalCount: 0,
      peakDb: null,
      events: [],
    });
  }

  // Assign alerts to buckets
  for (const alert of alerts) {
    const alertTime = new Date(alert.startTimestamp).getTime();
    if (isNaN(alertTime)) continue;

    const bucketIndex = Math.floor((alertTime - startMs) / bucketIntervalMs);
    if (bucketIndex >= 0 && bucketIndex < buckets.length) {
      const b = buckets[bucketIndex]!;
      b.events.push(alert);
      b.totalCount++;

      const isCrit = alert.alertSeverity === 'CRITICAL' || alert.alertLevel === 'CRITICAL';
      if (isCrit) {
        b.criticalCount++;
      } else {
        b.warningCount++;
      }

      if (alert.lifecycleStatus === 'RESOLVED') {
        b.resolvedCount++;
      }

      const alertPeak = alert.maxObservedDb || alert.observedDb || 0;
      if (b.peakDb === null || alertPeak > b.peakDb) {
        b.peakDb = Number(alertPeak.toFixed(1));
      }
    }
  }

  return buckets;
}

/**
 * Aggregate alert metrics across configured architectural zones.
 */
export function aggregateZoneComparison(alerts: AcousticAlert[]): ZoneAnalyticsSummary[] {
  const zoneEntries = Object.entries(MONITORED_ZONE_REGISTRY);

  return zoneEntries.map(([zoneId, meta]) => {
    const zoneAlerts = alerts.filter((a) => a.zoneId === zoneId);
    const totalEvents = zoneAlerts.length;

    if (totalEvents === 0) {
      return {
        zoneId,
        zoneCode: meta.code,
        zoneName: meta.name,
        totalEvents: 0,
        criticalEvents: 0,
        warningEvents: 0,
        avgDurationMs: 0,
        formattedAvgDuration: '0s',
        maxObservedDb: 0,
        hasEvents: false,
      };
    }

    const criticalEvents = zoneAlerts.filter(
      (a) => a.alertSeverity === 'CRITICAL' || a.alertLevel === 'CRITICAL'
    ).length;
    const warningEvents = zoneAlerts.filter(
      (a) => a.alertSeverity === 'WARNING' || a.alertLevel === 'WARNING'
    ).length;

    const validDurationAlerts = zoneAlerts.filter((a) => a.durationMs > 0);
    const totalDuration = validDurationAlerts.reduce((sum, a) => sum + a.durationMs, 0);
    const avgDurationMs = validDurationAlerts.length > 0 ? Math.round(totalDuration / validDurationAlerts.length) : 0;

    const maxObservedDb = zoneAlerts.reduce(
      (max, a) => Math.max(max, a.maxObservedDb || a.observedDb || 0), 
      0
    );

    return {
      zoneId,
      zoneCode: meta.code,
      zoneName: meta.name,
      totalEvents,
      criticalEvents,
      warningEvents,
      avgDurationMs,
      formattedAvgDuration: formatDurationMs(avgDurationMs),
      maxObservedDb: Number(maxObservedDb.toFixed(1)),
      hasEvents: true,
    };
  });
}

/**
 * Main coordinator: computes the complete provenance-aware analytics result.
 */
export function calculateAlertAnalytics(
  alerts: AcousticAlert[],
  transitions: AcousticAlertTransition[] = [],
  filter: AlertAnalyticsFilter,
  referenceNowMs: number = Date.now()
): AlertAnalyticsResult {
  // 1. Deduplicate records
  const uniqueAlerts = deduplicateAlerts(alerts);

  // 2. Filter records
  const matchingAlerts = filterAlertsForAnalytics(uniqueAlerts, filter, referenceNowMs);

  // 3. Compute Summary Metrics
  const metrics = calculateSummaryMetrics(matchingAlerts, transitions);

  // 4. Time-series Buckets
  const timeSeriesBuckets = aggregateTimeSeriesBuckets(matchingAlerts, filter, referenceNowMs);

  // 5. Zone Comparison Matrix
  const zoneSummaries = aggregateZoneComparison(matchingAlerts);

  // 6. Duration & Severity Metrics
  const durationSeverity: DurationSeverityMetrics = {
    avgExceedanceDurationMs: metrics.avgExceedanceDurationMs,
    formattedAvgExceedanceDuration: metrics.formattedAvgExceedanceDuration,
    maxExceedanceDurationMs: metrics.maxExceedanceDurationMs,
    formattedMaxExceedanceDuration: metrics.formattedMaxExceedanceDuration,
    avgRecoveryDurationMs: metrics.avgRecoveryDurationMs,
    formattedAvgRecoveryDuration: metrics.formattedAvgRecoveryDuration,
    escalationCount: metrics.escalationCount,
    escalationRatePct: metrics.escalationRatePct,
    deEscalationCount: metrics.deEscalationCount,
    deEscalationRatePct: metrics.deEscalationRatePct,
    acknowledgementCount: metrics.acknowledgementCount,
    acknowledgementRatePct: metrics.acknowledgementRatePct,
  };

  // 7. Provenance & Insufficient Data Handling
  let isInsufficientData = false;
  let insufficientDataReason: AlertAnalyticsResult['insufficientDataReason'] | undefined = undefined;

  if (filter.dataOrigin === 'HARDWARE') {
    isInsufficientData = true;
    insufficientDataReason = 'UNVERIFIED_HARDWARE_STANDBY';
  } else if (matchingAlerts.length === 0) {
    isInsufficientData = true;
    insufficientDataReason = uniqueAlerts.length === 0 ? 'ZERO_EVENTS' : 'FILTERED_OUT';
  } else if (matchingAlerts.length === 1) {
    // 1 alert is sparse for trend analysis, but still valid
    isInsufficientData = false;
    insufficientDataReason = 'SPARSE_DATA';
  }

  return {
    metrics,
    timeSeriesBuckets,
    zoneSummaries,
    durationSeverity,
    matchingAlerts,
    isInsufficientData,
    insufficientDataReason,
    selectedOrigin: filter.dataOrigin,
  };
}
