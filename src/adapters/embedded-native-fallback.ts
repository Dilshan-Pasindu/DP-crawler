import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type TargetDescriptor,
} from "../model/index.js";
import { MacosAxAdapter } from "./macos/ax.js";
import { WindowsUiaAdapter } from "./windows/uia.js";
import { verifyWindowsProcessBoundary } from "./windows/process.js";

type EmbeddedKind = "electron-cdp" | "tauri-webview";

function bundleValue(plistPath: string, key: string): string | undefined {
  try {
    return execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plistPath], { encoding: "utf8" }).trim() || undefined;
  } catch {
    const text = readFileSync(plistPath, "utf8");
    return text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1]?.trim();
  }
}

/** A fallback must be explicitly scoped to one local app and one native process. */
export function resolveEmbeddedNativeTarget(target: TargetDescriptor): TargetDescriptor {
  if (!target.processIdentity?.trim()) {
    throw new RunBlockedError("NATIVE_FALLBACK_IDENTITY_REQUIRED", "Native fallback requires an explicit process identity.");
  }
  if (target.platform === "macos") {
    if (!target.entryPoint.endsWith(".app") || !existsSync(target.entryPoint)) {
      throw new RunBlockedError("NATIVE_FALLBACK_APP_REQUIRED", "macOS native fallback requires a local .app bundle.");
    }
    const appPath = realpathSync(target.entryPoint);
    const plist = path.join(appPath, "Contents", "Info.plist");
    if (!existsSync(plist)) throw new RunBlockedError("NATIVE_FALLBACK_APP_UNVERIFIED", "Application Info.plist is missing.");
    const bundleId = bundleValue(plist, "CFBundleIdentifier");
    const executable = bundleValue(plist, "CFBundleExecutable");
    const binary = executable ? path.join(appPath, "Contents", "MacOS", executable) : undefined;
    if (!bundleId || !binary || !existsSync(binary) || target.processIdentity !== bundleId ||
        (target.macos?.bundleId && target.macos.bundleId !== bundleId)) {
      throw new RunBlockedError("NATIVE_FALLBACK_IDENTITY_MISMATCH", "Configured process identity must match the inspected app bundle identifier and executable.");
    }
    return {
      ...target,
      adapter: "macos-ax",
      entryPoint: appPath,
      processIdentity: realpathSync(binary),
      macos: {
        ...(target.macos?.helperCommand ? { helperCommand: target.macos.helperCommand } : {}),
        ...(target.macos?.helperArgs ? { helperArgs: target.macos.helperArgs } : {}),
        ...(target.macos?.operationTimeoutMs ? { operationTimeoutMs: target.macos.operationTimeoutMs } : {}),
        bundleId,
        includeMenuBar: target.macos?.includeMenuBar ?? false,
      },
    };
  }
  if (target.platform === "windows") {
    if (!target.entryPoint.toLowerCase().endsWith(".exe") || !existsSync(target.entryPoint)) {
      throw new RunBlockedError("NATIVE_FALLBACK_APP_REQUIRED", "Windows native fallback requires a local .exe file.");
    }
    const binary = realpathSync(target.entryPoint);
    if (!verifyWindowsProcessBoundary(target.processIdentity, binary).valid) {
      throw new RunBlockedError("NATIVE_FALLBACK_IDENTITY_MISMATCH", "Configured process identity must match the local executable path or filename.");
    }
    return {
      ...target,
      adapter: "windows-uia",
      entryPoint: binary,
      processIdentity: binary,
      windows: {
        uiaBackend: target.windows?.uiaBackend ?? "uia3",
        ...(target.windows?.helperCommand ? { helperCommand: target.windows.helperCommand } : {}),
        ...(target.windows?.helperArgs ? { helperArgs: target.windows.helperArgs } : {}),
        ...(target.windows?.operationTimeoutMs ? { operationTimeoutMs: target.windows.operationTimeoutMs } : {}),
      },
    };
  }
  throw new RunBlockedError("NATIVE_FALLBACK_UNSUPPORTED_HOST", "Native embedded-app fallback requires macOS or Windows.");
}

export async function checkEmbeddedNativeFallback(target: TargetDescriptor): Promise<{
  readonly available: boolean;
  readonly details: readonly string[];
}> {
  try {
    const nativeTarget = resolveEmbeddedNativeTarget(target);
    const adapter = nativeTarget.platform === "macos" ? new MacosAxAdapter() : new WindowsUiaAdapter();
    const availability = await adapter.checkAvailability(nativeTarget);
    return {
      available: availability.available,
      details: ["Native accessibility fallback: renderer DOM and network guards are unavailable.", ...availability.details],
    };
  } catch (error) {
    return { available: false, details: [error instanceof Error ? error.message : String(error)] };
  }
}

export async function openEmbeddedNativeFallback(target: TargetDescriptor, baseInfo: AdapterInfo, kind: EmbeddedKind): Promise<AdapterSession> {
  const nativeTarget = resolveEmbeddedNativeTarget(target);
  const adapter = nativeTarget.platform === "macos" ? new MacosAxAdapter() : new WindowsUiaAdapter();
  const session = await adapter.openSession(nativeTarget);
  return {
    ...session,
    adapterInfo: {
      ...baseInfo,
      platform: target.platform,
      runtimeVersion: `Native ${nativeTarget.platform === "macos" ? "AXUIElement" : "UIA"} fallback / ${session.adapterInfo.runtimeVersion ?? "unknown"}`,
      capabilities: session.adapterInfo.capabilities,
    },
    async getSafetyCoverage() {
      return [
        ...(await session.getSafetyCoverage()),
        { name: "embedded-native-fallback", active: true, required: true },
        { name: "embedded-renderer-cdp", active: false, required: false,
          reason: "UNAVAILABLE: native fallback inspects accessibility controls, not the renderer DOM" },
        { name: kind === "electron-cdp" ? "electron-ipc-guard" : "tauri-rust-invoke-bridge-guard",
          active: false, required: false, reason: "UNAVAILABLE: native accessibility cannot intercept embedded application IPC" },
      ];
    },
  };
}
