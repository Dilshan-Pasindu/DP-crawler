export type ApiSuccessResponse<T> = {
  readonly success: true;
  readonly data: T;
  readonly error: null;
  readonly timestamp: string;
};

export type ApiErrorResponse = {
  readonly success: false;
  readonly data: null;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly correlationId: string;
    readonly details?: unknown;
  };
  readonly timestamp: string;
};

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export type PlatformKind = "web" | "electron" | "tauri" | "windows" | "macos" | "java";
export type AdapterKind =
  | "cdp"
  | "electron-cdp"
  | "tauri-webview"
  | "windows-uia"
  | "macos-ax"
  | "java-access-bridge";

export type CapabilityState = "supported" | "unsupported" | "not_verified";

export interface CapabilityStatus {
  readonly state: CapabilityState;
  readonly reason: string | null;
  readonly verifiedAt?: string;
}

export interface AdapterCapabilityMatrixEntry {
  readonly adapter: AdapterKind;
  readonly platform: PlatformKind;
  readonly availableOnHost: boolean;
  readonly availabilityDetails: readonly string[];
  readonly capabilities: {
    readonly navigation: CapabilityStatus;
    readonly domInspection: CapabilityStatus;
    readonly accessibility: CapabilityStatus;
    readonly screenshots: CapabilityStatus;
    readonly networkMonitoring: CapabilityStatus;
    readonly consoleDiagnostics: CapabilityStatus;
    readonly runtimeExceptions: CapabilityStatus;
    readonly websocketInspection: CapabilityStatus;
    readonly stateRestore: CapabilityStatus;
    readonly level1Analysis: CapabilityStatus;
    readonly level2Analysis: CapabilityStatus;
    readonly pauseResume: CapabilityStatus;
    readonly cancel: CapabilityStatus;
    readonly interactiveInput: CapabilityStatus;
  };
}

export type CrawlSessionState =
  | "queued"
  | "starting"
  | "running"
  | "cancelling"
  | "cancelled"
  | "interrupted"
  | "completed"
  | "failed";

export type SafetyPosture = "safe" | "elevated" | "unrestricted";

export interface ProjectEnvironmentTag {
  readonly kind: "local" | "staging" | "test" | "other";
}

export interface DashboardAuthConfig {
  readonly mode: "none" | "replay" | "api-token";
  readonly storageStatePath?: string;
  readonly sessionStoragePath?: string;
  readonly tokenEnvVar?: string;
  readonly loginUrl?: string;
  readonly expectedAuthenticatedSelector?: string;
}

export interface CrawlPresetConfig {
  readonly auth?: DashboardAuthConfig;
  readonly successCriteria?: readonly {
    readonly actionKey: string;
    readonly expectedPath?: string;
    readonly expectedVisibleTestId?: string;
    readonly expectedState?: {
      readonly testId: string;
      readonly marker: "selected:true" | "selected:false" | "expanded:true" | "expanded:false" |
        "checked:true" | "checked:false" | "pressed:true" | "pressed:false";
    };
  }[];
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly isBuiltIn?: boolean;
  readonly target: {
    readonly platform: PlatformKind;
    readonly adapter: AdapterKind;
    readonly entryPoint: string;
    readonly workingDirectory?: string;
    readonly cdpEndpoint?: string;
    readonly processIdentity?: string;
  };
  readonly scope: {
    readonly maxDepth: number;
    readonly maxPages: number;
    readonly maxInteractions: number;
    readonly navigationTimeoutMs: number;
    readonly actionTimeoutMs: number;
    readonly maxRunMinutes: number;
    readonly maxElementRetries: number;
    readonly maxRediscoveryPerState: number;
    readonly featureScope?: {
      readonly includePaths?: readonly string[];
      readonly excludePaths?: readonly string[];
      readonly featureLabel?: string;
    };
  };
  readonly capture: {
    readonly screenshots: boolean;
    readonly screenshotQuality: number;
    readonly screenshotFormat: "png" | "jpeg";
    readonly visualBaselinePath?: string;
    readonly fullPageScreenshots: boolean;
    readonly domInspection: boolean;
    readonly accessibilityInspection: boolean;
    readonly networkMonitoring: boolean;
    readonly consoleMonitoring: boolean;
    readonly runtimeDiagnostics: boolean;
    readonly websocketMonitoring: boolean;
    readonly level1Analysis: boolean;
    readonly level2Analysis: boolean;
    readonly level2Provider: "openai-compatible" | "openrouter-free" | "deterministic";
    readonly level2Model: string;
    readonly level2Endpoint?: string;
    readonly level2ApiKeyEnvVar?: string;
    readonly level2MaxEvidenceBytes: number;
    readonly level2TimeoutSeconds: number;
    readonly enableInteractiveInput: boolean;
    readonly showLiveBrowser?: boolean;
  };
  readonly safety: {
    readonly verificationLevel?: "NONE" | "LOW" | "MEDIUM" | "HIGH";
    readonly allowHttpMutations?: readonly { readonly method: string; readonly endpoint: string; readonly reason: string }[];
    readonly allowWebSocketConnections?: readonly { readonly endpoint: string; readonly reason: string }[];
    readonly allowedOrigins: readonly string[];
    readonly blockedUrlPatterns: readonly string[];
    readonly allowDestructive: boolean;
    readonly allowFormSubmission: boolean;
    readonly allowExternalNavigation: boolean;
    readonly httpMutationPolicy: "block" | "read-only-get" | "allow";
    readonly websocketPolicy: "block-unapproved" | "observe" | "allow";
    readonly confirmRemote: boolean;
    readonly testEnvironmentConfirmed: boolean;
  };
  readonly updatedAt: string;
}

