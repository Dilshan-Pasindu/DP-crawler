import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MacosAxAdapter } from "../../src/adapters/macos/ax.js";
import { verifyMacosProcessBoundary } from "../../src/adapters/macos/process.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function writeFakeHelper(body: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-mac-safety-"));
  tempDirs.push(dir);
  const file = path.join(dir, "helper.mjs");
  writeFileSync(file, body, "utf8");
  return file;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("macOS AX adapter safety & scoping", () => {
  it("enforces macOS process executable and bundle identifier boundary", () => {
    expect(
      verifyMacosProcessBoundary(
        "MacosNativeFixture.app",
        "/tmp/MacosNativeFixture.app/Contents/MacOS/MacosNativeFixture",
        "com.dpcrawler.fixture.macos",
      ).valid,
    ).toBe(true);

    expect(
      verifyMacosProcessBoundary(
        "com.dpcrawler.fixture.macos",
        "/tmp/MacosNativeFixture.app/Contents/MacOS/MacosNativeFixture",
        "com.dpcrawler.fixture.macos",
      ).valid,
    ).toBe(true);

    expect(
      verifyMacosProcessBoundary(
        "com.dpcrawler.fixture.macos",
        "/System/Applications/System Settings.app/Contents/MacOS/System Settings",
        "com.apple.systempreferences",
      ).valid,
    ).toBe(false);
  });

  it("fails closed with RUN_BLOCKED when Accessibility permission is not granted (AXIsProcessTrusted == false)", async () => {
    const script = writeFakeHelper(`
      import readline from 'node:readline';
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const req = JSON.parse(line);
        if (req.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {
            protocolVersion: '1.0.0', helperName: 'mac-ax', helperVersion: '0.1',
            capabilities: { discovery: true, invoke: true, setValue: true, toggle: true, select: true, expand: true, collapse: true, focus: true, screenshots: false },
            environment: {
              osVersion: 'macOS 26.7', architecture: 'arm64', interactiveDesktop: false,
              sessionStatus: 'BLOCKED_ENVIRONMENT',
              sessionReason: 'macOS Accessibility permission not granted (AXIsProcessTrusted() == false)',
              runtimeVersion: 'AppKit/AXUIElement', backend: 'axuielement'
            }
          }}) + '\\n');
          return;
        }
        if (req.method === 'shutdown') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }) + '\\n'); process.exit(0); }
      });
    `);

    const adapter = new MacosAxAdapter();
    const target = makeDefaultTarget({
      platform: "macos",
      adapter: "macos-ax",
      entryPoint: "/tmp/MacosNativeFixture.app",
      macos: { helperCommand: process.execPath, helperArgs: [script] },
    });

    const report = await runCrawl({
      adapter,
      target,
      profile: "untrusted-mac",
      configHash: "um",
      limits: { maxDepth: 2, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 1, maxRediscoveryPerState: 2 },
      confirmationMode: "off",
    });

    expect(report.completionStatus).toBe("RUN_BLOCKED");
    expect(report.completionReason).toContain("Accessibility permission not granted");
  });

  it("refuses interaction on unrelated foreground process and reports helper crashes as CRITICAL", async () => {
    const script = writeFakeHelper(`
      import readline from 'node:readline';
      const rl = readline.createInterface({ input: process.stdin });
      const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
      rl.on('line', (line) => {
        const req = JSON.parse(line);
        if (req.method === 'initialize') {
          send({ jsonrpc: '2.0', id: req.id, result: {
            protocolVersion: '1.0.0', helperName: 'mac-ax', helperVersion: '0.1',
            capabilities: { discovery: true, invoke: true, setValue: true, toggle: true, select: true, expand: true, collapse: true, focus: true, screenshots: false },
            environment: { osVersion: 'macOS 26.7', architecture: 'arm64', interactiveDesktop: true, sessionStatus: 'OK', runtimeVersion: 'AppKit/AXUIElement', backend: 'axuielement' }
          }});
          return;
        }
        if (req.method === 'attachTarget') {
          send({ jsonrpc: '2.0', id: req.id, result: { attached: true, processId: 99, executablePath: '/tmp/Target.app/Contents/MacOS/Target', bundleId: 'com.test.target', windowTitle: 'Target' }});
          return;
        }
        if (req.method === 'discover') {
          send({ jsonrpc: '2.0', id: req.id, result: {
            location: 'Target', stateHash: 'h1',
            nodes: [
              { key: '1', role: 'Button', name: 'Btn1', context: 'Target', automationId: 'btn1', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'HIGH', driverRef: 'r1', children: [] },
              { key: '2', role: 'Button', name: 'Btn2', context: 'Target', automationId: 'btn2', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'HIGH', driverRef: 'r2', children: [] }
            ]
          }});
          return;
        }
        if (req.method === 'executeAction') {
          if (req.params.automationId === 'btn1') {
            send({ jsonrpc: '2.0', id: req.id, result: { attempted: false, succeeded: false, obscured: true, unstable: false, foregroundProcessMismatch: true, signals: [] }});
          } else {
            process.exit(42);
          }
          return;
        }
        if (req.method === 'resolveNode') {
          send({ jsonrpc: '2.0', id: req.id, result: { key: '1', role: 'Button', name: 'Btn1', context: 'Target', automationId: 'btn1', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'HIGH', driverRef: 'r1', children: [] }});
          return;
        }
        if (req.method === 'shutdown') { send({ jsonrpc: '2.0', id: req.id, result: {} }); process.exit(0); }
      });
    `);

    const adapter = new MacosAxAdapter();
    const target = makeDefaultTarget({
      platform: "macos",
      adapter: "macos-ax",
      entryPoint: "/tmp/Target.app",
      processIdentity: "com.test.target",
      macos: { bundleId: "com.test.target", helperCommand: process.execPath, helperArgs: [script] },
    });

    const report = await runCrawl({
      adapter,
      target,
      profile: "fg-crash",
      configHash: "fc",
      limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });

    expect(report.elementOutcomes.some((o) => o.name === "Btn1" && o.outcome === "OBSCURED")).toBe(true);
    expect(report.findings.some((f) => f.category === "process-crash" && f.severity === "CRITICAL")).toBe(true);
  });
});
