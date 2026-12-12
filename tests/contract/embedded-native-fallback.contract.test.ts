import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ElectronCDPAdapter } from "../../src/adapters/electron/ElectronCDPAdapter.js";
import { resolveEmbeddedNativeTarget } from "../../src/adapters/embedded-native-fallback.js";
import { TauriWebViewAdapter } from "../../src/adapters/tauri/tauri-adapter.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const temporaryDirs: string[] = [];

function fixture(): { readonly binary: string; readonly helper: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-embedded-fallback-"));
  temporaryDirs.push(dir);
  const binary = path.join(dir, "EmbeddedFixture.exe");
  const helper = path.join(dir, "helper.mjs");
  writeFileSync(binary, "fixture");
  writeFileSync(helper, `import readline from 'node:readline';
const lines = readline.createInterface({ input: process.stdin });
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
lines.on('line', (line) => {
  const req = JSON.parse(line);
  if (req.method === 'initialize') send(req.id, {
    protocolVersion: '1.0.0', helperName: 'native-test', helperVersion: '0.1.0',
    capabilities: { discovery: true, invoke: true, setValue: true, toggle: true, select: true,
      expand: true, collapse: true, focus: true, screenshots: false,
      accessibilityEvents: true, stateRestore: false },
    environment: { osVersion: 'fixture', architecture: 'x64', interactiveDesktop: true,
      sessionStatus: 'OK', runtimeVersion: 'UIA', backend: 'uia3' }
  });
  if (req.method === 'attachTarget') send(req.id, {
    attached: true, processId: 5150, executablePath: req.params.processIdentity,
    bundleId: req.params.bundleId, windowTitle: 'Embedded fixture'
  });
  if (req.method === 'discover') send(req.id, {
    location: 'Embedded fixture', stateHash: 'native', nodes: []
  });
  if (req.method === 'shutdown') { send(req.id, { ok: true }); process.exit(0); }
});`, "utf8");
  return { binary, helper };
}

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("identity-gated embedded native fallback", () => {
  it("rejects missing and mismatched Windows identities before launching a helper", () => {
    const { binary } = fixture();
    const target = makeDefaultTarget({ platform: "windows", adapter: "tauri-webview", entryPoint: binary });
    expect(() => resolveEmbeddedNativeTarget(target)).toThrow("explicit process identity");
    expect(() => resolveEmbeddedNativeTarget({ ...target, processIdentity: "Other.exe" })).toThrow("must match");
    expect(resolveEmbeddedNativeTarget({ ...target, processIdentity: "EmbeddedFixture.exe" })).toMatchObject({
      adapter: "windows-uia", entryPoint: realpathSync(binary), processIdentity: realpathSync(binary),
    });
  });

  it("routes Windows Tauri to UIA with actual native capabilities and coverage", async () => {
    const { binary, helper } = fixture();
    const target = makeDefaultTarget({ platform: "windows", adapter: "tauri-webview", entryPoint: binary,
      processIdentity: "EmbeddedFixture.exe", windows: { uiaBackend: "uia3", helperCommand: process.execPath, helperArgs: [helper] },
    });
    const adapter = new TauriWebViewAdapter();
    expect((await adapter.checkAvailability(target)).available).toBe(true);
    const session = await adapter.openSession(target);
    try {
      expect(session.adapterInfo.kind).toBe("tauri-webview");
      expect(session.adapterInfo.capabilities.discovery).toBe(true);
      expect(session.adapterInfo.capabilities.networkObservation).toBe(false);
      expect(session.adapterInfo.capabilities.screenshots).toBe(false);
      expect((await session.discover()).location).toBe("Embedded fixture");
      const coverage = await session.getSafetyCoverage();
      expect(coverage.find((item) => item.name === "embedded-native-fallback")?.active).toBe(true);
      expect(coverage.find((item) => item.name === "http-interception")?.active).toBe(false);
      expect(coverage.find((item) => item.name === "tauri-rust-invoke-bridge-guard")?.active).toBe(false);
    } finally {
      await session.dispose();
    }
  });

  it("routes Electron without CDP to Windows UIA only for a matching executable", async () => {
    const { binary, helper } = fixture();
    const adapter = new ElectronCDPAdapter({ cdpEndpoint: "" });
    const target = makeDefaultTarget({ platform: "windows", adapter: "electron-cdp", entryPoint: binary,
      processIdentity: "EmbeddedFixture.exe", windows: { uiaBackend: "uia3", helperCommand: process.execPath, helperArgs: [helper] },
    });
    expect((await adapter.checkAvailability(target)).available).toBe(true);
    const session = await adapter.openSession(target);
    try {
      expect(session.adapterInfo.kind).toBe("electron-cdp");
      expect(session.adapterInfo.capabilities.networkObservation).toBe(false);
      const coverage = await session.getSafetyCoverage();
      expect(coverage.find((item) => item.name === "electron-ipc-guard")?.active).toBe(false);
      expect(coverage.find((item) => item.name === "embedded-native-fallback")?.active).toBe(true);
    } finally {
      await session.dispose();
    }
  });

  it("does not switch to UIA when a configured CDP endpoint is rejected", async () => {
    const { binary, helper } = fixture();
    const target = makeDefaultTarget({ platform: "windows", adapter: "tauri-webview", entryPoint: binary,
      processIdentity: "EmbeddedFixture.exe", cdpEndpoint: "http://10.0.0.5:9222",
      windows: { uiaBackend: "uia3", helperCommand: process.execPath, helperArgs: [helper] },
    });
    expect((await new TauriWebViewAdapter().checkAvailability(target)).available).toBe(false);
  });

  if (process.platform === "darwin" && existsSync(path.resolve("fixtures/tauri/.build/TauriMacosFixture.app"))) {
    it("requires Electron bundle identity and never downgrades a rejected remote CDP endpoint", async () => {
      const app = path.resolve("fixtures/tauri/.build/TauriMacosFixture.app");
      const adapter = new ElectronCDPAdapter({ cdpEndpoint: "" });
      const { helper } = fixture();
      const target = makeDefaultTarget({ platform: "macos", adapter: "electron-cdp", entryPoint: app,
        processIdentity: "com.dpcrawler.tauri.macosfixture",
        macos: { helperCommand: process.execPath, helperArgs: [helper] },
      });
      const native = resolveEmbeddedNativeTarget(target);
      expect(native.adapter).toBe("macos-ax");
      expect(native.processIdentity).toContain("/Contents/MacOS/TauriMacosFixture");
      expect(() => resolveEmbeddedNativeTarget({ ...target, processIdentity: "com.example.other" })).toThrow("must match");
      expect((await adapter.checkAvailability(target)).available).toBe(true);
      const session = await adapter.openSession(target);
      try {
        expect(session.adapterInfo.kind).toBe("electron-cdp");
        expect(session.adapterInfo.capabilities.discovery).toBe(true);
        expect(session.adapterInfo.capabilities.networkObservation).toBe(false);
        const coverage = await session.getSafetyCoverage();
        expect(coverage.find((item) => item.name === "electron-ipc-guard")?.active).toBe(false);
        expect(coverage.find((item) => item.name === "embedded-renderer-cdp")?.active).toBe(false);
      } finally {
        await session.dispose();
      }
      const remote = { ...target, cdpEndpoint: "http://10.0.0.5:9222" };
      expect((await adapter.checkAvailability(remote)).available).toBe(false);
      await expect(adapter.openSession(remote)).rejects.toMatchObject({ code: "ELECTRON_CDP_INVALID_ENDPOINT" });
    });
  }
});
