import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type TargetDescriptor,
} from "../../model/index.js";
import { MacosAxAdapter } from "../macos/ax.js";
import { verifyMacosProcessBoundary } from "../macos/process.js";
import { getTauriSafetyProtections } from "./capabilities.js";
import type { TauriPlatformBridge, TauriWebViewRuntimeProbe } from "./contracts.js";

function extractPlistString(plistPath: string, key: string): string | undefined {
  try {
    const value = execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plistPath], { encoding: "utf8" }).trim();
    if (value.length > 0) return value;
  } catch {
    // XML fallback also supports test bundles on hosts without plutil.
  }
  const plistXml = readFileSync(plistPath, "utf8");
  const match = plistXml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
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
  let appIdentifier = target.processIdentity;
  let executablePath: string | undefined;
  let runtimeDetected = false;
  const details: string[] = [];

  if (entry.endsWith(".app") && existsSync(entry)) {
    appIdentified = true;
    const plistPath = path.join(entry, "Contents", "Info.plist");
    if (existsSync(plistPath)) {
      const bundleId = extractPlistString(plistPath, "CFBundleIdentifier");
      const execName = extractPlistString(plistPath, "CFBundleExecutable");
      if (bundleId !== undefined) appIdentifier = bundleId;
      if (execName !== undefined) {
        const binPath = path.join(entry, "Contents", "MacOS", execName);
        if (existsSync(binPath)) {
          executablePath = realpathSync(binPath);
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
    executablePath = realpathSync(entry);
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
    "macOS WKWebView does not expose standard external CDP; a verified native AXUIElement session can inspect accessible controls only.",
  );

  return {
    platform: "macos",
    runtimeDetected,
    runtimeKind: "wkwebview",
    appIdentified,
    appIdentifier,
    ...(executablePath ? { executablePath } : {}),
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

  async openSession(target: TargetDescriptor, baseInfo: AdapterInfo): Promise<AdapterSession> {
    const probe = inspectMacosTauriTarget(target);
    if (!probe.appIdentified || !probe.runtimeDetected || !probe.appIdentifier) {
      throw new RunBlockedError(
        "TAURI_MACOS_TARGET_UNVERIFIED",
        `Native fallback requires an existing WebKit-linked application and a verified bundle or process identity (${probe.status}). ${probe.details.join(" ")}`,
      );
    }
    const boundary = probe.executablePath
      ? verifyMacosProcessBoundary(target.processIdentity, probe.executablePath, probe.appIdentifier)
      : { valid: false, reason: "Application executable could not be identified" };
    if (!boundary.valid) {
      throw new RunBlockedError("TAURI_MACOS_IDENTITY_MISMATCH", boundary.reason ?? "Application identity mismatch.");
    }
    if (target.macos?.bundleId && target.macos.bundleId !== probe.appIdentifier) {
      throw new RunBlockedError(
        "TAURI_MACOS_IDENTITY_MISMATCH",
        `Configured bundle identifier does not match the inspected application: ${target.macos.bundleId} vs ${probe.appIdentifier}.`,
      );
    }

    const nativeTarget: TargetDescriptor = {
      ...target,
      adapter: "macos-ax",
      processIdentity: probe.executablePath,
      macos: {
        ...(target.macos?.helperCommand ? { helperCommand: target.macos.helperCommand } : {}),
        ...(target.macos?.helperArgs ? { helperArgs: target.macos.helperArgs } : {}),
        ...(target.macos?.operationTimeoutMs ? { operationTimeoutMs: target.macos.operationTimeoutMs } : {}),
        bundleId: probe.appIdentifier,
        includeMenuBar: target.macos?.includeMenuBar ?? false,
      },
    };
    const nativeSession = await new MacosAxAdapter().openSession(nativeTarget);
    return {
      ...nativeSession,
      adapterInfo: {
        ...baseInfo,
        runtimeVersion: `WKWebView native AX fallback / ${nativeSession.adapterInfo.runtimeVersion ?? "AXUIElement"}`,
        capabilities: nativeSession.adapterInfo.capabilities,
      },
      async getSafetyCoverage() {
        return [
          ...(await nativeSession.getSafetyCoverage()),
          ...getTauriSafetyProtections("macos", true),
        ];
      },
    };
  },

  getSafetyProtections() {
    return getTauriSafetyProtections("macos");
  },
};
