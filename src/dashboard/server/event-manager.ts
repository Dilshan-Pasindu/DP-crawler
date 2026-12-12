import { randomUUID } from "node:crypto";
import type { DashboardEventEnvelope, DashboardEventType } from "../shared/types.js";
import type { DashboardStorage } from "./storage.js";

type EventSubscriber = (event: DashboardEventEnvelope) => void;

export class DashboardEventManager {
  private readonly seqCounters = new Map<string, number>();
  private readonly buffers = new Map<string, DashboardEventEnvelope[]>();
  private readonly subscribers = new Map<string, Set<EventSubscriber>>();
  private readonly globalSubscribers = new Set<EventSubscriber>();
  private readonly maxBufferPerSession = 5000;

  constructor(private readonly storage: DashboardStorage) {}

  async publish(params: {
    readonly sessionId: string;
    readonly type: DashboardEventType;
    readonly level: DashboardEventEnvelope["level"];
    readonly category: DashboardEventEnvelope["category"];
    readonly message: string;
    readonly payload?: Record<string, unknown>;
    readonly volatile?: boolean;
  }): Promise<DashboardEventEnvelope> {
    if (params.volatile) {
      const envelope: DashboardEventEnvelope = {
        eventId: `evt_${randomUUID().slice(0, 12)}`,
        seq: 0,
        sessionId: params.sessionId,
        type: params.type,
        level: params.level,
        category: params.category,
        message: params.message,
        timestamp: new Date().toISOString(),
        payload: params.payload ?? {},
      };
      const subs = this.subscribers.get(params.sessionId);
      if (subs) {
        for (const listener of subs) {
          try {
            listener(envelope);
          } catch {
            // Isolate subscriber errors
          }
        }
      }
      return envelope;
    }

    const nextSeq = (this.seqCounters.get(params.sessionId) ?? 0) + 1;
    this.seqCounters.set(params.sessionId, nextSeq);

    const envelope: DashboardEventEnvelope = {
      eventId: `evt_${randomUUID().slice(0, 12)}`,
      seq: nextSeq,
      sessionId: params.sessionId,
      type: params.type,
      level: params.level,
      category: params.category,
      message: params.message,
      timestamp: new Date().toISOString(),
      payload: params.payload ?? {},
    };

    const buf = this.buffers.get(params.sessionId) ?? [];
    buf.push(envelope);
    if (buf.length > this.maxBufferPerSession) {
      buf.splice(0, buf.length - this.maxBufferPerSession);
    }
    this.buffers.set(params.sessionId, buf);

    // Persist asynchronously without blocking publisher
    void this.storage.appendSessionEvent(params.sessionId, envelope).catch(() => {});

    const subs = this.subscribers.get(params.sessionId);
    if (subs) {
      for (const listener of subs) {
        try {
          listener(envelope);
        } catch {
          // Isolate subscriber errors
        }
      }
    }

    for (const listener of this.globalSubscribers) {
      try { listener(envelope); } catch { /* Isolate subscriber errors. */ }
    }

    return envelope;
  }

  async getEventsSince(sessionId: string, sinceSeq = 0, limit = 500): Promise<DashboardEventEnvelope[]> {
    const inMem = this.buffers.get(sessionId);
    if (inMem && inMem.length > 0 && inMem[0]!.seq <= sinceSeq + 1) {
      return inMem.filter((e) => e.seq > sinceSeq).slice(0, limit);
    }
    const persisted = await this.storage.loadSessionEvents(sessionId, sinceSeq);
    if (persisted.length > 0) {
      const last = persisted[persisted.length - 1]!;
      const currentSeq = this.seqCounters.get(sessionId) ?? 0;
      if (last.seq > currentSeq) {
        this.seqCounters.set(sessionId, last.seq);
      }
    }
    return persisted.slice(0, limit);
  }

  subscribeAll(listener: EventSubscriber): () => void {
    this.globalSubscribers.add(listener);
    return () => { this.globalSubscribers.delete(listener); };
  }

  subscribe(sessionId: string, listener: EventSubscriber): () => void {
    const set = this.subscribers.get(sessionId) ?? new Set<EventSubscriber>();
    set.add(listener);
    this.subscribers.set(sessionId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.subscribers.delete(sessionId);
      }
    };
  }
}
