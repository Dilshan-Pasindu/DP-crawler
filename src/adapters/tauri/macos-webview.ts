import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type TargetDescriptor,
} from "../../model/index.js";
import { getTauriSafetyProtections } from "./capabilities.js";
import type { TauriPlatformBridge, TauriWebViewRuntimeProbe } from "./contracts.js";

function extractPlistString(plistXml: string, key: string): string | undefined {
  const regex = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`);
  const match = plistXml.match(regex);
  return match?.[1]?.trim();
}

/**
 * Inspects a macOS Tauri / WKWebView application bundle or binary without assuming external CDP.
 */
export function inspectMacosTauriTarget(target: TargetDescriptor): TauriWebViewRuntimeProbe {
  if (process.platform !== "darwin") {
    return {
      platform: "macos",
      runtimeDetected: false,
      runtimeKind: "wkwebview",
      appIdentified: false,
      cdpAvailable: false,
      status: "UNAVAILABLE",
      details: [`macOS WKWebView probe requires darwin host (current: ${process.platform})`],
    };
  }

  const entry = target.entryPoint;
  let appIdentified = false;
  let appIdentifier = target.processIdentity ?? target.id;
  let runtimeDetected = false;
  const details: string[] = [];

  if (entry.endsWith(".app") && existsSync(entry)) {
    appIdentified = true;
    const plistPath = path.join(entry, "Contents", "Info.plist");
    if (existsSync(plistPath)) {
      const plistContent = readFileSync(plistPath, "utf8");
      const bundleId = extractPlistString(plistContent, "CFBundleIdentifier");
      const execName = extractPlistString(plistContent, "CFBundleExecutable");
      if (bundleId !== undefined) appIdentifier = bundleId;
      if (execName !== undefined) {
        const binPath = path.join(entry, "Contents", "MacOS", execName);
        if (existsSync(binPath)) {
          try {
            const libs = execFileSync("otool", ["-L", binPath], { encoding: "utf8" });
            if (libs.includes("WebKit.framework")) {
              runtimeDetected = true;
              details.push(`Detected WebKit.framework linkage in ${binPath}`);
            }
          } catch {
            details.push(`Found app executable ${binPath}`);
          }
        }
      }
    }
  } else if (existsSync(entry)) {
    appIdentified = true;
    try {
      const libs = execFileSync("otool", ["-L", entry], { encoding: "utf8" });
      if (libs.includes("WebKit.framework")) {
        runtimeDetected = true;
        details.push(`Detected WebKit.framework linkage in ${entry}`);
      }
    } catch {
      details.push(`Target binary exists at ${entry}`);
    }
  } else {
    details.push(`Target path not found on disk: ${entry}`);
  }

  details.push(
    "macOS WKWebView does not expose standard external CDP; native AXUIElement shell inspection is scheduled for Phase 5.",
  );

  return {
    platform: "macos",
    runtimeDetected,
    runtimeKind: "wkwebview",
    appIdentified,
    appIdentifier,
    cdpAvailable: false,
    experimentalWebInspectorNote:
      "Safari Web Inspector is an optional experimental mechanism only and is not enabled as production DOM inspection.",
    status: appIdentified && runtimeDetected ? "PARTIALLY_PROVEN" : "UNAVAILABLE",
    details,
  };
}

export const macosTauriBridge: TauriPlatformBridge = {
  async probe(target: TargetDescriptor): Promise<TauriWebViewRuntimeProbe> {
    return inspectMacosTauriTarget(target);
  },

  async openSession(target: TargetDescriptor, _baseInfo: AdapterInfo): Promise<AdapterSession> {
    const probe = inspectMacosTauriTarget(target);
    throw new RunBlockedError(
      "TAURI_MACOS_CDP_UNAVAILABLE",
      `macOS Tauri WKWebView does not support external CDP (${probe.status}). ${probe.details.join(" ")}`,
    );
  },

  getSafetyProtections() {
    return getTauriSafetyProtections("macos");
  },
};
