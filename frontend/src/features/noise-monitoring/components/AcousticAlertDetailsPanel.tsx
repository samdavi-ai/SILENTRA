/**
 * SILENTRA — Acoustic Alert Details Panel
 * 
 * Deep operational inspector for a selected acoustic alert:
 * - Canonical Alert Identifier & Event Identifier
 * - Telemetry & Peak Sound Level Analysis
 * - Trigger vs Recovery Threshold Deadbands
 * - Detailed Data Provenance & Sensor Verification
 * - Acknowledgement Management & Operator Notes
 * - Immutable Transition History Timeline
 */

import React, { useState } from 'react';
import { 
  X, 
  AlertTriangle, 
  AlertCircle, 
  CheckCircle2, 
  Cpu, 
  Sparkles, 
  Info, 
  Volume2, 
  ShieldCheck, 
  User,
  History,
  Send
} from 'lucide-react';
import { useAcousticAlertStore } from '../store/useAcousticAlertStore';
import { cn } from '../../../lib/utils';

export const AcousticAlertDetailsPanel: React.FC = () => {
  const { 
    selectedAlert, 
    selectedAlertTransitions, 
    selectAlert, 
    acknowledgeAlert 
  } = useAcousticAlertStore();

  const [operatorNotes, setOperatorNotes] = useState('');
  const [operatorName, setOperatorName] = useState('Librarian on Duty');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!selectedAlert) {
    return null;
  }

  const isCritical = selectedAlert.alertSeverity === 'CRITICAL' || selectedAlert.alertLevel === 'CRITICAL';
  const isAcknowledged = selectedAlert.acknowledgementStatus === 'ACKNOWLEDGED';
  const isResolved = selectedAlert.acknowledgementStatus === 'RESOLVED';

  const handleAcknowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await acknowledgeAlert(selectedAlert.alertId, operatorNotes || 'Acknowledged by operator', operatorName);
      setOperatorNotes('');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-surface-border shadow-sm flex flex-col h-full overflow-hidden">
      {/* Panel Header */}
      <div className="p-4 border-b border-surface-border bg-surface-warm/50 flex items-start justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {isCritical ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-bold bg-[#D95757]/10 text-[#D95757] border border-[#D95757]/30">
                <AlertTriangle className="w-3.5 h-3.5" />
                CRITICAL VIOLATION
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-bold bg-[#D9A441]/10 text-[#D9A441] border border-[#D9A441]/30">
                <AlertCircle className="w-3.5 h-3.5" />
                WARNING VIOLATION
              </span>
            )}
            <span className="text-xs font-bold text-surface-charcoal uppercase tracking-wider">
              {selectedAlert.zoneCode}
            </span>
          </div>
          <h3 className="font-mono text-xs font-bold text-surface-charcoal select-all" title={selectedAlert.alertId}>
            {selectedAlert.alertId}
          </h3>
          <p className="text-[11px] text-surface-charcoal/60 font-mono">
            Event ID: {selectedAlert.eventId}
          </p>
        </div>

        <button
          onClick={() => selectAlert(null)}
          className="p-1 rounded hover:bg-surface-grey text-surface-charcoal/60 hover:text-surface-charcoal transition-colors"
          title="Close Details Panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Content */}
      <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
        {/* Section 1: Acoustic Levels & Thresholds */}
        <div className="p-3 bg-surface-warm rounded-lg border border-surface-border space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-surface-charcoal text-[11px] uppercase tracking-wider">
            <Volume2 className="w-3.5 h-3.5 text-forest" />
            <span>Acoustic Profile</span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
            <div className="p-2 bg-white rounded border border-surface-border">
              <span className="text-[10px] text-surface-charcoal/60 block">Current Sound Level</span>
              <span className="text-lg font-bold text-surface-charcoal">{selectedAlert.observedDb.toFixed(1)} dB</span>
              <span className="text-[10px] text-[#D95757] block">
                +{(selectedAlert.observedDb - selectedAlert.thresholdDb).toFixed(1)} dB over trigger
              </span>
            </div>

            <div className="p-2 bg-white rounded border border-surface-border">
              <span className="text-[10px] text-surface-charcoal/60 block">Peak Sound Level</span>
              <span className="text-lg font-bold text-[#D95757]">{selectedAlert.maxObservedDb.toFixed(1)} dB</span>
              <span className="text-[10px] text-surface-charcoal/50 block">Max recorded in event</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] text-surface-charcoal/70 pt-1">
            <div className="flex justify-between border-b border-surface-border/50 pb-1">
              <span>Trigger Threshold:</span>
              <span className="font-semibold">{selectedAlert.triggerThresholdDb.toFixed(1)} dB</span>
            </div>
            <div className="flex justify-between border-b border-surface-border/50 pb-1">
              <span>Recovery Threshold:</span>
              <span className="font-semibold text-forest">{selectedAlert.recoveryThresholdDb.toFixed(1)} dB</span>
            </div>
            <div className="flex justify-between pb-1">
              <span>Exceedance Time:</span>
              <span className="font-mono">{(selectedAlert.cumulativeExceedanceDurationMs / 1000).toFixed(0)}s</span>
            </div>
            <div className="flex justify-between pb-1">
              <span>Recovery Countdown:</span>
              <span className="font-mono">{(selectedAlert.recoveryDurationMs / 1000).toFixed(1)}s</span>
            </div>
          </div>
        </div>

        {/* Section 2: Data Provenance & Trust */}
        <div className="p-3 bg-surface-warm rounded-lg border border-surface-border space-y-2">
          <div className="flex items-center justify-between font-semibold text-surface-charcoal text-[11px] uppercase tracking-wider">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-forest" />
              <span>Data Provenance & Trust</span>
            </div>
            <span className="text-[10px] font-mono text-surface-charcoal/50">v{selectedAlert.version}</span>
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between items-center py-1 border-b border-surface-border/50">
              <span className="text-surface-charcoal/70">Data Origin:</span>
              <span className={cn(
                "inline-flex items-center gap-1 font-bold px-1.5 py-0.5 rounded text-[10px] uppercase",
                selectedAlert.dataOrigin === 'HARDWARE'
                  ? "bg-forest text-white"
                  : selectedAlert.dataOrigin === 'DEMO'
                  ? "bg-surface-grey text-surface-charcoal border border-surface-border"
                  : "bg-surface-grey text-forest border border-surface-border"
              )}>
                {selectedAlert.dataOrigin === 'HARDWARE' && <Cpu className="w-2.5 h-2.5" />}
                {selectedAlert.dataOrigin === 'DEMO' && <Sparkles className="w-2.5 h-2.5 text-[#D9A441]" />}
                {selectedAlert.dataOrigin === 'ESTIMATED' && <Info className="w-2.5 h-2.5" />}
                {selectedAlert.dataOrigin}
              </span>
            </div>

            <div className="flex justify-between items-center py-1 border-b border-surface-border/50">
              <span className="text-surface-charcoal/70">Calibration Status:</span>
              <span className="font-mono font-medium">{selectedAlert.calibrationStatus}</span>
            </div>

            <div className="flex justify-between items-center py-1 border-b border-surface-border/50">
              <span className="text-surface-charcoal/70">Verified SPL Measurement:</span>
              <span className={cn(
                "font-semibold text-[10px] px-1.5 py-0.2 rounded",
                selectedAlert.isVerifiedSpl
                  ? "bg-forest/10 text-forest"
                  : "bg-[#D9A441]/10 text-[#8B6514]"
              )}>
                {selectedAlert.isVerifiedSpl ? 'VERIFIED SPL (Calibrated)' : 'UNVERIFIED / SYNTHETIC'}
              </span>
            </div>

            {selectedAlert.sourceIds.length > 0 && (
              <div className="flex justify-between items-center py-1">
                <span className="text-surface-charcoal/70">Source IDs:</span>
                <span className="font-mono text-[10px] text-surface-charcoal">{selectedAlert.sourceIds.join(', ')}</span>
              </div>
            )}
          </div>
        </div>

        {/* Section 3: Acknowledgement & Operator Notes */}
        <div className="p-3 bg-white rounded-lg border border-surface-border space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-surface-charcoal text-[11px] uppercase tracking-wider">
            <User className="w-3.5 h-3.5 text-forest" />
            <span>Operator Acknowledgement</span>
          </div>

          {isAcknowledged ? (
            <div className="p-2.5 bg-forest/5 rounded border border-forest/20 space-y-1 text-xs">
              <div className="flex items-center gap-1.5 text-forest font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                <span>Acknowledged by {selectedAlert.acknowledgedBy || 'LIBRARIAN'}</span>
              </div>
              <p className="text-[11px] text-surface-charcoal/70">
                At: {selectedAlert.acknowledgedAt ? new Date(selectedAlert.acknowledgedAt).toLocaleString() : 'Recent'}
              </p>
              {selectedAlert.notes && (
                <p className="text-[11px] text-surface-charcoal font-medium bg-white p-1.5 rounded border border-surface-border mt-1">
                  "{selectedAlert.notes}"
                </p>
              )}
            </div>
          ) : isResolved ? (
            <div className="p-2 bg-surface-grey rounded text-xs text-surface-charcoal/70">
              Alert is resolved. Historical record sealed.
            </div>
          ) : (
            <form onSubmit={handleAcknowledge} className="space-y-2 pt-1">
              <div>
                <label className="text-[10px] text-surface-charcoal/70 block mb-0.5">Operator Identity</label>
                <input
                  type="text"
                  value={operatorName}
                  onChange={(e) => setOperatorName(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-surface-warm border border-surface-border rounded text-surface-charcoal"
                  placeholder="e.g. Librarian-01"
                />
              </div>
              <div>
                <label className="text-[10px] text-surface-charcoal/70 block mb-0.5">Investigation Note</label>
                <input
                  type="text"
                  value={operatorNotes}
                  onChange={(e) => setOperatorNotes(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-surface-warm border border-surface-border rounded text-surface-charcoal"
                  placeholder="e.g. Checking carrel row for group discussion"
                />
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-1.5 px-3 rounded bg-forest text-white font-semibold text-xs hover:bg-forest-light transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3 h-3" />
                <span>{isSubmitting ? 'Recording...' : 'Acknowledge Alert'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Section 4: Immutable Transition History */}
        <div className="p-3 bg-surface-warm rounded-lg border border-surface-border space-y-2">
          <div className="flex items-center justify-between font-semibold text-surface-charcoal text-[11px] uppercase tracking-wider">
            <div className="flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-forest" />
              <span>Audit Transition History</span>
            </div>
            <span className="text-[10px] font-mono text-surface-charcoal/50">
              {selectedAlertTransitions.length} transitions
            </span>
          </div>

          <div className="space-y-2 pt-1">
            {selectedAlertTransitions.map((t) => {
              return (
                <div key={t.transitionId} className="relative pl-4 pb-2 border-l-2 border-forest/30 last:border-transparent last:pb-0">
                  <div className="absolute -left-[5px] top-0 w-2 h-2 rounded-full bg-forest" />
                  <div className="flex items-baseline justify-between">
                    <span className="font-semibold text-surface-charcoal text-[11px]">
                      {t.previousStatus} → <span className="text-forest font-bold">{t.newStatus}</span>
                    </span>
                    <span className="text-[10px] text-surface-charcoal/50 font-mono">
                      #{t.sequenceNumber}
                    </span>
                  </div>
                  <p className="text-[10px] text-surface-charcoal/70 mt-0.5">{t.reason}</p>
                  <p className="text-[9px] text-surface-charcoal/50 font-mono mt-0.5">
                    {new Date(t.transitionTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
