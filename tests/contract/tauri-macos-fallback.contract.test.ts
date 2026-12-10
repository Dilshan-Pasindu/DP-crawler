import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TauriWebViewAdapter } from "../../src/adapters/tauri/tauri-adapter.js";
import { RunBlockedError } from "../../src/model/index.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const appPath = path.resolve("fixtures/tauri/.build/TauriMacosFixture.app");
const fixtureBundleId = "com.dpcrawler.tauri.macosfixture";
const temporaryDirs: string[] = [];

function fakeHelper(bundleId: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-tauri-ax-"));
  temporaryDirs.push(dir);
  const script = path.join(dir, "helper.mjs");
  writeFileSync(script, `import readline from 'node:readline';
const lines = readline.createInterface({ input: process.stdin });
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
lines.on('line', (line) => {
  const req = JSON.parse(line);
  if (req.method === 'initialize') send(req.id, {
    protocolVersion: '1.0.0', helperName: 'tauri-test-ax', helperVersion: '0.1.0',
    capabilities: { discovery: true, invoke: true, setValue: true, toggle: true,
      select: true, expand: true, collapse: true, focus: true,
      screenshots: false, accessibilityEvents: true, stateRestore: false },
    environment: { osVersion: 'macOS fixture', architecture: 'arm64', interactiveDesktop: true,
      sessionStatus: 'OK', runtimeVersion: 'AXUIElement', backend: 'axuielement' }
  });
  if (req.method === 'attachTarget') send(req.id, {
    attached: true, processId: 5150,
    executablePath: req.params.processIdentity,
    bundleId: '${bundleId}', windowTitle: 'Tauri fixture'
  });
  if (req.method === 'discover') send(req.id, {
    location: 'Tauri fixture', stateHash: 'native-shell', nodes: [{
      key: 'shell-button', role: 'Button', name: 'Native shell action', context: 'Tauri fixture',
      visible: true, enabled: true, interactive: true, supportedActions: ['invoke'],
      identityConfidence: 'HIGH', driverRef: 'ax-shell-button', children: []
    }]
  });
  if (req.method === 'shutdown') { send(req.id, { ok: true }); process.exit(0); }
});`, "utf8");
  return script;
}

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform !== "darwin" || !existsSync(appPath))("macOS Tauri native fallback", () => {
  it("uses verified AX capabilities while reporting renderer and Rust bridge gaps", async () => {
    const adapter = new TauriWebViewAdapter();
    const target = makeDefaultTarget({
      platform: "macos", adapter: "tauri-webview", entryPoint: appPath,
      macos: { helperCommand: process.execPath, helperArgs: [fakeHelper(fixtureBundleId)] },
    });
    expect((await adapter.checkAvailability(target)).available).toBe(true);
    const session = await adapter.openSession(target);
    try {
      expect(session.adapterInfo.kind).toBe("tauri-webview");
      expect(session.adapterInfo.capabilities.discovery).toBe(true);
      expect(session.adapterInfo.capabilities.screenshots).toBe(false);
      expect(session.adapterInfo.capabilities.networkObservation).toBe(false);
      expect((await session.discover()).nodes[0]?.name).toBe("Native shell action");
      const coverage = await session.getSafetyCoverage();
      expect(coverage.find((item) => item.name === "macos-axuielement-shell")?.active).toBe(true);
      expect(coverage.find((item) => item.name === "wkwebview-external-cdp")?.active).toBe(false);
      expect(coverage.find((item) => item.name === "tauri-rust-invoke-bridge-guard")?.active).toBe(false);
    } finally {
      await session.dispose();
    }
  });

  it("rejects a bundle identity mismatch before attaching", async () => {
    const adapter = new TauriWebViewAdapter();
    const target = makeDefaultTarget({
      platform: "macos", adapter: "tauri-webview", entryPoint: appPath,
      macos: { bundleId: "com.example.other" },
    });
    expect((await adapter.checkAvailability(target)).available).toBe(false);
    await expect(adapter.openSession(target)).rejects.toMatchObject({
      code: "TAURI_MACOS_IDENTITY_MISMATCH",
    } satisfies Partial<RunBlockedError>);
  });

  it("rejects an unrelated process identity during preflight", async () => {
    const adapter = new TauriWebViewAdapter();
    const target = makeDefaultTarget({
      platform: "macos", adapter: "tauri-webview", entryPoint: appPath,
      processIdentity: "com.example.unrelated",
    });
    expect((await adapter.checkAvailability(target)).available).toBe(false);
    await expect(adapter.openSession(target)).rejects.toMatchObject({
      code: "TAURI_MACOS_IDENTITY_MISMATCH",
    } satisfies Partial<RunBlockedError>);
  });

  it("rejects an attached process outside the inspected application", async () => {
    const adapter = new TauriWebViewAdapter();
    const target = makeDefaultTarget({
      platform: "macos", adapter: "tauri-webview", entryPoint: appPath,
      macos: { helperCommand: process.execPath, helperArgs: [fakeHelper("com.example.other")] },
    });
    await expect(adapter.openSession(target)).rejects.toMatchObject({
      code: "PROCESS_BOUNDARY_MISMATCH",
    } satisfies Partial<RunBlockedError>);
  });
});
