import type { UIActionType } from "./actions.js";

/**
 * Supported target runtime platforms.
 */
export type Platform =
  | "web"
  | "windows"
  | "macos"
  | "java-windows"
  | "java-macos";

/**
 * Adapter implementation identifiers.
 */
export type AdapterKind =
  | "cdp"
  | "electron-cdp"
  | "tauri-webview"
  | "windows-uia"
  | "macos-ax"
  | "java-access-bridge"
  | "mock";

/**
 * Evidence tier for whether the target backend is isolated for test traffic.
 * NONE or LOW must never be treated as proof that mutating operations are safe.
 */
export type TestEnvVerificationLevel = "HIGH" | "MEDIUM" | "LOW" | "NONE";

/**
 * Explicit narrow safety exception approved by a human operator.
 */
export interface SafetyExceptionRule {
  readonly locatorKey: string;
  readonly action: UIActionType;
  readonly reason: string;
}

/**
 * Network guard rules for web/CDP adapters.
 */
export interface NetworkSafetyConfig {
  readonly allowHttpMutations: readonly {
    readonly method: string;
    readonly match?: "exact" | "contains";
    readonly endpoint: string;
    readonly reason: string;
  }[];
  readonly denyEndpoints: readonly {
    readonly endpoint: string;
    readonly reason: string;
  }[];
  readonly allowWebSocketConnections: readonly {
    readonly endpoint: string;
    readonly reason: string;
  }[];
}

/**
 * Layered safety configuration passed to the brain's safety evaluator.
 */
export interface TargetSafetyConfig {
  readonly allowFormSubmission?: boolean;
  readonly allowExternalNavigation?: boolean;
  readonly confirmRemote: boolean;
  readonly testDataConfirmed: boolean;
  readonly verificationLevel: TestEnvVerificationLevel;
  readonly allowMutationsOnVerifiedEnv: boolean;
  readonly globalDenyTerms: readonly string[];
  readonly targetDenyTerms: readonly string[];
  readonly profileDenyTerms: readonly string[];
  readonly exceptions: readonly SafetyExceptionRule[];
  readonly network: NetworkSafetyConfig;
}

/**
 * Authentication configuration passed to an adapter session.
 * Never embeds raw credentials.
 */
export interface TargetAuthConfig {
  readonly mode: "none" | "replay" | "api-token" | "interactive";
  readonly storageStatePath?: string;
  readonly sessionStoragePath?: string;
  readonly tokenEnvVar?: string;
  readonly loginUrl?: string;
  readonly expectedAuthenticatedSelector?: string;
}

/**
 * Evidence and capture options for a target session.
 */
export interface TargetEvidenceConfig {
  readonly outputDir: string;
  readonly runId?: string;
  readonly screenshots: boolean;
  readonly screenshotMasks: readonly string[];
  /** PNG captured for the same initial page, viewport, and redaction policy. */
  readonly visualBaselinePath?: string;
  readonly trace: "off" | "on-failure" | "on";
  readonly screenshotConfig?: {
    readonly initial: boolean;
    readonly beforeAction: boolean;
    readonly afterAction: boolean;
    readonly onError: boolean;
    readonly fullPage: boolean;
    readonly elementRegion: boolean;
    readonly redactSensitiveRegions: boolean;
    readonly quality: number;
    readonly format: "png" | "jpeg";
  };
  readonly diagnostics?: {
    readonly console: boolean;
    readonly exceptions: boolean;
    readonly network: boolean;
    readonly navigation: boolean;
    readonly websocketMetadata: boolean;
    readonly captureRequestBodies: boolean;
    readonly captureResponseBodies: boolean;
    readonly maxBodyBytes: number;
  };
  readonly analysis?: {
    readonly level1: {
      readonly enabled: boolean;
      readonly minConfidence: "low" | "medium" | "high";
      readonly enabledRules: readonly string[];
      readonly disabledRules: readonly string[];
    };
    readonly level2: {
      readonly enabled: boolean;
      readonly provider: string;
      readonly model: string;
      readonly endpoint?: string;
      readonly apiKeyEnvVar?: string;
      readonly sendScreenshots: boolean;
      readonly sendDomSnapshots: boolean;
      readonly sendNetworkBodies: boolean;
      readonly maxEvidenceBytes: number;
      readonly timeoutSeconds: number;
    };
  };
}

/**
 * Windows UI Automation adapter-specific options.
 */
export interface WindowsTargetConfig {
  readonly uiaBackend: "uia3" | "uia2";
  readonly helperCommand?: string;
  readonly helperArgs?: readonly string[];
  readonly operationTimeoutMs?: number;
  readonly startCommand?: string;
}

/**
 * macOS native Accessibility (AXUIElement) adapter-specific options.
 */
export interface MacosTargetConfig {
  readonly helperCommand?: string;
  readonly helperArgs?: readonly string[];
  readonly operationTimeoutMs?: number;
  readonly startCommand?: string;
  readonly bundleId?: string;
  readonly includeMenuBar?: boolean;
}

/**
 * Java Desktop (Swing / JavaFX via macOS AX or Windows Java Access Bridge) options.
 */
export interface JavaTargetConfig {
  readonly toolkit?: "swing" | "javafx";
  readonly helperCommand?: string;
  readonly helperArgs?: readonly string[];
  readonly operationTimeoutMs?: number;
  readonly startCommand?: string;
  readonly javaHome?: string;
  readonly modulePath?: string;
  readonly mainClass?: string;
  readonly bundleId?: string;
  readonly includeMenuBar?: boolean;
}

/**
 * Explicit post-action evidence required to verify a workflow result.
 * All supplied expectations must match the state observed after the action.
 */
export interface SuccessCriterion {
  readonly actionKey: string;
  readonly expectedPath?: string;
  readonly expectedVisibleTestId?: string;
  readonly expectedState?: {
    readonly testId: string;
    readonly marker: "selected:true" | "selected:false" | "expanded:true" | "expanded:false" |
      "checked:true" | "checked:false" | "pressed:true" | "pressed:false";
  };
}

/**
 * Target application descriptor establishing platform, identity, and boundaries.
 */
export interface TargetDescriptor {
  readonly id: string;
  readonly name: string;
  readonly platform: Platform;
  readonly adapter: AdapterKind;
  readonly entryPoint: string;
  readonly allowedOrigins: readonly string[];
  readonly processIdentity?: string;
  readonly buildId?: string;
  readonly executablePath?: string;
  readonly cdpEndpoint?: string;
  readonly v8InspectorEndpoint?: string;
  readonly isRemote: boolean;
  /** When false, launches a visible GUI browser window (default true). */
  readonly headless?: boolean;
  /** When true, streams periodic live viewport frames to dashboard observers. */
  readonly liveStream?: boolean;
  readonly safety: TargetSafetyConfig;
  readonly auth?: TargetAuthConfig;
  readonly successCriteria?: readonly SuccessCriterion[];
  readonly evidence?: TargetEvidenceConfig;
  readonly windows?: WindowsTargetConfig;
  readonly macos?: MacosTargetConfig;
  readonly java?: JavaTargetConfig;
}
