import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JavaAccessBridgeAdapter } from "../../src/adapters/java/jab.js";
import { probeJavaFxAvailability } from "../../src/adapters/java/process.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];
const spawnedJvms: ChildProcess[] = [];

function resolveJavaBin(): string {
  if (process.env.JAVA_HOME) {
    const p = path.join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java");
    if (existsSync(p)) return p;
  }
  const macTemurin = "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java";
  if (existsSync(macTemurin)) return macTemurin;
  return "java";
}

function launchSwingFixture(classDir: string): { readonly pid: number; readonly outputText: () => string } {
  const javaBin = resolveJavaBin();
  const child = spawn(javaBin, ["-cp", classDir, "SwingFixture"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  spawnedJvms.push(child);
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  if (child.pid === undefined) {
    throw new Error("Failed to launch SwingFixture JVM process");
  }
  return { pid: child.pid, outputText: () => output };
}

afterEach(() => {
  while (spawnedJvms.length > 0) {
    const proc = spawnedJvms.pop();
    if (proc !== undefined && !proc.killed) {
      proc.kill("SIGTERM");
    }
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d !== undefined) rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 6 Java Desktop Live & Environment Validation", () => {
  it("validates live macOS Swing fixture via AXUIElement or fails closed when Accessibility trust is absent", async () => {
    const winAdapter = new JavaAccessBridgeAdapter();
    if (process.platform !== "win32") {
      const winAvail = await winAdapter.checkAvailability(
        makeDefaultTarget({
          platform: "java-windows",
          adapter: "java-access-bridge",
          entryPoint: "SwingFixture",
        }),
      );
      expect(winAvail.available).toBe(false);
    }

    if (process.platform !== "darwin") {
      return;
    }

    const helperBin = path.resolve(process.cwd(), "native/macos-helper/.build/MacosAxHelper");
    const swingClassDir = path.resolve(process.cwd(), "fixtures/java/.build/swing");
    expect(existsSync(helperBin)).toBe(true);
    expect(existsSync(path.join(swingClassDir, "SwingFixture.class"))).toBe(true);

    // Confirm Temurin 21 leaves OpenJFX honestly reported as unavailable
    const fxProbe = probeJavaFxAvailability(
      makeDefaultTarget({
        platform: "java-macos",
        adapter: "java-access-bridge",
        entryPoint: "JavaFxFixture",
        java: { toolkit: "javafx" },
      }),
    );
    expect(fxProbe.available).toBe(false);

    const avail = await winAdapter.checkAvailability(
      makeDefaultTarget({
        platform: "java-macos",
        adapter: "java-access-bridge",
        entryPoint: "SwingFixture",
        java: { toolkit: "swing", helperCommand: helperBin },
      }),
    );

    if (!avail.available) {
      const blocked = await runCrawl({
        adapter: winAdapter,
        target: makeDefaultTarget({
          platform: "java-macos",
          adapter: "java-access-bridge",
          entryPoint: "SwingFixture",
          java: { toolkit: "swing", helperCommand: helperBin },
        }),
        profile: "java-untrusted",
        configHash: "ju",
        limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
        confirmationMode: "off",
      });
      expect(blocked.completionStatus).toBe("RUN_BLOCKED");
      return;
    }

    if (process.env.CI === "true" && process.env.DPCRAWL_RUN_MACOS_INTERACTIVE !== "1") {
      return;
    }

    const outDir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-java-int-"));
    tempDirs.push(outDir);

    const { pid, outputText } = launchSwingFixture(swingClassDir);
    await new Promise((r) => setTimeout(r, 900));

    const baseTarget = makeDefaultTarget({
      id: "java-swing-macos",
      platform: "java-macos",
      adapter: "java-access-bridge",
      entryPoint: String(pid),
      processIdentity: "net.java.openjdk.java",
      evidence: {
        outputDir: outDir,
        runId: "java-int",
        screenshots: false,
        screenshotMasks: [],
        trace: "off",
      },
      java: {
        toolkit: "swing",
        helperCommand: helperBin,
        bundleId: "net.java.openjdk.java",
      },
    });
    const target = {
      ...baseTarget,
      safety: {
        ...baseTarget.safety,
        verificationLevel: "HIGH" as const,
        testDataConfirmed: true,
        allowMutationsOnVerifiedEnv: true,
      },
    };

    const report = await runCrawl({
      adapter: winAdapter,
      target,
      profile: "java-swing-live",
      configHash: "jsl1",
      limits: {
        maxDepth: 2,
        maxInteractions: 25,
        maxRunMinutes: 2,
        maxElementRetries: 1,
        maxRediscoveryPerState: 2,
      },
      confirmationMode: "off",
    });

    expect(report.completionStatus).toBe("COMPLETED");
    expect(report.elementOutcomes.some((o) => o.name === "Inspect Status" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Delete Records" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Enable Audit" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Remarks Input" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Noop Button" && o.outcome === "DEAD")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Disabled Feature" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Open Summary Dialog" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Confirm Summary" && o.outcome === "PASS")).toBe(true);

    const log = outputText();
    expect(log).toContain("SWING_SAFE_CLICKED");
    expect(log).toContain("SWING_TOGGLED");
    expect(log).toContain("SWING_DIALOG_CONFIRMED");
    expect(log).not.toContain("SWING_DELETED");
    expect(log).not.toContain("SWING_DISABLED_CLICKED");

    expect(report.safetyCoverage.activeProtections).toContain("macos-tcc-accessibility");
    expect(report.safetyCoverage.unavailableProtections.some((u) => u.includes("http-interception"))).toBe(true);
  }, 25_000);
});
