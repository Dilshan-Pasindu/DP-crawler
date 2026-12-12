import type {
  AdapterInfo,
  AdapterSession,
  Platform,
  PlatformAdapter,
  TargetDescriptor,
} from "../../model/index.js";
import { MacosAxAdapter } from "../macos/ax.js";
import { verifyMacosProcessBoundary } from "../macos/process.js";
import { checkEmbeddedNativeFallback, openEmbeddedNativeFallback } from "../embedded-native-fallback.js";
import { getCapabilitiesForTauriPlatform } from "./capabilities.js";
import type { TauriPlatformBridge, TauriWebViewRuntimeProbe } from "./contracts.js";
import { macosTauriBridge } from "./macos-webview.js";
import { windowsTauriBridge } from "./windows-webview.js";

function selectBridge(platform: Platform): TauriPlatformBridge {
  return platform === "windows" ? windowsTauriBridge : macosTauriBridge;
}

/**
 * Platform-aware Tauri WebView adapter routing strictly between Windows WebView2
 * and macOS WKWebView implementations without fabricating unsupported parity.
 */
export class TauriWebViewAdapter implements PlatformAdapter {
  readonly info: AdapterInfo = {
    kind: "tauri-webview",
    platform: process.platform === "win32" ? "windows" : "macos",
    version: "0.1.0",
    capabilities: getCapabilitiesForTauriPlatform(
      process.platform === "win32" ? "windows" : "macos",
    ),
  };

  async probeTarget(target: TargetDescriptor): Promise<TauriWebViewRuntimeProbe> {
    return selectBridge(target.platform).probe(target);
  }

  async checkAvailability(target: TargetDescriptor): Promise<{
    readonly available: boolean;
    readonly details: readonly string[];
  }> {
    if (target.platform === "windows" && !target.cdpEndpoint?.trim()) {
      return checkEmbeddedNativeFallback(target);
    }
    const probe = await this.probeTarget(target);
    const nativeIdentityVerified = probe.appIdentified && probe.runtimeDetected &&
      Boolean(probe.appIdentifier) &&
      Boolean(probe.executablePath) &&
      verifyMacosProcessBoundary(target.processIdentity, probe.executablePath ?? "", probe.appIdentifier).valid &&
      (!target.macos?.bundleId || target.macos.bundleId === probe.appIdentifier);
    const nativeAvailability = target.platform === "macos" && nativeIdentityVerified
      ? await new MacosAxAdapter().checkAvailability(target)
      : undefined;
    const available = target.platform === "windows"
      ? probe.runtimeDetected && probe.cdpAvailable
      : nativeIdentityVerified && nativeAvailability?.available === true;

    return {
      available,
      details: [
        `Status: ${probe.status} (${probe.runtimeKind})`,
        ...probe.details,
        ...(target.platform === "macos" ? [
          nativeIdentityVerified
            ? "Coverage: native AXUIElement controls only; WKWebView DOM, network and Rust invoke are not inspected."
            : "Native fallback blocked: WebKit runtime and application identity must be verified.",
          ...(nativeAvailability?.details ?? []),
        ] : []),
        ...(probe.experimentalWebInspectorNote !== undefined
          ? [probe.experimentalWebInspectorNote]
          : []),
      ],
    };
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    const baseInfo: AdapterInfo = {
      ...this.info,
      platform: target.platform,
      capabilities: getCapabilitiesForTauriPlatform(target.platform),
    };
    if (target.platform === "windows" && !target.cdpEndpoint?.trim()) {
      return openEmbeddedNativeFallback(target, baseInfo, "tauri-webview");
    }
    const bridge = selectBridge(target.platform);
    return bridge.openSession(target, baseInfo);
  }
}
