import type { UIAction } from "./actions.js";
import type { AdapterInfo } from "./capabilities.js";
import type { SignalEvent } from "./outcome.js";
import type { UniversalNode } from "./universal-node.js";
import type { GateType } from "./universal-node.js";

/**
 * Screenshot evidence metadata
 */
export interface ScreenshotEvidence {
  readonly evidenceId: string;
  readonly runId: string;
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly capturedAt: string;
  readonly url?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly deviceScaleFactor?: number;
  readonly captureMode: "viewport" | "full-page" | "element-region" | "error-context" | "before-action" | "after-action" | "checkpoint" | "initial";
  readonly redactionApplied: boolean;
  readonly redactionRegions?: readonly { readonly selector: string; readonly reason: string }[];
  readonly sha256: string;
  readonly filePath: string;
  readonly width: number;
  readonly height: number;
  readonly format: "png" | "jpeg";
}

/**
 * Individual safety protection status reported by the active adapter and engine.
 */
export interface SafetyProtection {
  readonly name: string;
  readonly active: boolean;
  readonly required: boolean;
  readonly reason?: string;
}

/**
 * Explicit summary of active vs. unavailable protections.
 */
export interface SafetyCoverageReport {
  readonly activeProtections: readonly string[];
  readonly unavailableProtections: readonly string[];
  readonly missingRequiredProtections: readonly string[];
  readonly fullCoverage: boolean;
}

/**
 * Bounded scroll progress recorded during discovery.
 */
export interface ScrollDiscoveryState {
  readonly containerId: string;
  readonly scrollAttempts: number;
  readonly newNodeCount: number;
  readonly lastStateFingerprint: string;
  readonly scrollLimitReached: boolean;
  readonly noNewNodesStreak: number;
}

/**
 * Lightweight, platform-neutral snapshot of the current UI state.
 */
export interface StateSnapshot {
  readonly location: string;
  readonly stateHash: string;
  readonly nodes: readonly UniversalNode[];
  readonly scrollLimitReached?: boolean;
  readonly scrollStates?: readonly ScrollDiscoveryState[];
}

/**
 * Result returned by an adapter after attempting a single UIAction.
 */
export interface InteractionExecutionResult {
  readonly attempted: boolean;
  readonly succeeded: boolean;
  readonly obscured: boolean;
  readonly unstable: boolean;
  readonly dispatchMayHaveHappened?: boolean;
  readonly unsupportedReason?: string;
  readonly signals: readonly SignalEvent[];
  readonly evidenceRef?: string;
}

/**
 * Typed error raised when a session cannot safely start or continue (e.g. expired auth).
 */
export class RunBlockedError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "RunBlockedError";
    this.code = code;
  }
}

/**
 * Individual network request/response entry captured during a session.
 */
export interface NetworkLogEntry {
  readonly method: string;
  readonly url: string;
  readonly resourceType: string;
  readonly status?: number;
  readonly ok: boolean;
  readonly sameOrigin: boolean;
  readonly failedReason?: string;
  readonly blockedBySafetyGuard: boolean;
}

/**
 * Console error/warning or uncaught exception entry captured during a session.
 */
export interface ConsoleLogEntry {
  readonly level: "error" | "warning" | "pageerror";
  readonly message: string;
  readonly sameOrigin: boolean;
  readonly location?: string;
}

/**
 * Redacted session-level network, console, and trace diagnostics.
 */
export interface SessionDiagnostics {
  readonly network: readonly NetworkLogEntry[];
  readonly console: readonly ConsoleLogEntry[];
  readonly networkLogPath?: string;
  readonly consoleLogPath?: string;
  readonly tracePath?: string;
}

export interface CollectDiagnosticsOptions {
  readonly hasFailures: boolean;
}

/**
 * Input field definition for human-in-the-loop requests.
 */
export interface InputField {
  readonly name: string;
  readonly label: string;
  readonly type: "text" | "password" | "email" | "tel" | "select" | "checkbox" | "hidden";
  readonly required: boolean;
  readonly placeholder?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly sensitive: boolean; // If true, value is redacted in logs/evidence
  readonly autocomplete?: string;
}

