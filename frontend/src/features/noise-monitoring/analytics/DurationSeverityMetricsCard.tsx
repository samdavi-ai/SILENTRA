/**
 * SILENTRA — Duration, Severity & Lifecycle Transition Analysis Card
 * 
 * Computes and displays operational metrics derived from canonical alerts
 * and monotonic transition records:
 * - Average exceedance duration
 * - Maximum exceedance duration
 * - Average recovery time
 * - Warning-to-critical escalation frequency & rate
 * - Critical-to-warning de-escalation frequency & rate
 * - Operator acknowledgement rate
 */

import React from 'react';
import { DurationSeverityMetrics } from './types.ts';
import { 
  Clock, 
  TrendingUp, 
  TrendingDown, 
  CheckCheck, 
  Timer, 
  ShieldAlert
} from 'lucide-react';

interface DurationSeverityMetricsCardProps {
  durationSeverity: DurationSeverityMetrics;
  totalEvents: number;
}

export const DurationSeverityMetricsCard: React.FC<DurationSeverityMetricsCardProps> = ({
  durationSeverity,
  totalEvents,
}) => {
  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm p-4 space-y-3">
      <div className="flex items-center justify-between pb-2 border-b border-surface-border">
        <div>
          <h3 className="text-xs font-semibold text-surface-charcoal uppercase tracking-wider">
            Duration, Escalation & Operator Lifecycle Analytics
          </h3>
          <p className="text-[11px] text-surface-charcoal/60 mt-0.5">
            Statistical distribution of breach duration, hysteresis recovery, and lifecycle escalation rates.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* 1. Average Exceedance Duration */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-surface-charcoal/60">
            <Clock className="w-3.5 h-3.5 text-forest" />
            <span className="font-semibold uppercase tracking-wider">Avg Exceedance</span>
          </div>
          <div className="text-base font-bold font-mono text-surface-charcoal">
            {durationSeverity.formattedAvgExceedanceDuration}
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Mean sustained duration above trigger threshold.
          </p>
        </div>

        {/* 2. Maximum Exceedance Duration */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-surface-charcoal/60">
            <Timer className="w-3.5 h-3.5 text-[#D9A441]" />
            <span className="font-semibold uppercase tracking-wider">Max Exceedance</span>
          </div>
          <div className="text-base font-bold font-mono text-surface-charcoal">
            {durationSeverity.formattedMaxExceedanceDuration}
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Peak sustained noise violation event duration.
          </p>
        </div>

        {/* 3. Average Recovery Time */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-surface-charcoal/60">
            <ShieldAlert className="w-3.5 h-3.5 text-forest" />
            <span className="font-semibold uppercase tracking-wider">Avg Recovery</span>
          </div>
          <div className="text-base font-bold font-mono text-surface-charcoal">
            {durationSeverity.formattedAvgRecoveryDuration}
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Mean time below recovery threshold before clear.
          </p>
        </div>

        {/* 4. Warning-to-Critical Escalation */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-[#D95757]">
            <TrendingUp className="w-3.5 h-3.5" />
            <span className="font-semibold uppercase tracking-wider">Escalation Rate</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-bold text-surface-charcoal">
              {durationSeverity.escalationRatePct}%
            </span>
            <span className="text-[10px] font-mono text-surface-charcoal/60">
              ({durationSeverity.escalationCount}/{totalEvents})
            </span>
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Events escalating from Warning to Critical.
          </p>
        </div>

        {/* 5. Critical-to-Warning De-escalation */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-forest">
            <TrendingDown className="w-3.5 h-3.5" />
            <span className="font-semibold uppercase tracking-wider">De-escalation</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-bold text-surface-charcoal">
              {durationSeverity.deEscalationRatePct}%
            </span>
            <span className="text-[10px] font-mono text-surface-charcoal/60">
              ({durationSeverity.deEscalationCount}/{totalEvents})
            </span>
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Events de-escalating to Warning via recovery.
          </p>
        </div>

        {/* 6. Operator Acknowledgement Rate */}
        <div className="p-3 rounded-lg bg-surface-warm border border-surface-border space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] text-forest">
            <CheckCheck className="w-3.5 h-3.5" />
            <span className="font-semibold uppercase tracking-wider">Ack Rate</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-bold text-surface-charcoal">
              {durationSeverity.acknowledgementRatePct}%
            </span>
            <span className="text-[10px] font-mono text-surface-charcoal/60">
              ({durationSeverity.acknowledgementCount}/{totalEvents})
            </span>
          </div>
          <p className="text-[10px] text-surface-charcoal/50 leading-tight">
            Breaches formally reviewed by floor operators.
          </p>
        </div>
      </div>
    </div>
  );
};
