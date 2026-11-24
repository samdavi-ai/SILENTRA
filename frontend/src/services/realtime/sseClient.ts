/**
 * SILENTRA — Real-Time Server-Sent Events (SSE) Client
 * 
 * Provides unidirectional HTTP streaming with Last-Event-ID cursor recovery
 * and automatic reconnect.
 */

import {
  RealtimeConnectionStatus,
  RealtimeEventEnvelope,
  RealtimeEventType,
  SubscriptionFilters,
} from './types';
import { EventHandler, StatusHandler } from './websocketClient';

export interface SseClientOptions {
  url?: string;
  token?: string;
  filters?: SubscriptionFilters;
  lastEventId?: string;
}

export class SilentraSseClient {
  private url: string;
  private token?: string;
  private filters: SubscriptionFilters;
  private lastEventId?: string;
  private eventSource: EventSource | null = null;
  private status: RealtimeConnectionStatus = 'DISCONNECTED';

  private eventHandlers = new Map<string, Set<EventHandler>>();
  private anyHandlers = new Set<EventHandler>();
  private statusHandlers = new Set<StatusHandler>();

  constructor(options: SseClientOptions = {}) {
    const defaultHost = typeof window !== 'undefined' ? window.location.host : 'localhost:8000';
    const defaultProto = typeof window !== 'undefined' ? window.location.protocol : 'http:';
    this.url = options.url || `${defaultProto}//${defaultHost}/api/v1/events/stream`;
    this.token = options.token;
    this.filters = options.filters || {};
    this.lastEventId = options.lastEventId;
  }

  public getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  public getLastEventId(): string | undefined {
    return this.lastEventId;
  }

  public connect(): void {
    if (this.eventSource) return;

    this.setStatus('CONNECTING');

    const connectUrl = new URL(this.url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000');
    if (this.token) {
      connectUrl.searchParams.set('token', this.token);
    }
    if (this.lastEventId) {
      connectUrl.searchParams.set('last_event_id', this.lastEventId);
    }
    if (this.filters.event_types && this.filters.event_types.length > 0) {
      connectUrl.searchParams.set('event_types', this.filters.event_types.join(','));
    }
    if (this.filters.floor_id) connectUrl.searchParams.set('floor_id', this.filters.floor_id);
    if (this.filters.zone_id) connectUrl.searchParams.set('zone_id', this.filters.zone_id);
    if (this.filters.seat_id) connectUrl.searchParams.set('seat_id', this.filters.seat_id);
    if (this.filters.device_code) connectUrl.searchParams.set('device_code', this.filters.device_code);

    try {
      this.eventSource = new EventSource(connectUrl.toString());

      this.eventSource.onopen = () => {
        this.setStatus('CONNECTED');
      };

      this.eventSource.onmessage = (event: MessageEvent) => {
        if (event.lastEventId) {
          this.lastEventId = event.lastEventId;
        }
        try {
          const parsed = JSON.parse(event.data);
          if (parsed && parsed.event_type) {
            this.dispatchEvent(parsed as RealtimeEventEnvelope);
          }
        } catch (err) {
          console.warn('[SilentraSSE] Malformed SSE event data:', err);
        }
      };

      this.eventSource.onerror = () => {
        this.setStatus('RECONNECTING');
      };
    } catch (err) {
      this.setStatus('DISCONNECTED');
    }
  }

  public disconnect(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.setStatus('DISCONNECTED');
  }

  public on<T = Record<string, unknown>>(eventType: RealtimeEventType, handler: EventHandler<T>): () => void {
    if (!this.eventHandlers.has(eventType)) {
      this.eventHandlers.set(eventType, new Set());
    }
    const handlers = this.eventHandlers.get(eventType)!;
    handlers.add(handler as EventHandler);
    return () => handlers.delete(handler as EventHandler);
  }

  public onAny(handler: EventHandler): () => void {
    this.anyHandlers.add(handler);
    return () => this.anyHandlers.delete(handler);
  }

  public onStatusChange(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private dispatchEvent(event: RealtimeEventEnvelope): void {
    if (event.event_id) {
      this.lastEventId = event.event_id;
    }
    this.anyHandlers.forEach((h) => {
      try { h(event); } catch (e) { console.error(e); }
    });

    const specific = this.eventHandlers.get(event.event_type);
    if (specific) {
      specific.forEach((h) => {
        try { h(event); } catch (e) { console.error(e); }
      });
    }
  }

  private setStatus(status: RealtimeConnectionStatus): void {
    if (this.status !== status) {
      this.status = status;
      this.statusHandlers.forEach((h) => {
        try { h(status); } catch (e) { console.error(e); }
      });
    }
  }
}
