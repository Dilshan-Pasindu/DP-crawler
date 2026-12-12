import type { AdapterInfo, AdapterSession, SafetyProtection, TargetDescriptor } from "../../model/index.js";

/**
 * Explicit validation status taxonomy required for Phase 4 capability tracking.
 */
export type TauriCapabilityStatus =
  | "PROVEN"
  | "PARTIALLY_PROVEN"
  | "UNPROVEN"
  | "UNAVAILABLE"
  | "BLOCKED_ENVIRONMENT";

export interface TauriEndpointValidation {
  readonly valid: boolean;
  readonly debuggingEnabled: boolean;
  readonly endpointUrl?: string;
  readonly reason: string;
}

export interface TauriWebViewRuntimeProbe {
  readonly platform: "windows" | "macos";
  readonly runtimeDetected: boolean;
  readonly runtimeKind: "webview2" | "wkwebview";
  readonly runtimeVersion?: string;
  readonly appIdentified: boolean;
  readonly appIdentifier?: string;
  readonly executablePath?: string;
  readonly cdpAvailable: boolean;
  readonly experimentalWebInspectorNote?: string;
  readonly status: TauriCapabilityStatus;
  readonly details: readonly string[];
}

export interface TauriPlatformBridge {
  probe(target: TargetDescriptor): Promise<TauriWebViewRuntimeProbe>;
  openSession(target: TargetDescriptor, baseInfo: AdapterInfo): Promise<AdapterSession>;
  getSafetyProtections(): readonly SafetyProtection[];
}
