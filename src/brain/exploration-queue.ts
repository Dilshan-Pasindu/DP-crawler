import type { UIAction, UniversalNode } from "../model/index.js";
import { classifyRiskyAction } from "./safety.js";

export interface QueueItem {
  readonly node: UniversalNode;
  readonly action: UIAction;
  readonly depth: number;
  readonly path: readonly string[];
  readonly stateFingerprint: string;
  readonly location?: string;
}

export interface QueueLimits {
  readonly maxDepth: number;
  readonly maxRediscoveryPerState: number;
}

/**
 * Bounded exploration queue preventing infinite rediscovery via element/action/state
 * deduplication, per-state rediscovery caps, and maxDepth enforcement.
 */
export class ExplorationQueue {
  private readonly items: QueueItem[] = [];
  private readonly seenKeys = new Set<string>();
  private readonly deferredUnavailableKeys = new Set<string>();
  private readonly firstStateByControl = new Map<string, string>();
  private readonly stateDiscoveryCounts = new Map<string, number>();
  private readonly limits: QueueLimits;

  constructor(limits: QueueLimits) {
    this.limits = limits;
  }

  /**
   * Records a state visit and returns whether rediscovery is still within bounds.
   */
  recordStateDiscovery(stateFingerprint: string): boolean {
    const current = this.stateDiscoveryCounts.get(stateFingerprint) ?? 0;
    const next = current + 1;
    this.stateDiscoveryCounts.set(stateFingerprint, next);
    return next <= this.limits.maxRediscoveryPerState;
  }

  /**
   * Enqueues an item if within depth bounds and not previously queued for this element/action.
   * Upgrades an unvisited queued item if rediscovery reveals it became visible and enabled.
   */
  private key(item: QueueItem): string {
    const oncePerRun = this.oncePerRun(item);
    const base = `${item.node.key}::${item.action.type}`;
    return oncePerRun ? base : `${base}::${item.stateFingerprint}`;
  }

  private oncePerRun(item: QueueItem): boolean {
    return item.node.gated || item.action.type === "fillForm" ||
      classifyRiskyAction(item.node, item.action).risky;
  }

  enqueue(item: QueueItem): boolean {
    if (item.depth > this.limits.maxDepth) {
      return false;
    }
    const dedupKey = this.key(item);
    const controlKey = `${item.node.key}::${item.action.type}`;
    const firstActionableState = this.firstStateByControl.get(controlKey);
    if (item.node.visible && item.node.enabled &&
      firstActionableState !== undefined && firstActionableState !== item.stateFingerprint) {
      // A persistent control does not need another click just because another
      // control changed the page. A newly available control is still eligible.
      return false;
    }
    if (this.seenKeys.has(dedupKey)) {
      const pendingIndex = this.items.findIndex(
        (existing) => this.key(existing) === dedupKey,
      );
      if (pendingIndex >= 0) {
        const existing = this.items[pendingIndex];
        const wasUnavailable = existing !== undefined && (!existing.node.visible || !existing.node.enabled);
        if (wasUnavailable && item.node.visible && item.node.enabled) {
          this.items[pendingIndex] = item;
          return true;
        }
      }
      if (pendingIndex < 0 && this.deferredUnavailableKeys.has(dedupKey) && item.node.visible && item.node.enabled) {
        this.deferredUnavailableKeys.delete(dedupKey);
        this.firstStateByControl.set(controlKey, item.stateFingerprint);
        this.items.push(item);
        return true;
      }
      return false;
    }
    this.seenKeys.add(dedupKey);
    if (item.node.visible && item.node.enabled && !this.firstStateByControl.has(controlKey)) {
      this.firstStateByControl.set(controlKey, item.stateFingerprint);
    }
    this.items.push(item);
    return true;
  }

  /** Explore newly revealed controls while their state is still active. */
  prioritizeState(stateFingerprint: string): void {
    const matching = this.items.filter((item) => item.stateFingerprint === stateFingerprint);
    matching.sort((a, b) => {
      const firstState = (item: QueueItem): boolean =>
        this.firstStateByControl.get(`${item.node.key}::${item.action.type}`) === stateFingerprint;
      return Number(firstState(b)) - Number(firstState(a));
    });
    const others = this.items.filter((item) => item.stateFingerprint !== stateFingerprint);
    this.items.splice(0, this.items.length, ...matching, ...others);
  }

  dequeue(): QueueItem | undefined {
    const item = this.items.shift();
    if (item !== undefined && (!item.node.visible || !item.node.enabled) && this.oncePerRun(item)) {
      // Keep deduplication while unavailable; permit one retry only after it becomes actionable.
      this.deferredUnavailableKeys.add(this.key(item));
    }
    return item;
  }

  size(): number {
    return this.items.length;
  }

  drainRemaining(): QueueItem[] {
    return this.items.splice(0, this.items.length);
  }
}