/**
 * Request for human input on a gated element.
 */
export interface InputRequest {
  readonly requestId: string;
  readonly sessionId: string;
  readonly elementKey: string;
  readonly gateType: GateType;
  readonly prompt: string;
  readonly fields: readonly InputField[];
  readonly timeoutMs: number;
  readonly allowSkip: boolean;
  readonly createdAt: string;
}

/**
 * Response to an input request.
 */
export interface InputResponse {
  readonly requestId: string;
  readonly submitted: boolean;
  readonly values: Readonly<Record<string, string>>;
  readonly skipped: boolean;
  readonly respondedAt: string;
}

/**
 * Provider interface for human input requests.
 * Adapters that support interactive input must implement this.
 */
export interface InputProvider {
  /**
   * Requests human input for a gated element.
   * Resolves when user submits or skips, or rejects on timeout/cancellation.
   */
  requestInput(request: InputRequest): Promise<InputResponse>;

  /**
   * Cancels a pending input request.
   */
  cancelInput(requestId: string): Promise<void>;
}

/**
 * Controlled adapter session representing a single target inspection/crawl context.
 */
export interface AdapterSession {
  readonly sessionId: string;
  readonly adapterInfo: AdapterInfo;

  /**
   * Reports which safety protections are active or unavailable for this session.
   */
  getSafetyCoverage(): Promise<readonly SafetyProtection[]>;

  /**
   * Discovers the current UI tree without modifying application state.
   */
  discover(): Promise<StateSnapshot>;

  /** Verifies a configured web selector without modifying application state. */
  isSelectorVisible?(selector: string): Promise<boolean>;

  /**
   * Re-resolves a previously discovered node after state changes or detachment.
   */
  resolveNode(node: UniversalNode): Promise<UniversalNode | null>;

  /**
   * Executes an explicit UI action on a resolved node.
   */
  executeAction(node: UniversalNode, action: UIAction): Promise<InteractionExecutionResult>;

  /**
   * Captures a redacted/masked screenshot reference when supported.
   * @deprecated Use captureScreenshotEvidence for enhanced metadata
   */
  captureScreenshot(label: string): Promise<string | null>;

  /**
   * Captures a screenshot with full metadata for evidence pipeline.
   * Optional - adapters that don't support enhanced screenshots can omit this.
   */
  captureScreenshotEvidence?(options: {
    readonly actionId?: string;
    readonly targetId: string;
    readonly captureMode: ScreenshotEvidence["captureMode"];
    readonly url?: string;
    readonly element?: UniversalNode;
    readonly maskSelectors?: readonly string[];
  }): Promise<ScreenshotEvidence | null>;

  /**
   * Restores the application to its baseline entry state without clicking destructive UI controls.
   */
  restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }>;

  /**
   * Navigates to a specific URL within the session (browser/webview adapters).
   */
  navigate?(url: string): Promise<void>;

  /**
   * Optional hook to finalize trace archives and return redacted session network/console logs.
   */
  collectDiagnostics?(options: CollectDiagnosticsOptions): Promise<SessionDiagnostics | null>;

  /**
   * Disposes all underlying browser/process resources cleanly.
   */
  dispose(): Promise<void>;

  /** Bounded, body-free browser protocol metadata captured before navigation. */
  drainProtocolEvents?(): {
    readonly events: readonly { readonly method: string; readonly params: Readonly<Record<string, unknown>>; readonly receivedAt: string }[];
    readonly truncated: boolean;
  };

  /**
   * Optional: Subscribe to live viewport frames (base64 JPEG/PNG) during active execution.
   */
  subscribeLiveFrames?(
    listener: (frame: { readonly data: string; readonly mimeType: string; readonly url: string }) => void,
  ): () => void;

  /**
   * Optional: Provider for human-in-the-loop input requests.
   * When present, the crawl engine will pause on gated elements and request user input.
   */
  readonly inputProvider?: InputProvider;
}
