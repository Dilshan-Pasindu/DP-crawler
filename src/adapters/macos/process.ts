import { existsSync } from "node:fs";
import path from "node:path";
import type { TargetDescriptor } from "../../model/index.js";

export interface MacosHelperLaunchSpec {
  readonly command: string;
  readonly args: readonly string[];
}

/**
 * Resolves the launch command for the isolated Swift macOS AXUIElement helper.
 */
export function resolveMacosHelperLaunch(target: TargetDescriptor): MacosHelperLaunchSpec {
  if (target.macos?.helperCommand !== undefined) {
    return {
      command: target.macos.helperCommand,
      args: target.macos.helperArgs ?? [],
    };
  }

  const builtHelper = path.resolve(process.cwd(), "native/macos-helper/.build/MacosAxHelper");
  if (existsSync(builtHelper)) {
    return {
      command: builtHelper,
      args: [],
    };
  }

  return {
    command: "/bin/bash",
    args: [path.resolve(process.cwd(), "native/macos-helper/build.sh")],
  };
}

/**
 * Verifies that an attached macOS application matches the configured target boundary
 * by executable path, executable basename, .app bundle path/name, or bundle identifier.
 */
export function verifyMacosProcessBoundary(
  expectedIdentity: string | undefined,
  actualExecutablePath: string,
  actualBundleId?: string,
): { readonly valid: boolean; readonly reason?: string } {
  if (expectedIdentity === undefined || expectedIdentity.trim().length === 0) {
    return { valid: true };
  }

  const normalizedExpected = expectedIdentity.replace(/\\/g, "/").toLowerCase();
  const normalizedActual = actualExecutablePath.replace(/\\/g, "/").toLowerCase();
  const actualBase = path.posix.basename(normalizedActual);
  const normalizedBundleId = actualBundleId?.toLowerCase();

  const matchesAppBundle = normalizedActual.includes(`${normalizedExpected}/contents/macos/`)
    || (normalizedExpected.endsWith(".app") && normalizedActual.includes(normalizedExpected));

  if (
    normalizedActual === normalizedExpected ||
    actualBase === normalizedExpected ||
    matchesAppBundle ||
    (normalizedBundleId !== undefined && normalizedBundleId === normalizedExpected)
  ) {
    return { valid: true };
  }

  return {
    valid: false,
    reason: `Process identity mismatch: expected "${expectedIdentity}", got "${actualExecutablePath}"${actualBundleId ? ` (${actualBundleId})` : ""}`,
  };
}
