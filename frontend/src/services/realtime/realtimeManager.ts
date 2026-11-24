/**
 * SILENTRA — Real-Time Streaming Connection Manager
 * 
 * Application-level singleton coordinating WebSocket and SSE connections,
 * single-use ticket acquisition, automatic backoff, heartbeat monitoring,
 * and state catch-up synchronization.
 */
import { RealtimeConnectionStatus, RealtimeEventEnvelope, SubscriptionFilters } from './types';
import { SilentraWebSocketClient } from './websocketClient';
import { SilentraSseClient } from './sseClient';
import { eventProcessor } from './eventProcessor';
import { useLibraryStore } from '../../store/useLibraryStore';

export interface RealtimeManagerOptions {
  wsUrl?: string;
  sseUrl?: string;
  apiBaseUrl?: string;
  authHeader?: string;
  preferSse?: boolean;
}

export class RealtimeManager {
  private wsClient: SilentraWebSocketClient | null = null;
  private sseClient: SilentraSseClient | null = null;
  private options: RealtimeManagerOptions;
  private activeProtocol: 'WEBSOCKET' | 'SSE' | 'OFFLINE' = 'OFFLINE';
  private isStarted = false;
  private consecutiveFailures = 0;
  private activeFilters: SubscriptionFilters = {};

  constructor(options: RealtimeManagerOptions = {}) {
    this.options = options;
  }

