/**
 * SILENTRA — Real-Time WebSocket Client
 * 
 * Provides robust bi-directional streaming, automatic reconnection with backoff,
 * ping/pong keepalive, and subscription filter management.
 */

import {
  RealtimeConnectionStatus,
  RealtimeEventEnvelope,
  RealtimeEventType,
  SubscriptionFilters,
} from './types';

export interface WebSocketClientOptions {
  url?: string;
  token?: string;
  ticket?: string;
  getTicket?: () => Promise<string | null>;
  autoReconnect?: boolean;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
}

export type EventHandler<T = Record<string, unknown>> = (event: RealtimeEventEnvelope<T>) => void;
export type StatusHandler = (status: RealtimeConnectionStatus) => void;

export class SilentraWebSocketClient {
  private url: string;
  private token?: string;
  private ticket?: string;
  private getTicket?: () => Promise<string | null>;
  private autoReconnect: boolean;
  private baseReconnectMs: number;
  private maxReconnectMs: number;

  private ws: WebSocket | null = null;
  private status: RealtimeConnectionStatus = 'DISCONNECTED';
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private activeFilters: SubscriptionFilters = {};

  private eventHandlers = new Map<string, Set<EventHandler>>();
  private anyHandlers = new Set<EventHandler>();
  private statusHandlers = new Set<StatusHandler>();

  constructor(options: WebSocketClientOptions = {}) {
    const defaultHost = typeof window !== 'undefined' ? window.location.host : 'localhost:8000';
    const defaultProto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = options.url || `${defaultProto}//${defaultHost}/api/v1/ws`;
    this.token = options.token;
    this.ticket = options.ticket;
    this.getTicket = options.getTicket;
    this.autoReconnect = options.autoReconnect ?? true;
    this.baseReconnectMs = options.baseReconnectMs ?? 1000;
    this.maxReconnectMs = options.maxReconnectMs ?? 30000;
  }

  public getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  public async connect(): Promise<void> {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setStatus(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');

    const connectUrl = new URL(this.url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000');
    
    let resolvedTicket = this.ticket;
    if (this.getTicket) {
      try {
        const t = await this.getTicket();
        if (t) resolvedTicket = t;
      } catch (err) {
        console.warn('[SilentraWebSocket] Failed to resolve ticket:', err);
      }
    }

    if (resolvedTicket) {
      connectUrl.searchParams.set('ticket', resolvedTicket);
    } else if (this.token) {
      connectUrl.searchParams.set('token', this.token);
    }

    try {
      this.ws = new WebSocket(connectUrl.toString());

      this.ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setStatus('CONNECTED');
        if (Object.keys(this.activeFilters).length > 0) {
          this.subscribe(this.activeFilters);
        }
      };

      this.ws.onmessage = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          if (data && data.event_type) {
            this.dispatchEvent(data as RealtimeEventEnvelope);
          }
        } catch (err) {
          console.warn('[SilentraWebSocket] Malformed frame received:', err);
        }
      };

      this.ws.onerror = (err) => {
        console.warn('[SilentraWebSocket] Transport error:', err);
      };

      this.ws.onclose = () => {
        this.ws = null;
        this.setStatus('DISCONNECTED');
        if (this.autoReconnect) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      this.setStatus('DISCONNECTED');
      if (this.autoReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  public disconnect(): void {
    this.autoReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setStatus('DISCONNECTED');
  }

  public subscribe(filters: SubscriptionFilters): void {
    this.activeFilters = { ...filters };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        action: 'subscribe',
        filters: this.activeFilters,
      }));
    }
  }

  public unsubscribe(): void {
    this.activeFilters = {};
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        action: 'unsubscribe',
      }));
    }
  }

  public ping(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ action: 'ping' }));
    }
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

  public onStatus(handler: StatusHandler): () => void {
    return this.onStatusChange(handler);
  }

  private dispatchEvent(event: RealtimeEventEnvelope): void {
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

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(
      this.baseReconnectMs * Math.pow(2, this.reconnectAttempts - 1),
      this.maxReconnectMs
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