export interface ProjectRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly platform: PlatformKind;
  readonly adapter: AdapterKind;
  readonly entryPoint: string;
  readonly environment: "local" | "staging" | "test" | "other";
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastRunAt?: string;
  readonly lastRunStatus?: CrawlSessionState;
  readonly presets: readonly CrawlPresetConfig[];
}

export type FindingTriageStatus =
  | "open"
  | "acknowledged"
  | "resolved"
  | "false_positive"
  | "wont_fix";

export type FindingSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";

export interface DashboardFindingRecord {
  readonly id: string;
  readonly failureClass: "application" | "automation" | "environment" | "inconclusive";
  readonly certainty: "observed" | "likely" | "hypothesis";
  readonly confirmed: boolean;
  readonly findingStatus: "NEW" | "KNOWN" | "FIXED_CANDIDATE" | "REVIEW_REQUIRED";
  readonly sessionId: string;
  readonly projectId: string;
  readonly category: string;
  readonly severity: FindingSeverity;
  readonly triageStatus: FindingTriageStatus;
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly impact: string;
  readonly detectionMethod: string;
  readonly analysisLevel: "L1" | "L2";
  readonly confidence: "HIGH" | "MEDIUM" | "LOW";
  readonly observedFacts: readonly string[];
  readonly inferredNotes: readonly { readonly statement: string; readonly basis: string; readonly certainty: "likely" | "hypothesis" }[];
  readonly remediation: string;
  readonly elementKey: string;
  readonly elementName: string;
  readonly elementRole: string;
  readonly pageContext?: string;
  readonly platform: PlatformKind;
  readonly evidenceRefs: readonly string[];
  readonly level2?: {
    readonly status: "completed" | "failed" | "skipped" | "unavailable";
    readonly message: string;
    readonly advisory?: {
      readonly rootCauseTheme: string;
      readonly remediationHint: string;
      readonly reproSummary: string;
      readonly supportingEvidenceRefs: readonly string[];
    };
  };
  readonly detectedAt: string;
}

export interface CrawlSessionKpis {
  readonly pagesDiscovered: number;
  readonly elementsInspected: number;
  readonly actionsExecuted: number;
  readonly screenshotsCaptured: number;
  readonly findingsCount: number;
  readonly severityCounts: Record<FindingSeverity, number>;
  readonly networkRequests: number;
  readonly failedRequests: number;
  readonly consoleErrors: number;
}

export interface CrawlSessionRecord {
  readonly id: string;
  readonly runId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly targetEntryPoint: string;
  readonly platform: PlatformKind;
  readonly adapter: AdapterKind;
  readonly state: CrawlSessionState;
  readonly safetyPosture: SafetyPosture;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly durationMs?: number;
  readonly outputDir: string;
  readonly config: CrawlPresetConfig;
  readonly kpis: CrawlSessionKpis;
  readonly currentUrl?: string;
  readonly currentStep?: string;
  readonly latestScreenshotId?: string;
  readonly failureReason?: string;
  readonly lastSuccessfulStep?: string;
  readonly limitations: readonly string[];
  readonly supportsPauseResume: boolean;
  readonly supportsCancel: boolean;
}

