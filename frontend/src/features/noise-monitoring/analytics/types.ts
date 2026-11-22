/**
 * SILENTRA — Acoustic Alert Analytics Domain Types & Contracts
 * 
 * Defines the provenance-aware analytics and aggregation data structures:
 * - Time-range presets and custom boundaries.
 * - Dynamic summary KPIs (Total, Critical, Warning, Resolved, Durations, Max dB).
 * - Time-series bucketing for daily/hourly trends.
 * - Zone-level architectural comparison metrics.
 * - Duration, escalation, de-escalation, and acknowledgement analysis.
 * - Strict Data Origin partitioning (HARDWARE, DEMO, ESTIMATED).
 */

import { 
  AcousticAlert, 
  AlertSeverity, 
  AcousticDataOrigin 
} from '../../../types/acoustic.ts';

export type AnalyticsTimeRange = '24h' | '7d' | '30d' | 'custom';

export interface AlertAnalyticsFilter {
  timeRange: AnalyticsTimeRange;
  customStartDate?: string; // ISO 8601 UTC
  customEndDate?: string;   // ISO 8601 UTC
  floorId: 'ALL' | string;
  zoneId: 'ALL' | string;
  severity: 'ALL' | AlertSeverity;
  dataOrigin: 'ALL' | AcousticDataOrigin;
  status: 'ALL' | 'ACTIVE' | 'RESOLVED' | 'ACKNOWLEDGED';
  searchQuery?: string;
}

export interface AnalyticsSummaryMetrics {
  totalEvents: number;
  criticalEvents: number;
  warningEvents: number;
  resolvedEvents: number;
  activeEvents: number;
  avgExceedanceDurationMs: number;
  formattedAvgExceedanceDuration: string;
  maxExceedanceDurationMs: number;
  formattedMaxExceedanceDuration: string;
  maxObservedDb: number;
  avgResolutionDurationMs: number;
  formattedAvgResolutionDuration: string;
  avgRecoveryDurationMs: number;
  formattedAvgRecoveryDuration: string;
  mostFrequentlyAffectedZone: {
    zoneId: string;
    zoneCode: string;
    count: number;
  } | null;
  escalationCount: number;
  escalationRatePct: number;
  deEscalationCount: number;
  deEscalationRatePct: number;
  acknowledgementCount: number;
  acknowledgementRatePct: number;
}

export interface TimeSeriesBucket {
  bucketKey: string; // e.g. "2026-11-22T10:00:00.000Z"
  displayLabel: string; // "10:00" or "Nov 22"
  timestampMs: number;
  warningCount: number;
  criticalCount: number;
  resolvedCount: number;
  totalCount: number;
  peakDb: number | null; // null if zero events in bucket
  events: AcousticAlert[];
}

export interface ZoneAnalyticsSummary {
  zoneId: string;
  zoneCode: string;
  zoneName: string;
  totalEvents: number;
  criticalEvents: number;
  warningEvents: number;
  avgDurationMs: number;
  formattedAvgDuration: string;
  maxObservedDb: number;
  hasEvents: boolean;
}

export interface DurationSeverityMetrics {
  avgExceedanceDurationMs: number;
  formattedAvgExceedanceDuration: string;
  maxExceedanceDurationMs: number;
  formattedMaxExceedanceDuration: string;
  avgRecoveryDurationMs: number;
  formattedAvgRecoveryDuration: string;
  escalationCount: number;
  escalationRatePct: number;
  deEscalationCount: number;
  deEscalationRatePct: number;
  acknowledgementCount: number;
  acknowledgementRatePct: number;
}

export interface AlertAnalyticsResult {
  metrics: AnalyticsSummaryMetrics;
  timeSeriesBuckets: TimeSeriesBucket[];
  zoneSummaries: ZoneAnalyticsSummary[];
  durationSeverity: DurationSeverityMetrics;
  matchingAlerts: AcousticAlert[];
  isInsufficientData: boolean;
  insufficientDataReason?: 'ZERO_EVENTS' | 'UNVERIFIED_HARDWARE_STANDBY' | 'SPARSE_DATA' | 'FILTERED_OUT';
  selectedOrigin: 'ALL' | AcousticDataOrigin;
}
