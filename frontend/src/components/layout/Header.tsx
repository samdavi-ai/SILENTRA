import React, { useState, useEffect } from 'react';
import { useLibraryStore } from '../../store/useLibraryStore';
import { 
  Building2, 
  Activity, 
  Clock, 
  RefreshCw, 
  Wifi,
  Radio
} from 'lucide-react';

export const Header: React.FC = () => {
  const { 
    isBrokerConnected, 
    isEsp32Online, 
    appMode, 
    streamingStatus,
    activeStreamProtocol,
    refreshData 
  } = useLibraryStore();

  const [currentTime, setCurrentTime] = useState<string>(() => {
    return new Date().toLocaleDateString('en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  });

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(
        new Date().toLocaleDateString('en-GB', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className="bg-white border-b border-surface-border sticky top-0 z-50">
      <div className="max-w-[1720px] mx-auto px-4 h-14 flex items-center justify-between gap-4">
        
        {/* LEFT: Brand & Product Descriptor */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-8 h-8 rounded bg-forest flex items-center justify-center text-white font-bold text-sm shadow-xs">
            <Building2 className="w-4 h-4 text-surface-warm" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base tracking-tight text-forest-dark font-sans">
                SILENTRA
              </span>
              <span className="text-[10px] font-semibold tracking-wider uppercase px-1.5 py-0.2 rounded bg-surface-grey text-surface-charcoal/70 border border-surface-border">
                v0.1.0
              </span>
            </div>
            <span className="text-[11px] text-surface-charcoal/70 font-medium hidden sm:inline">
              Smart Library Intelligence & Monitoring System
            </span>
          </div>
        </div>

        {/* CENTER: Connectivity Indicators & Operation Mode */}
        <div className="hidden lg:flex items-center gap-3 border-x border-surface-border px-4 py-1">
          {/* Real-Time Telemetry Stream Status */}
          <div className="flex items-center gap-1.5 text-xs" title="Frontend-to-backend real-time telemetry streaming link">
            <Radio 
              className={`w-3.5 h-3.5 ${
                streamingStatus === 'CONNECTED' 
                  ? 'text-status-available animate-pulse' 
                  : streamingStatus === 'CONNECTING' || streamingStatus === 'RECONNECTING'
                  ? 'text-amber-500 animate-pulse'
                  : streamingStatus === 'DEGRADED'
                  ? 'text-orange-500'
                  : 'text-status-offline'
              }`} 
            />
            <span className="text-surface-charcoal/70">Stream:</span>
            <span className="text-surface-charcoal font-semibold flex items-center gap-1">
              {streamingStatus === 'CONNECTED' && (
                <>
                  <span className="text-forest">Live</span>
                  <span className="text-[9px] font-mono font-bold uppercase px-1 py-0.2 rounded bg-forest/10 text-forest border border-forest/20">
                    {activeStreamProtocol === 'SSE' ? 'SSE' : 'WS'}
                  </span>
                </>
              )}
              {streamingStatus === 'CONNECTING' && <span className="text-amber-600">Connecting...</span>}
              {streamingStatus === 'RECONNECTING' && <span className="text-amber-600">Reconnecting...</span>}
              {streamingStatus === 'DISCONNECTED' && <span className="text-surface-charcoal/60">Offline</span>}
              {streamingStatus === 'DEGRADED' && <span className="text-orange-600">Degraded</span>}
              {streamingStatus === 'AUTH_REQUIRED' && <span className="text-rose-600">Auth Required</span>}
            </span>
          </div>

          <span className="text-surface-border text-xs">|</span>

          {/* MQTT Broker Status */}
          <div className="flex items-center gap-1.5 text-xs">
            <span 
              className={`w-2 h-2 rounded-full ${
                isBrokerConnected 
                  ? 'bg-status-available animate-pulse' 
                  : 'bg-status-offline'
              }`} 
            />
            <span className="text-surface-charcoal/70">Broker:</span>
            <span className="text-surface-charcoal font-semibold">
              {isBrokerConnected ? 'Mosquitto (Connected)' : 'Not Connected / Demo'}
            </span>
          </div>

          <span className="text-surface-border text-xs">|</span>

          {/* ESP32 Hardware Status */}
          <div className="flex items-center gap-1.5 text-xs">
            <Wifi 
              className={`w-3.5 h-3.5 ${
                isEsp32Online 
                  ? 'text-forest' 
                  : 'text-status-offline'
              }`} 
            />
            <span className="text-surface-charcoal/70">ESP32:</span>
            <span className="text-surface-charcoal font-semibold">
              {isEsp32Online ? 'ESP32-01 (Online)' : 'Not Connected / Demo'}
            </span>
          </div>

          <span className="text-surface-border text-xs">|</span>

          {/* Operational Mode Tag */}
          <div className="flex items-center gap-1.5 text-xs">
            <Activity className="w-3.5 h-3.5 text-surface-charcoal/60" />
            <span className="text-surface-charcoal/70">Mode:</span>
            <span className="font-bold text-surface-charcoal bg-surface-grey px-2 py-0.5 rounded text-[10px] tracking-wide uppercase border border-surface-border">
              {appMode}
            </span>
          </div>
        </div>

        {/* RIGHT: Clock, Refresh Action, & Admin Profile */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Refresh Data Button */}
          <button
            onClick={refreshData}
            title="Refresh View"
            className="p-1.5 rounded hover:bg-surface-grey text-surface-charcoal/70 hover:text-forest transition-colors border border-surface-border"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {/* Live Date / Time */}
          <div className="hidden md:flex items-center gap-1.5 text-xs font-mono text-surface-charcoal/80 bg-surface-grey/60 px-2.5 py-1 rounded border border-surface-border">
            <Clock className="w-3.5 h-3.5 text-surface-charcoal/50" />
            <span>{currentTime}</span>
          </div>

          {/* Administrator Profile */}
          <div className="flex items-center gap-2 pl-2 border-l border-surface-border">
            <div className="w-7 h-7 rounded bg-forest text-white flex items-center justify-center text-xs font-semibold">
              LA
            </div>
            <div className="hidden xl:flex flex-col text-left">
              <span className="text-xs font-semibold text-surface-charcoal leading-none">
                Library Administrator
              </span>
              <span className="text-[10px] text-surface-charcoal/60 leading-tight">
                Operations Console
              </span>
            </div>
          </div>

        </div>

      </div>
    </header>
  );
};
