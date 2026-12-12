/**
 * Internal Event Bus
 * Decouples CDP event reception from downstream processing
 * Ensures responsive receive path even under heavy processing load
 */

import type {
  NormalizedEvent,
  ActionContext,
  CorrelationEdge,
  ScreenshotEvidence,
  NetworkRequestEvidence,
  ConsoleMessageEvidence,
  ExceptionEvidence,
  NavigationEvidence,
  DomMutationEvidence,
  EventSubscription,
  EventHandler,
} from "./types.js";

/**
 * Event types published on the bus
 */
export type BusEvent =
  | { type: "normalized-event"; payload: NormalizedEvent }
  | { type: "action-context"; payload: ActionContext }
  | { type: "correlation"; payload: CorrelationEdge }
  | { type: "screenshot"; payload: ScreenshotEvidence }
  | { type: "network-request"; payload: NetworkRequestEvidence }
  | { type: "console-message"; payload: ConsoleMessageEvidence }
  | { type: "exception"; payload: ExceptionEvidence }
  | { type: "navigation"; payload: NavigationEvidence }
  | { type: "dom-mutation"; payload: DomMutationEvidence }
  | { type: "raw-cdp-event"; payload: { eventId: string; domain: string; method: string; params: unknown; receivedAt: string } };

type BusHandler = (event: BusEvent) => void | Promise<void>;

/**
 * High-performance event bus with bounded queues and priority handling
 */
export class EventBus {
  private readonly handlers = new Map<string, Set<BusHandler>>();
  private readonly queue: BusEvent[] = [];
  private readonly maxQueueSize = 10000;
  private processing = false;
  private readonly criticalCategories = new Set(["exception", "network", "action"]);

  /**
   * Subscribe to events of a specific type
   */
  subscribe(eventType: BusEvent["type"], handler: BusHandler): EventSubscription {
    const handlers = this.handlers.get(eventType) ?? new Set();
    handlers.add(handler);
    this.handlers.set(eventType, handlers);

    return {
      unsubscribe: () => {
        handlers.delete(handler);
        if (handlers.size === 0) {
          this.handlers.delete(eventType);
        }
      },
    };
  }

  /**
   * Subscribe to all events
   */
  subscribeAll(handler: BusHandler): EventSubscription {
    const allTypes: BusEvent["type"][] = [
      "navigation",
      "dom-mutation",
      "network-request",
      "exception",
      "screenshot",
      "normalized-event",
      "action-context",
      "correlation",
      "console-message",
      "raw-cdp-event",
    ];
    const subscriptions = allTypes.map((type) => this.subscribe(type, handler));

    return {
      unsubscribe: () => {
        for (const sub of subscriptions) {
          sub.unsubscribe();
        }
      },
    };
  }

  /**
   * Publish an event to all subscribers
   * Non-blocking: events are queued and processed asynchronously
   */
  publish(event: BusEvent): void {
    if (this.queue.length >= this.maxQueueSize) {
      // Apply backpressure: drop lowest priority non-critical events
      this.applyBackpressure();
    }
    this.queue.push(event);
    this.scheduleProcessing();
  }

  /**
   * Publish multiple events atomically
   */
  publishBatch(events: readonly BusEvent[]): void {
    for (const event of events) {
      if (this.queue.length >= this.maxQueueSize) {
        this.applyBackpressure();
      }
      this.queue.push(event);
    }
    this.scheduleProcessing();
  }

  /**
   * Get current queue depth for monitoring
   */
  getQueueDepth(): number {
    return this.queue.length;
  }

  /**
   * Flush queue synchronously (for shutdown)
   */
  async flush(): Promise<void> {
    while (this.queue.length > 0) {
      await this.processQueue();
    }
  }

  private scheduleProcessing(): void {
    if (!this.processing) {
      this.processing = true;
      queueMicrotask(() => this.processQueue());
    }
  }

  private async processQueue(): Promise<void> {
    this.processing = true;

    while (this.queue.length > 0) {
      const event = this.queue.shift()!;
      await this.dispatchEvent(event);
    }

    this.processing = false;

    // Check if new events were added during processing
    if (this.queue.length > 0) {
      this.scheduleProcessing();
    }
  }

  private async dispatchEvent(event: BusEvent): Promise<void> {
    const specificHandlers = this.handlers.get(event.type) ?? new Set();
    const wildcardHandlers = this.handlers.get("*") ?? new Set();
    const allHandlers = new Set([...specificHandlers, ...wildcardHandlers]);

    // Execute handlers in parallel, but don't block the receive loop
    const promises = Array.from(allHandlers).map((handler) =>
      Promise.resolve(handler(event)).catch((err: unknown) => {
        // Log but don't throw - handler errors shouldn't crash the bus
        console.error(`[EventBus] Handler error for ${event.type}:`, err);
      })
    );

    await Promise.allSettled(promises);
  }

  private applyBackpressure(): void {
    // Remove oldest non-critical events first
    const nonCriticalIndex = this.queue.findIndex(
      (e) => {
        const parts = e.type.replace("normalized-", "").split("-");
        const category = parts[0] ?? "unknown";
        return !this.criticalCategories.has(category);
      }
    );

    if (nonCriticalIndex >= 0) {
      const dropped = this.queue.splice(nonCriticalIndex, 1)[0];
      if (dropped) {
        console.warn(`[EventBus] Backpressure: dropped ${dropped.type} event`);
      }
    } else if (this.queue.length > 0) {
      // All critical - drop oldest
      const dropped = this.queue.shift();
      if (dropped) {
        console.warn(`[EventBus] Backpressure: dropped critical ${dropped.type} event`);
      }
    }
  }

  /**
   * Create a child bus with filtered event types
   */
  filter(...eventTypes: BusEvent["type"][]): EventBus {
    const child = new EventBus();
    const allowed = new Set(eventTypes);

    this.subscribeAll((event) => {
      if (allowed.has(event.type)) {
        child.publish(event);
      }
    });

    return child;
  }
}

/**
 * Singleton event bus instance for the run
 */
let globalBus: EventBus | null = null;

export function getEventBus(): EventBus {
  if (!globalBus) {
    globalBus = new EventBus();
  }
  return globalBus;
}

export function resetEventBus(): void {
  globalBus = null;
}