export type DashboardEventType =
  | "crawl.started"
  | "crawl.progress"
  | "crawl.completed"
  | "crawl.failed"
  | "crawl.cancelled"
  | "page.discovered"
  | "screen.discovered"
  | "navigation.started"
  | "navigation.completed"
  | "interaction.started"
  | "interaction.completed"
  | "screenshot.captured"
  | "network.request"
  | "network.failure"
  | "console.error"
  | "finding.detected"
  | "analysis.completed"
  | "evidence.created"
  | "input.requested"
  | "input.responded"
  | "input.skipped"
  | "input.timeout"
  | "graph.updated"
  | "browser.frame";

export interface BehaviorGraphData {
  readonly nodes: readonly {
    readonly id: string;
    readonly location: string;
    readonly stateFingerprint: string;
    readonly nodeCount: number;
    readonly interactiveCount: number;
    readonly findingsCount: number;
    readonly maxSeverity?: FindingSeverity;
    readonly firstSeenAt?: string;
  }[];
  readonly edges: readonly {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly actionLabel: string;
    readonly elementKey: string;
    readonly outcome: string;
    readonly observed: true;
  }[];
}

export interface DashboardEventEnvelope {
  readonly eventId: string;
  readonly seq: number;
  readonly sessionId: string;
  readonly type: DashboardEventType;
  readonly level: "debug" | "info" | "warn" | "error";
  readonly category: "lifecycle" | "navigation" | "interaction" | "screenshot" | "network" | "console" | "finding" | "analysis" | "evidence" | "input";
  readonly message: string;
  readonly timestamp: string;
  readonly payload: Record<string, unknown>;
}

export interface EvidenceItemMetadata {
  readonly evidenceId: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly type: "screenshot" | "console" | "network" | "exception" | "navigation";
  readonly timestamp: string;
  readonly title: string;
  readonly pageUrl?: string;
  readonly actionId?: string;
  readonly format?: "png" | "jpeg";
  readonly width?: number;
  readonly height?: number;
  readonly sha256?: string;
  readonly redactionApplied: boolean;
  readonly findingIds: readonly string[];
  readonly detail: Record<string, unknown>;
}

export interface NetworkRequestRecord {
  readonly requestId: string;
  readonly sessionId: string;
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  readonly status?: number;
  readonly statusText?: string;
  readonly failed: boolean;
  readonly failureReason?: string;
  readonly blockedByPolicy: boolean;
  readonly startedAt: string;
  readonly durationMs?: number;
  readonly encodedDataLength?: number;
  readonly requestHeaders: Record<string, string>;
  readonly responseHeaders: Record<string, string>;
  readonly redactedFields: readonly string[];
  readonly actionId?: string;
}

export interface ReportRecord {
  readonly id: string;
  readonly title: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly format: "html" | "json" | "markdown";
  readonly reportType: "summary" | "technical" | "level1" | "level2" | "comparison";
  readonly status: "queued" | "generating" | "ready" | "failed";
  readonly createdAt: string;
  readonly completedAt?: string;
  readonly sizeBytes?: number;
  readonly filePath?: string;
  readonly severityCounts: Record<FindingSeverity, number>;
  readonly error?: string;
}

export interface BaselineRecord {
  readonly id: string;
  readonly name: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly createdAt: string;
  readonly notes: string;
  readonly findingCount: number;
  readonly severityCounts: Record<FindingSeverity, number>;
  readonly findingIds: readonly string[];
}

export interface ComparisonRecord {
  readonly id: string;
  readonly baselineSessionId: string;
  readonly currentSessionId: string;
  readonly createdAt: string;
  readonly comparable: boolean;
  readonly warnings: readonly string[];
  readonly summary: {
    readonly newFindings: number;
    readonly resolvedFindings: number;
    readonly persistentFindings: number;
    readonly regressedFindings: number;
  };
  readonly findingsDiff: readonly {
    readonly findingId: string;
    readonly title: string;
    readonly severity: string;
    readonly category: string;
    readonly status: "new" | "resolved" | "persistent" | "regressed";
  }[];
  readonly screenshotDiffs: readonly {
    readonly evidenceId: string;
    readonly baselineEvidenceId?: string;
    readonly currentEvidenceId?: string;
    readonly percentDifference?: number;
    readonly status: "new" | "changed" | "unchanged" | "missing-current";
  }[];
}

