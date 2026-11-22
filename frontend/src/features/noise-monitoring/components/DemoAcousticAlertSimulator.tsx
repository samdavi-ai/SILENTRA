/**
 * SILENTRA — Acoustic Alert DEMO Simulator Controls
 * 
 * Strict Data Provenance Guard:
 * - This control bar generates strictly isolated DEMO acoustic events for operator
 *   training, UI validation, and demonstration workflows.
 * - Under NO CIRCUMSTANCES does it modify or fabricate physical HARDWARE telemetry.
 * - All generated events carry dataOrigin: 'DEMO' and calibrationStatus: 'SYNTHETIC'.
 */

import React, { useState } from 'react';
import { Sparkles, Play, Check, Trash2, ShieldAlert } from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';

export const DemoAcousticAlertSimulator: React.FC = () => {
  const { simulateDemoAlert, simulateDemoRecovery, clearAllDemoAlerts } = useAcousticAlertStore();
  const [isSimulating, setIsSimulating] = useState(false);

  const handleTrigger = async (action: () => Promise<void>) => {
    setIsSimulating(true);
    try {
      await action();
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="bg-surface-warm p-3 rounded-lg border border-[#DDE2DC] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded text-[10px] uppercase bg-surface-grey text-[#252B28] border border-[#DDE2DC]">
          <Sparkles className="w-2.5 h-2.5 text-[#D9A441]" />
          DEMO SIMULATION
        </span>
        <span className="text-surface-charcoal/70 text-[11px]">
          Simulate localized noise breaches for operator workflow training (strictly partitioned from physical hardware).
        </span>
      </div>

      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <button
          onClick={() => handleTrigger(() => simulateDemoAlert('zone-1a', 'WARNING'))}
          disabled={isSimulating}
          className="px-2.5 py-1 rounded bg-[#D9A441]/10 text-[#8B6514] border border-[#D9A441]/40 font-semibold text-[11px] hover:bg-[#D9A441]/20 transition-colors flex items-center gap-1 disabled:opacity-50"
        >
          <Play className="w-2.5 h-2.5" />
          <span>+ Warning (ZN-01A)</span>
        </button>

        <button
          onClick={() => handleTrigger(() => simulateDemoAlert('zone-1b', 'CRITICAL'))}
          disabled={isSimulating}
          className="px-2.5 py-1 rounded bg-[#D95757]/10 text-[#D95757] border border-[#D95757]/40 font-semibold text-[11px] hover:bg-[#D95757]/20 transition-colors flex items-center gap-1 disabled:opacity-50"
        >
          <ShieldAlert className="w-2.5 h-2.5" />
          <span>+ Critical (ZN-01B)</span>
        </button>

        <button
          onClick={() => handleTrigger(() => simulateDemoRecovery('zone-1a'))}
          disabled={isSimulating}
          className="px-2.5 py-1 rounded bg-forest/10 text-forest border border-forest/30 font-semibold text-[11px] hover:bg-forest/20 transition-colors flex items-center gap-1 disabled:opacity-50"
        >
          <Check className="w-2.5 h-2.5" />
          <span>Recover ZN-01A</span>
        </button>

        <button
          onClick={() => handleTrigger(clearAllDemoAlerts)}
          disabled={isSimulating}
          title="Reset demonstration state"
          className="p-1 rounded bg-white text-surface-charcoal/60 hover:text-[#D95757] border border-surface-border transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
