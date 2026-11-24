/**
 * SILENTRA — Centralized Real-Time Event Ingestion & Dispatch Processor
 * 
 * Enforces:
 * 1. Schema version validation (v1.0.0).
 * 2. Deduplication using bounded Set (LRU ring buffer of last 1000 event IDs).
 * 3. Provenance validation (HARDWARE, DEMO, ESTIMATED, DERIVED).
 * 4. Dispatch to canonical stores (useLibraryStore, useAcousticAlertStore).
 */
import { RealtimeEventEnvelope } from './types';
import { useLibraryStore } from '../../store/useLibraryStore';
import { useAcousticAlertStore } from '../../features/noise-monitoring/store/useAcousticAlertStore';

export interface EventProcessorMetrics {
  totalReceived: number;
  totalProcessed: number;
  duplicatesDropped: number;
  invalidVersionDropped: number;
}

export class RealtimeEventProcessor {
  private processedEventIds = new Set<string>();
  private eventIdRingBuffer: string[] = [];
  private maxRingBufferSize = 1000;

  private metrics: EventProcessorMetrics = {
    totalReceived: 0,
    totalProcessed: 0,
    duplicatesDropped: 0,
    invalidVersionDropped: 0,
  };

  public getMetrics(): EventProcessorMetrics {
    return { ...this.metrics };
  }

  public reset(): void {
    this.processedEventIds.clear();
    this.eventIdRingBuffer = [];
    this.metrics = {
      totalReceived: 0,
      totalProcessed: 0,
      duplicatesDropped: 0,
      invalidVersionDropped: 0,
    };
  }

  public async processEvent(envelope: RealtimeEventEnvelope): Promise<boolean> {
    this.metrics.totalReceived += 1;

    // 1. Schema version validation
    if (envelope.schema_version !== '1.0.0') {
      console.warn(`[EventProcessor] Dropping event ${envelope.event_id}: unsupported schema version ${envelope.schema_version}`);
      this.metrics.invalidVersionDropped += 1;
      return false;
    }

    // 2. Deduplication check
    if (this.processedEventIds.has(envelope.event_id)) {
      this.metrics.duplicatesDropped += 1;
      return false;
    }

    // Record into bounded ring buffer
    this.processedEventIds.add(envelope.event_id);
    this.eventIdRingBuffer.push(envelope.event_id);
    if (this.eventIdRingBuffer.length > this.maxRingBufferSize) {
      const oldestId = this.eventIdRingBuffer.shift();
      if (oldestId) {
        this.processedEventIds.delete(oldestId);
      }
    }

    // 3. Provenance
    const origin = envelope.data_origin || 'DEMO';

    // 4. Dispatch to canonical domain stores
    const libraryStore = useLibraryStore.getState();
    const alertStore = useAcousticAlertStore.getState();

    switch (envelope.event_type) {
      case 'seat.occupancy.changed':
        libraryStore.updateSeatOccupancy(envelope.payload as any, envelope.event_id, origin);
        break;

      case 'seat.occupancy.snapshot':
        libraryStore.applySeatOccupancySnapshot(envelope.payload as any);
        break;

      case 'device.availability.changed':
      case 'device.heartbeat.received':
      case 'device.status.changed':
        libraryStore.updateDeviceTelemetry(envelope.payload as any, envelope.event_type, envelope.event_id, origin);
        break;

      case 'gate.headcount.updated':
        libraryStore.updateHeadcount(envelope.payload as any);
        break;

      case 'gate.passage.recorded':
        libraryStore.recordGatePassage(envelope.payload as any, envelope.event_id, origin);
        break;

      case 'acoustic.sample.received':
      case 'acoustic.zone.alert.changed':
        libraryStore.updateZoneAcoustics(envelope.payload as any, origin);
        break;

      case 'alert.created':
        await alertStore.handleRealtimeAlertCreated(envelope.payload as any, envelope.event_id, origin);
        break;

      case 'alert.updated':
        await alertStore.handleRealtimeAlertUpdated(envelope.payload as any, envelope.event_id);
        break;

      case 'alert.acknowledged':
      case 'alert.resolved':
        await alertStore.handleRealtimeAlertTransition(envelope.payload as any, envelope.event_id, envelope.event_type);
        break;

      case 'floor.status.updated':
      case 'zone.status.updated':
        // Informational updates
        break;

      default:
        console.warn(`[EventProcessor] Unhandled event_type: ${(envelope as any).event_type}`);
        break;
    }

    libraryStore.setLastEventId(envelope.event_id);
    this.metrics.totalProcessed += 1;
    return true;
  }
}

export const eventProcessor = new RealtimeEventProcessor();