export interface NotificationRecord {
  readonly id: string;
  readonly title: string;
  readonly message: string;
  readonly severity: "info" | "success" | "warning" | "error";
  readonly sessionId?: string;
  readonly reportId?: string;
  readonly createdAt: string;
  readonly read: boolean;
}

export type WorkerState =
  | "connecting"
  | "online"
  | "idle"
  | "busy"
  | "degraded"
  | "offline"
  | "disabled"
  | "unhealthy";

export type WorkerJobState =
  | "queued"
  | "assigned"
  | "starting"
  | "running"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

export interface WorkerCapabilityReport {
  readonly status: CapabilityState;
  readonly verifiedAt?: string;
  readonly reason?: string | null;
}

export interface WorkerRecord {
  readonly id: string;
  readonly name: string;
  readonly os: "darwin" | "win32" | "linux";
  readonly osVersion: string;
  readonly arch: string;
  readonly workerVersion: string;
  readonly adapters: readonly AdapterKind[];
  readonly capabilities: Record<string, WorkerCapabilityReport>;
  readonly state: WorkerState;
  readonly activeJobId?: string;
  readonly registeredAt: string;
  readonly lastSeenAt: string;
  readonly revoked: boolean;
}

export interface WorkerJobRecord {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId?: string;
  readonly presetId?: string;
  readonly requiredOs?: "darwin" | "win32" | "linux";
  readonly requiredAdapter: AdapterKind;
  readonly requiredCapabilities: readonly string[];
  readonly assignedWorkerId?: string;
  readonly state: WorkerJobState;
  readonly createdAt: string;
  readonly assignedAt?: string;
  readonly finishedAt?: string;
  readonly reason?: string;
}

/**
 * Input field definition for human-in-the-loop requests (shared with frontend).
 */
export interface InputField {
  readonly name: string;
  readonly label: string;
  readonly type: "text" | "password" | "email" | "tel" | "select" | "checkbox" | "hidden";
  readonly required: boolean;
  readonly placeholder?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly sensitive: boolean;
  readonly autocomplete?: string;
}

/**
 * Request for human input on a gated element.
 */
export interface InputRequest {
  readonly requestId: string;
  readonly sessionId: string;
  readonly elementKey: string;
  readonly gateType: "login" | "otp" | "captcha" | "consent" | "payment" | "custom";
  readonly prompt: string;
  readonly fields: readonly InputField[];
  readonly timeoutMs: number;
  readonly allowSkip: boolean;
  readonly createdAt: string;
  readonly status: "pending" | "submitted" | "skipped" | "timeout" | "cancelled";
  readonly respondedAt?: string;
  readonly values?: Readonly<Record<string, string>>;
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
 * Capability status for input requests.
 */
export interface InputRequestCapabilityStatus {
  readonly state: "supported" | "unsupported" | "not_verified";
  readonly reason: string | null;
  readonly verifiedAt?: string;
}

export interface GitChangedFile {
  readonly path: string;
  readonly status: "added" | "modified" | "deleted" | "renamed" | "untracked" | "other";
  readonly source: "commit-range" | "working-tree";
}

export interface GitImpactedArea {
  readonly area: string;
  readonly files: readonly string[];
  readonly suggestedPaths: readonly string[];
  readonly confidence: "observed" | "inferred";
}

export interface GitImpactAnalysisResult {
  readonly repoRoot: string;
  readonly branch: string;
  readonly baseRef?: string;
  readonly headRef?: string;
  readonly pullRequestNumber?: number;
  readonly changedFiles: readonly GitChangedFile[];
  readonly impactedAreas: readonly GitImpactedArea[];
  readonly suggestedFeatureScope: {
    readonly featureLabel: string;
    readonly includePaths: readonly string[];
    readonly excludePaths: readonly string[];
  };
  readonly notes: readonly string[];
}
