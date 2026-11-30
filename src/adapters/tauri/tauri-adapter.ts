import type {
  AdapterInfo,
  AdapterSession,
  Platform,
  PlatformAdapter,
  TargetDescriptor,
} from "../../model/index.js";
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
    const probe = await this.probeTarget(target);
    const available =
      target.platform === "windows"
        ? probe.runtimeDetected && probe.cdpAvailable
        : false; // macOS WKWebView has no external CDP; Phase 5 AXUIElement handles native macOS inspection

    return {
      available,
      details: [
        `Status: ${probe.status} (${probe.runtimeKind})`,
        ...probe.details,
        ...(probe.experimentalWebInspectorNote !== undefined
          ? [probe.experimentalWebInspectorNote]
          : []),
      ],
    };
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    const bridge = selectBridge(target.platform);
    const baseInfo: AdapterInfo = {
      ...this.info,
      platform: target.platform,
      capabilities: getCapabilitiesForTauriPlatform(target.platform),
    };
    return bridge.openSession(target, baseInfo);
  }
}
