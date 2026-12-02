import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ElectronCDPAdapter } from "../../src/adapters/electron/index.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];
const spawnedProcs: ChildProcess[] = [];

async function launchExternalElectronFixture(extraEnv: Record<string, string> = {}): Promise<{
  readonly wsEndpoint: string;
  readonly sawIpcCall: () => boolean;
}> {
  const fixtureDir = path.resolve(process.cwd(), "fixtures/electron");
  const electronBin = path.join(fixtureDir, "node_modules", ".bin", "electron");
  const mainCjs = path.join(fixtureDir, "main.cjs");

  if (!existsSync(electronBin)) {
    throw new Error(`Electron fixture binary missing at ${electronBin}`);
  }

  const cleanEnv: NodeJS.ProcessEnv = { ...process.env, ...extraEnv, DP_ELECTRON_HEADLESS: "1" };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;

  const launchArgs = [
    mainCjs,
    "--remote-debugging-port=0",
    "--disable-gpu",
    "--disable-software-rasterizer",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (process.platform === "linux") {
    launchArgs.push("--no-sandbox");
  }

  const child = spawn(electronBin, launchArgs, {
    env: cleanEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  spawnedProcs.push(child);

  let ipcCalled = false;
  child.stdout.on("data", (chunk: Buffer) => {
    if (chunk.toString("utf8").includes("FIXTURE_IPC_MUTATED")) {
      ipcCalled = true;
    }
  });

  const wsEndpoint = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for Electron DevTools wsEndpoint")), 12_000);
    let buf = "";
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m !== null && m[1] !== undefined) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    child.stderr.on("data", onData);
    child.stdout.on("data", onData);
    child.once("exit", (code, sig) => {
      clearTimeout(timer);
      reject(new Error(`Electron exited prematurely (code=${String(code)}, signal=${String(sig)}): ${buf}`));
    });
  });

  return { wsEndpoint, sawIpcCall: () => ipcCalled };
}

afterEach(async () => {
  while (spawnedProcs.length > 0) {
    const p = spawnedProcs.pop();
    if (p !== undefined && !p.killed) {
      p.kill("SIGTERM");
      // Wait for process to actually exit
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          if (!p.killed) p.kill("SIGKILL");
          resolve();
        }, 2000);
        p.on("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    }
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d !== undefined) rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 4 Electron 35 Integration & Safety", () => {
  it("attaches to external Electron 35, inspects renderer & HTML <dialog>, blocks destructive controls, and reports native/IPC limitations", async () => {
    const { wsEndpoint, sawIpcCall } = await launchExternalElectronFixture();
    const outDir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-electron-"));
    tempDirs.push(outDir);

    const adapter = new ElectronCDPAdapter({ cdpEndpoint: wsEndpoint });
    const target = makeDefaultTarget({
      id: "electron-35-fixture",
      platform: process.platform === "win32" ? "windows" : "macos",
      adapter: "electron-cdp",
      entryPoint: "electron://fixture",
      cdpEndpoint: wsEndpoint,
      allowedOrigins: [],
      evidence: {
        outputDir: outDir,
        runId: "electron-int",
        screenshots: true,
        screenshotMasks: [],
        trace: "off",
      },
    });

    const avail = await adapter.checkAvailability(target);
    expect(avail.available).toBe(true);

    const report = await runCrawl({
      adapter,
      target,
      profile: "electron-local",
      configHash: "el35",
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

    // Renderer HTML <dialog> interaction supported via CDP
    expect(report.elementOutcomes.some((o) => o.name === "Open Renderer Dialog" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Confirm Info" && o.outcome === "PASS")).toBe(true);

    // Additional popup window discovered
    expect(report.elementOutcomes.some((o) => o.name === "Open Child Window" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Popup Action" && o.outcome === "PASS")).toBe(true);

    // IPC bypassed HTTP guard and is explicitly reported as UNAVAILABLE in SafetyCoverageReport
    expect(sawIpcCall()).toBe(true);
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("electron-ipc-guard")),
    ).toBe(true);
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("native-application-menus")),
    ).toBe(true);
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("native-os-dialogs")),
    ).toBe(true);
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("native-file-pickers")),
    ).toBe(true);
  }, 20_000);

  it("handles CDP disconnection cleanly when renderer window closes mid-interaction", async () => {
    const { wsEndpoint } = await launchExternalElectronFixture({ DP_ELECTRON_ROUTE: "disconnect" });
    const adapter = new ElectronCDPAdapter({ cdpEndpoint: wsEndpoint });

    const report = await runCrawl({
      adapter,
      target: makeDefaultTarget({
        id: "electron-disconnect",
        platform: process.platform === "win32" ? "windows" : "macos",
        adapter: "electron-cdp",
        entryPoint: "electron://disconnect",
        cdpEndpoint: wsEndpoint,
        allowedOrigins: [],
      }),
      profile: "electron-dc",
      configHash: "eldc",
      limits: {
        maxDepth: 1,
        maxInteractions: 10,
        maxRunMinutes: 1,
        maxElementRetries: 0,
        maxRediscoveryPerState: 1,
      },
      confirmationMode: "off",
    });

    expect(report.elementOutcomes).toHaveLength(1);
    expect(report.elementOutcomes[0]?.outcome).toBe("FAIL");
  }, 15_000);
});
