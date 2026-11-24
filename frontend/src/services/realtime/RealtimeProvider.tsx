/**
 * SILENTRA — Real-Time Streaming Application Provider & React Hooks
 */
import React, { createContext, useContext, useEffect } from 'react';
import { realtimeManager } from './realtimeManager';
import { useLibraryStore } from '../../store/useLibraryStore';
import { RealtimeConnectionStatus } from './types';

interface RealtimeContextValue {
  streamingStatus: RealtimeConnectionStatus;
  activeProtocol: 'WEBSOCKET' | 'SSE' | 'OFFLINE';
  lastEventId: string | null;
  reconnect: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export interface RealtimeProviderProps {
  children: React.ReactNode;
  autoConnect?: boolean;
}

export const RealtimeProvider: React.FC<RealtimeProviderProps> = ({
  children,
  autoConnect = true,
}) => {
  const streamingStatus = useLibraryStore((s) => s.streamingStatus);
  const activeProtocol = useLibraryStore((s) => s.activeStreamProtocol);
  const lastEventId = useLibraryStore((s) => s.lastEventId);

  useEffect(() => {
    if (autoConnect) {
      void realtimeManager.start();
    }
    return () => {
      realtimeManager.stop();
    };
  }, [autoConnect]);

  const value: RealtimeContextValue = {
    streamingStatus,
    activeProtocol,
    lastEventId,
    reconnect: () => {
      realtimeManager.stop();
      void realtimeManager.start();
    },
  };

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
};

export const useRealtime = (): RealtimeContextValue => {
  const context = useContext(RealtimeContext);
  if (!context) {
    const streamingStatus = useLibraryStore.getState().streamingStatus;
    const activeProtocol = useLibraryStore.getState().activeStreamProtocol;
    const lastEventId = useLibraryStore.getState().lastEventId;
    return {
      streamingStatus,
      activeProtocol,
      lastEventId,
      reconnect: () => {},
    };
  }
  return context;
};
