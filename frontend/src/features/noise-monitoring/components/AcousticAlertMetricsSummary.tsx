/**
 * SILENTRA — Acoustic Alert Metrics Summary
 * 
 * Displays 5 compact enterprise KPI cards for the alert dashboard:
 * - Total Active Alerts
 * - Critical Alerts
 * - Warning Alerts
 * - Acknowledged Alerts
 * - Resolved Events
 * 
 * All values are computed dynamically from the canonical alert repository.
 */

import React from 'react';
import { 
  AlertTriangle, 
  AlertCircle, 
  CheckCircle2, 
  History, 
  BellRing 
} from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';
import { cn } from '../../../lib/utils';

interface MetricCardProps {
  label: string;
  value: number;
  subValue: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor?: string;
  borderColor?: string;
  bgLight?: string;
  textColor?: string;
  iconColor?: string;
}

const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  subValue,
  icon: Icon,
  bgLight = 'bg-white',
  borderColor = 'border-surface-border',
  textColor = 'text-surface-charcoal',
  iconColor = 'text-forest',
}) => {
  return (
    <div className={cn("p-3.5 rounded-lg border shadow-sm transition-all flex flex-col justify-between", bgLight, borderColor)}>
      <div className="flex items-start justify-between mb-1.5">
        <span className="text-xs font-medium text-surface-charcoal/70 uppercase tracking-wider">{label}</span>
        <div className={cn("p-1.5 rounded-md bg-surface-grey shrink-0", iconColor)}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cn("text-2xl font-bold tracking-tight font-sans", textColor)}>{value}</span>
      </div>
      <p className="text-[11px] text-surface-charcoal/60 mt-1 truncate">{subValue}</p>
    </div>
  );
};

export const AcousticAlertMetricsSummary: React.FC = () => {
  const { metrics } = useAcousticAlertStore();

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
      {/* 1. Total Active Alerts */}
      <MetricCard
        label="Active Alerts"
        value={metrics.totalActive}
        subValue={metrics.totalActive === 0 ? "All zones within limits" : `${metrics.totalActive} active noise breach${metrics.totalActive > 1 ? 'es' : ''}`}
        icon={BellRing}
        textColor={metrics.totalActive > 0 ? "text-forest" : "text-surface-charcoal"}
        iconColor={metrics.totalActive > 0 ? "text-forest" : "text-surface-charcoal/60"}
        borderColor={metrics.totalActive > 0 ? "border-forest/30" : "border-surface-border"}
      />

      {/* 2. Critical Violations */}
      <MetricCard
        label="Critical Violations"
        value={metrics.criticalCount}
        subValue="Exceeds zone critical limit"
        icon={AlertTriangle}
        textColor={metrics.criticalCount > 0 ? "text-[#D95757]" : "text-surface-charcoal"}
        iconColor={metrics.criticalCount > 0 ? "text-[#D95757]" : "text-surface-charcoal/60"}
        borderColor={metrics.criticalCount > 0 ? "border-[#D95757]/40" : "border-surface-border"}
      />

      {/* 3. Warning Level */}
      <MetricCard
        label="Warning Level"
        value={metrics.warningCount}
        subValue="Approaching ceiling threshold"
        icon={AlertCircle}
        textColor={metrics.warningCount > 0 ? "text-[#D9A441]" : "text-surface-charcoal"}
        iconColor={metrics.warningCount > 0 ? "text-[#D9A441]" : "text-surface-charcoal/60"}
        borderColor={metrics.warningCount > 0 ? "border-[#D9A441]/40" : "border-surface-border"}
      />

      {/* 4. Acknowledged Alerts */}
      <MetricCard
        label="Acknowledged"
        value={metrics.acknowledgedCount}
        subValue="Staff handling investigation"
        icon={CheckCircle2}
        textColor="text-forest"
        iconColor="text-forest"
        borderColor="border-forest/20"
      />

      {/* 5. Resolved Events */}
      <MetricCard
        label="Resolved History"
        value={metrics.resolvedRecentCount}
        subValue="Cleared via hysteresis recovery"
        icon={History}
        textColor="text-surface-charcoal/80"
        iconColor="text-surface-charcoal/60"
      />
    </div>
  );
};