  public async acquireTicket(): Promise<string | null> {
    try {
      const baseUrl = this.options.apiBaseUrl || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.options.authHeader) {
        headers['Authorization'] = this.options.authHeader;
      }
      const response = await fetch(`${baseUrl}/api/v1/auth/ws-ticket`, {
        method: 'POST',
        headers,
      });
      if (response.ok) {
        const data = await response.json();
        return data.ticket || null;
      }
    } catch (err) {
      console.debug('[RealtimeManager] Could not acquire ws-ticket:', err);
    }
    return null;
  }

  public async start(): Promise<void> {
    if (this.isStarted) return;
    this.isStarted = true;

    useLibraryStore.getState().setStreamingStatus('CONNECTING');

    if (this.options.preferSse) {
      this.startSse();
    } else {
      await this.startWebSocket();
    }
  }

  private async startWebSocket(): Promise<void> {
    this.activeProtocol = 'WEBSOCKET';

    this.wsClient = new SilentraWebSocketClient({
      url: this.options.wsUrl,
      autoReconnect: true,
      getTicket: () => this.acquireTicket(),
      baseReconnectMs: 1500,
      maxReconnectMs: 30000,
    });

    this.wsClient.onAny((event: RealtimeEventEnvelope) => {
      if ((event.event_type as string) === 'control.resync_required') {
        console.warn('[RealtimeManager] WebSocket requested state resynchronization:', event.payload);
        this.catchUpSynchronization();
        return;
      }
      eventProcessor.processEvent(event);
    });

    this.wsClient.onStatus((status: RealtimeConnectionStatus) => {
      useLibraryStore.getState().setStreamingStatus(status, 'WEBSOCKET');
      if (status === 'CONNECTED') {
        this.consecutiveFailures = 0;
        this.catchUpSynchronization();
      } else if (status === 'DISCONNECTED') {
        this.consecutiveFailures += 1;
        // If WebSocket repeatedly fails (e.g. 3 times), fall back to SSE
        if (this.consecutiveFailures >= 3 && !this.sseClient) {
          console.warn('[RealtimeManager] WebSocket degraded, falling back to SSE stream...');
          this.fallbackToSse();
        }
      }
    });

    this.wsClient.connect();
  }

  private fallbackToSse(): void {
    if (this.wsClient) {
      this.wsClient.disconnect();
      this.wsClient = null;
    }
    this.startSse();
  }

  private startSse(): void {
    this.activeProtocol = 'SSE';
    const lastEventId = useLibraryStore.getState().lastEventId || undefined;

    this.sseClient = new SilentraSseClient({
      url: this.options.sseUrl,
      filters: this.activeFilters,
      lastEventId,
      getTicket: () => this.acquireTicket(),
    });

    this.sseClient.onAny((event: RealtimeEventEnvelope) => {
      if ((event.event_type as string) === 'control.resync_required') {
        console.warn('[RealtimeManager] SSE requested state resynchronization:', event.payload);
        this.catchUpSynchronization();
        return;
      }
      eventProcessor.processEvent(event);
    });

    this.sseClient.onStatus((status: RealtimeConnectionStatus) => {
      useLibraryStore.getState().setStreamingStatus(status, 'SSE');
      if (status === 'CONNECTED') {
        this.catchUpSynchronization();
      }
    });

    this.sseClient.connect();
  }

  public subscribe(filters: SubscriptionFilters): void {
    this.activeFilters = filters;
    if (this.wsClient) {
      this.wsClient.subscribe(filters);
    }
    if (this.sseClient) {
      this.sseClient.updateFilters(filters);
    }
  }

  public async catchUpSynchronization(): Promise<void> {
    useLibraryStore.getState().setStreamingStatus('RESYNCHRONIZING');

    try {
      const baseUrl = this.options.apiBaseUrl || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.options.authHeader) {
        headers['Authorization'] = this.options.authHeader;
      }

      // 1. Fetch Seats Snapshot
      const res = await fetch(`${baseUrl}/api/v1/seats`, { headers });
      if (res.ok) {
        const json = await res.json();
        const seats = Array.isArray(json) ? json : (json?.items || []);
        if (Array.isArray(seats)) {
          useLibraryStore.getState().applySeatOccupancySnapshot({
            total_seats: seats.length,
            occupied_seats: seats.filter((s: any) => s.status === 'OCCUPIED').length,
            available_seats: seats.filter((s: any) => s.status === 'AVAILABLE').length,
            occupancy_rate: seats.length ? (seats.filter((s: any) => s.status === 'OCCUPIED').length / seats.length) * 100 : 0,
            seats: seats.map((s: any) => ({
              seat_id: s.id,
              seat_code: s.seat_code,
              status: s.status,
              is_occupied: s.status === 'OCCUPIED',
              is_monitored_by_hardware: s.is_monitored_by_hardware ?? false,
              data_origin: s.data_origin ?? 'DEMO',
              last_updated: s.last_status_change,
            })),
            timestamp: new Date().toISOString(),
          });
        }
      }

      // 2. Fetch Active Headcount
      try {
        const headcountRes = await fetch(`${baseUrl}/api/v1/occupancy/headcount`, { headers });
        if (headcountRes.ok) {
          const headcount = await headcountRes.json();
          const currentOccupancy = typeof headcount.current_occupancy === 'number'
            ? headcount.current_occupancy
            : (typeof headcount.library_live_headcount === 'number' ? headcount.library_live_headcount : 0);
          useLibraryStore.getState().updateHeadcount({
            floor_id: headcount.floor_id || 'floor-1',
            floor_number: headcount.floor_number ?? 1,
            current_occupancy: currentOccupancy,
            net_entries: headcount.net_entries ?? 0,
            net_exits: headcount.net_exits ?? 0,
            timestamp: headcount.timestamp || new Date().toISOString(),
          });
        }
      } catch (hcErr) {
        console.debug('[RealtimeManager] Headcount catchup skipped:', hcErr);
      }

      // Sync successful: restore CONNECTED status
      useLibraryStore.getState().setStreamingStatus('CONNECTED');
    } catch (err) {
      console.warn('[RealtimeManager] Multi-domain snapshot catch-up failed:', err);
      useLibraryStore.getState().setStreamingStatus('DEGRADED');
    }
  }

  public stop(): void {
    this.isStarted = false;
    if (this.wsClient) {
      this.wsClient.disconnect();
      this.wsClient = null;
    }
    if (this.sseClient) {
      this.sseClient.disconnect();
      this.sseClient = null;
    }
    this.activeProtocol = 'OFFLINE';
    useLibraryStore.getState().setStreamingStatus('DISCONNECTED', 'OFFLINE');
  }

  public getStatus(): RealtimeConnectionStatus {
    return useLibraryStore.getState().streamingStatus;
  }

  public getProtocol(): 'WEBSOCKET' | 'SSE' | 'OFFLINE' {
    return this.activeProtocol;
  }
}

export const realtimeManager = new RealtimeManager();
