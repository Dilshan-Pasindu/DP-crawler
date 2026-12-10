/**
 * Evidence Pipeline Types
 * Core types for the event bus, evidence store, and diagnostic pipeline
 */

import type { TargetDescriptor } from "../model/target.js";
import type { UIAction } from "../model/actions.js";
import type { UniversalNode } from "../model/universal-node.js";
import type { ScreenshotEvidence } from "../model/session.js";

export type { ScreenshotEvidence };

/**
 * Raw CDP event envelope before normalization
 */
export interface RawCdpEvent {
  readonly eventId: string;
  readonly runId: string;
  readonly targetId: string;
  readonly sessionId?: string;
  readonly receivedAt: string;           // ISO timestamp
  readonly monotonicTimestamp: number;   // High-resolution monotonic time
  readonly domain: string;
  readonly method: string;
  readonly params: unknown;
}

/**
 * Normalized diagnostic event for analysis and correlation
 */
export interface NormalizedEvent {
  readonly diagnosticId: string;
  readonly runId: string;
  readonly targetId: string;
  readonly sessionId?: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly actionId?: string;
  readonly timestamp: string;
  readonly monotonicTimestamp: number;
  readonly category: "console" | "exception" | "network" | "navigation" | "dialog" | "dom" | "platform" | "screenshot" | "action";
  readonly severity?: "debug" | "info" | "warning" | "error" | "critical";
  readonly source: "application" | "third-party" | "browser-environment" | "crawler-generated" | "safety-policy-blocked" | "test-environment" | "unknown";
  readonly summary: string;
  readonly rawEvidenceId: string;        // References a source evidence record; for action-only signals this is the normalized record ID
  readonly detail?: unknown;             // Full normalized payload
}

/**
 * Action context for correlation
 */
export interface ActionContext {
  readonly runId: string;
  readonly actionId: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly elementId?: string;
  readonly actionType: string;
  readonly actionParams?: Record<string, unknown>;
  readonly startedAt: string;
  readonly dispatchedAt?: string;
  readonly completedAt?: string;
  readonly urlBefore?: string;
  readonly urlAfter?: string;
  readonly dispatchState: "not-dispatched" | "dispatched" | "uncertain";
  readonly safetyEvaluation?: {
    readonly allowed: boolean;
    readonly ruleLayer: string;
    readonly reason: string;
  };
}

/**
 * Correlation edge between action and diagnostic event
 */
export interface CorrelationEdge {
  readonly correlationId: string;
  readonly runId: string;
  readonly actionId: string;
  readonly diagnosticId: string;
  readonly reason: "temporal" | "request-id" | "initiator" | "navigation" | "dom-mutation" | "stack-trace" | "explicit";
  readonly confidence: "low" | "medium" | "high";
  readonly description: string;
}

/**
 * Network request/response metadata
 */
export interface NetworkRequestEvidence {
  readonly requestId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly loaderId?: string;
  readonly documentURL?: string;
  readonly request: {
    readonly url: string;              // Redacted
    readonly method: string;
    readonly resourceType: string;
    readonly headers: Record<string, string>;  // Redacted
    readonly postData?: string;        // Redacted, if captured
    readonly initiator?: {
      readonly type: string;
      readonly url?: string;
      readonly lineNumber?: number;
      readonly columnNumber?: number;
    };
    readonly timestamp: string;
    readonly monotonicTimestamp: number;
  };
  readonly response?: {
    readonly status: number;
    readonly statusText: string;
    readonly mimeType: string;
    readonly headers: Record<string, string>;  // Redacted
    readonly encodedDataLength: number;
    readonly fromCache: boolean;
    readonly fromServiceWorker: boolean;
    readonly timing?: {
      readonly requestTime: number;
      readonly proxyStart?: number;
      readonly proxyEnd?: number;
      readonly dnsStart?: number;
      readonly dnsEnd?: number;
      readonly connectStart?: number;
      readonly connectEnd?: number;
      readonly sslStart?: number;
      readonly sslEnd?: number;
      readonly sendStart?: number;
      readonly sendEnd?: number;
      readonly receiveHeadersEnd?: number;
    };
    readonly timestamp: string;
    readonly monotonicTimestamp: number;
  };
  readonly failure?: {
    readonly errorText: string;
    readonly classification: "dns-failure" | "connection-refused" | "connection-reset" | "timeout" | "blocked-by-policy" | "cancelled" | "cors-failure" | "tls-failure" | "unknown";
    readonly canceled: boolean;
  };
  readonly redirectChain?: readonly string[];  // Request IDs
  readonly websocket?: {
    readonly frames: readonly {
      readonly opcode: number;
      readonly payload: string;
      readonly timestamp: string;
    }[];
  };
}

/**
 * Console message evidence
 */
export interface ConsoleMessageEvidence {
  readonly messageId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly type: "log" | "info" | "debug" | "warning" | "error" | "assert" | "trace" | "dir" | "table";
  readonly text: string;               // Redacted
  readonly args?: readonly unknown[];
  readonly stackTrace?: string;
  readonly timestamp: string;
  readonly monotonicTimestamp: number;
}

/**
 * JavaScript exception evidence
 */
export interface ExceptionEvidence {
  readonly exceptionId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly description: string;
  readonly stackTrace?: string;
  readonly scriptId?: string;
  readonly url?: string;
  readonly lineNumber?: number;
  readonly columnNumber?: number;
  readonly timestamp: string;
  readonly monotonicTimestamp: number;
}

/**
 * Navigation event evidence
 */
export interface NavigationEvidence {
  readonly navigationId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly url: string;
  readonly loaderId: string;
  readonly type: "navigate" | "reload" | "back-forward" | "same-document" | "frame-navigated";
  readonly timestamp: string;
  readonly monotonicTimestamp: number;
}

/**
 * DOM mutation evidence
 */
export interface DomMutationEvidence {
  readonly mutationId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly targetElementKey?: string;
  readonly mutationType: "attribute" | "text" | "child-list" | "subtree" | "element-replaced" | "element-removed";
  readonly description: string;
  readonly timestamp: string;
  readonly monotonicTimestamp: number;
}

/**
 * Run manifest with integrity hashes
 */
export interface RunManifest {
  readonly runId: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly schemaVersion: string;
  readonly toolVersion: string;
  readonly target: TargetDescriptor;
  readonly configHash: string;
  readonly evidence: {
    readonly rawCdpEvents: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly normalizedEvents: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly actions: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly correlations: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly screenshots: { readonly count: number; readonly files: readonly { readonly evidenceId: string; readonly sha256: string; readonly file: string }[] };
    readonly networkRequests: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly consoleMessages: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly exceptions: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly navigations: { readonly count: number; readonly sha256: string; readonly file: string };
    readonly domMutations: { readonly count: number; readonly sha256: string; readonly file: string };
  };
  readonly limitations: readonly string[];
  readonly truncated: boolean;
}

/**
 * Evidence store configuration
 */
export interface EvidenceStoreConfig {
  readonly runId: string;
  readonly outputDir: string;
  readonly maxRawCdpEvents?: number;
  readonly maxNormalizedEvents?: number;
  readonly maxNetworkBodies?: number;
  readonly maxBodyBytes?: number;
  readonly captureRequestBodies?: boolean;
  readonly captureResponseBodies?: boolean;
  readonly redactSensitiveData?: boolean;
}

/**
 * Event bus subscription
 */
export interface EventSubscription {
  unsubscribe(): void;
}

/**
 * Event handler type
 */
export type EventHandler<T = NormalizedEvent> = (event: T) => void | Promise<void>;