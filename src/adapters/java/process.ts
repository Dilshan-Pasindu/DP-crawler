import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { TargetDescriptor } from "../../model/index.js";

export interface JavaHelperLaunchSpec {
  readonly command: string;
  readonly args: readonly string[];
}

export function resolveJavaJabHelperLaunch(target: TargetDescriptor): JavaHelperLaunchSpec {
  if (target.java?.helperCommand !== undefined) {
    return {
      command: target.java.helperCommand,
      args: target.java.helperArgs ?? [],
    };
  }

  const publishedExe = path.resolve(
    process.cwd(),
    "native/java-jab-helper/bin/Release/net8.0-windows/win-x64/JavaJabHelper.exe",
  );
  if (existsSync(publishedExe)) {
    return { command: publishedExe, args: [] };
  }

  return {
    command: "dotnet",
    args: [
      "run",
      "--project",
      path.resolve(process.cwd(), "native/java-jab-helper/JavaJabHelper.csproj"),
      "-c",
      "Release",
    ],
  };
}

/**
 * Verifies JVM executable / bundle / main-class boundary matching.
 */
export function verifyJavaProcessBoundary(
  expectedIdentity: string | undefined,
  actualExecutablePath: string,
  actualBundleId?: string,
): { readonly valid: boolean; readonly reason?: string } {
  if (expectedIdentity === undefined || expectedIdentity.trim().length === 0) {
    return { valid: true };
  }

  const normExpected = expectedIdentity.replace(/\\/g, "/").toLowerCase();
  const normActual = actualExecutablePath.replace(/\\/g, "/").toLowerCase();
  const actualBase = path.posix.basename(normActual);
  const normBundle = actualBundleId?.toLowerCase();

  if (
    normActual === normExpected ||
    actualBase === normExpected ||
    (normBundle !== undefined && normBundle === normExpected)
  ) {
    return { valid: true };
  }

  return {
    valid: false,
    reason: `Java process identity mismatch: expected "${expectedIdentity}", got "${actualExecutablePath}"${actualBundleId ? ` (${actualBundleId})` : ""}`,
  };
}

/**
 * Probes whether OpenJFX (`javafx.controls`) is available via configured modulePath or JDK modules.
 * Never claims JavaFX support on a plain Temurin JDK lacking OpenJFX.
 */
export function probeJavaFxAvailability(target: TargetDescriptor): {
  readonly available: boolean;
  readonly reason: string;
} {
  const modulePath = target.java?.modulePath;
  if (modulePath !== undefined && modulePath.trim().length > 0) {
    if (existsSync(modulePath)) {
      return { available: true, reason: `Configured JavaFX module path exists: ${modulePath}` };
    }
    return { available: false, reason: `Configured JavaFX module path not found: ${modulePath}` };
  }

  const javaBin =
    target.java?.javaHome !== undefined
      ? path.join(target.java.javaHome, "bin", process.platform === "win32" ? "java.exe" : "java")
      : existsSync("/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java")
        ? "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java"
        : "java";

  try {
    const out = execFileSync(javaBin, ["--list-modules"], {
      encoding: "utf8",
      timeout: 3000,
    });
    if (out.includes("javafx.controls")) {
      return { available: true, reason: "javafx.controls module present in JDK" };
    }
    return {
      available: false,
      reason: "UNPROVEN: OpenJFX modules (javafx.controls) are not installed on the active JDK",
    };
  } catch (err) {
    return {
      available: false,
      reason: `Unable to probe JDK modules (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}
