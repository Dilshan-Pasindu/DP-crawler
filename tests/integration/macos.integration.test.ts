import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MacosAxAdapter } from "../../src/adapters/macos/ax.js";
import { TauriWebViewAdapter } from "../../src/adapters/tauri/tauri-adapter.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];
const spawnedApps: ChildProcess[] = [];

function spawnAppBinary(binaryPath: string): { readonly pid: number; readonly stdoutText: () => string } {
  const child = spawn(binaryPath, [], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  spawnedApps.push(child);
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  if (child.pid === undefined) {
    throw new Error(`Failed to spawn macOS fixture binary at ${binaryPath}`);
  }
  return { pid: child.pid, stdoutText: () => output };
}

afterEach(() => {
  while (spawnedApps.length > 0) {
    const proc = spawnedApps.pop();
    if (proc !== undefined && !proc.killed) {
      proc.kill("SIGTERM");
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 5 macOS AXUIElement Live Validation", () => {
  it("validates live AppKit controls or fails closed when Accessibility permission is absent", async () => {
    if (process.platform !== "darwin") {
      const adapter = new MacosAxAdapter();
      const target = makeDefaultTarget({
        platform: "macos",
        adapter: "macos-ax",
        entryPoint: "/tmp/MacosNativeFixture.app",
      });
      const avail = await adapter.checkAvailability(target);
      expect(avail.available).toBe(false);
      return;
    }

    const helperBin = path.resolve(process.cwd(), "native/macos-helper/.build/MacosAxHelper");
    const fixtureBin = path.resolve(
      process.cwd(),
      "fixtures/macos/.build/MacosNativeFixture.app/Contents/MacOS/MacosNativeFixture",
    );
    expect(existsSync(helperBin)).toBe(true);
    expect(existsSync(fixtureBin)).toBe(true);

    const outDir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-macos-int-"));
    tempDirs.push(outDir);

    const adapter = new MacosAxAdapter();
    const avail = await adapter.checkAvailability(
      makeDefaultTarget({
        platform: "macos",
        adapter: "macos-ax",
        entryPoint: fixtureBin,
        macos: { helperCommand: helperBin },
      }),
    );

    if (!avail.available) {
      expect(avail.details.some((d) => d.includes("BLOCKED_ENVIRONMENT"))).toBe(true);
      const blockedReport = await runCrawl({
        adapter,
        target: makeDefaultTarget({
          id: "mac-native-fixture",
          platform: "macos",
          adapter: "macos-ax",
          entryPoint: fixtureBin,
          macos: { helperCommand: helperBin },
        }),
        profile: "mac-untrusted",
        configHash: "macu",
        limits: { maxDepth: 2, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
        confirmationMode: "off",
      });
      expect(blockedReport.completionStatus).toBe("RUN_BLOCKED");
      expect(blockedReport.completionReason).toContain("Accessibility permission");
      return;
    }

    if (process.env.CI === "true" && process.env.DPCRAWL_RUN_MACOS_INTERACTIVE !== "1") {
      return;
    }

    const { pid, stdoutText } = spawnAppBinary(fixtureBin);
    await new Promise((r) => setTimeout(r, 450));

    const baseTarget = makeDefaultTarget({
      id: "mac-native-fixture",
      platform: "macos",
      adapter: "macos-ax",
      entryPoint: String(pid),
      processIdentity: "com.dpcrawler.fixture.macos",
      evidence: {
        outputDir: outDir,
        runId: "macos-int",
        screenshots: false,
        screenshotMasks: [],
        trace: "off",
      },
      macos: {
        helperCommand: helperBin,
        bundleId: "com.dpcrawler.fixture.macos",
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
      adapter,
      target,
      profile: "mac-native",
      configHash: "macn1",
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
    expect(report.elementOutcomes.some((o) => o.name === "Delete Workspace" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Enable Logging" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Notes Input" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Noop Probe" && o.outcome === "DEAD")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Locked Feature" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Open Modal Sheet" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Close Modal Sheet" && o.outcome === "PASS")).toBe(true);

    const log = stdoutText();
    expect(log).toContain("NATIVE_SAFE_CLICKED");
    expect(log).toContain("NATIVE_TOGGLED");
    expect(log).toContain("NATIVE_SHEET_CONFIRMED");
    expect(log).not.toContain("NATIVE_DELETED");
    expect(log).not.toContain("NATIVE_DISABLED_CLICKED");

    expect(report.safetyCoverage.activeProtections).toContain("macos-tcc-accessibility");
    expect(report.safetyCoverage.activeProtections).toContain("macos-file-picker-guard");
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("http-interception")),
    ).toBe(true);
  }, 25_000);

  it("inspects Tauri macOS WKWebView fixture through AX without claiming renderer coverage", async () => {
    if (process.platform !== "darwin") return;

    const helperBin = path.resolve(process.cwd(), "native/macos-helper/.build/MacosAxHelper");
    const tauriBin = path.resolve(
      process.cwd(),
      "fixtures/tauri/.build/TauriMacosFixture.app/Contents/MacOS/TauriMacosFixture",
    );
    if (!existsSync(helperBin) || !existsSync(tauriBin)) return;

    const adapter = new TauriWebViewAdapter();
    const avail = await adapter.checkAvailability(
      makeDefaultTarget({
        platform: "macos",
        adapter: "tauri-webview",
        entryPoint: path.resolve(process.cwd(), "fixtures/tauri/.build/TauriMacosFixture.app"),
        macos: { helperCommand: helperBin },
      }),
    );
    if (!avail.available) return;

    spawnAppBinary(tauriBin);
    await new Promise((r) => setTimeout(r, 500));

    const target = makeDefaultTarget({
      id: "tauri-macos-ax-shell",
      platform: "macos",
      adapter: "tauri-webview",
      entryPoint: path.resolve(process.cwd(), "fixtures/tauri/.build/TauriMacosFixture.app"),
      processIdentity: "com.dpcrawler.tauri.macosfixture",
      macos: {
        helperCommand: helperBin,
        bundleId: "com.dpcrawler.tauri.macosfixture",
        includeMenuBar: true,
      },
    });

    const session = await adapter.openSession(target);
    try {
      const snap = await session.discover();
      expect(session.adapterInfo.capabilities.discovery).toBe(true);
      expect(session.adapterInfo.capabilities.screenshots).toBe(false);
      expect(snap.location).toContain("DP Crawler Tauri macOS WKWebView Fixture");
      // macOS may expose WKWebView content in AX. Any such control must retain AX provenance.
      for (const node of snap.nodes.filter((n) => n.name === "Inspect Shell")) {
        expect(node.discoverySources).toEqual(["accessibility"]);
      }
      expect(session.adapterInfo.capabilities.networkObservation).toBe(false);
      const coverage = await session.getSafetyCoverage();
      expect(coverage.find((p) => p.name === "macos-axuielement-shell")?.active).toBe(true);
      expect(coverage.find((p) => p.name === "wkwebview-external-cdp")?.active).toBe(false);
    } finally {
      await session.dispose();
    }
  }, 15_000);
});
