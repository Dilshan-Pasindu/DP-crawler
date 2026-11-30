import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MacosAxAdapter } from "../../src/adapters/macos/ax.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { renderHtmlReport } from "../../src/brain/report/html.js";
import { renderMarkdownReport } from "../../src/brain/report/markdown.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function createFakeMacosHelper(): { scriptPath: string; outDir: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-mac-contract-"));
  tempDirs.push(dir);
  const scriptPath = path.join(dir, "fake-mac-helper.mjs");
  const outDir = path.join(dir, "reports");

  const onePixelPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  writeFileSync(
    scriptPath,
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let status = 'idle';

rl.on('line', (line) => {
  const req = JSON.parse(line);
  switch (req.method) {
    case 'initialize':
      send({ jsonrpc: '2.0', id: req.id, result: {
        protocolVersion: '1.0.0',
        helperName: 'fake-macos-ax',
        helperVersion: '0.1.0',
        capabilities: {
          discovery: true, invoke: true, setValue: true, toggle: true,
          select: true, expand: true, collapse: true, focus: true,
          screenshots: true, accessibilityEvents: true, stateRestore: false
        },
        environment: {
          osVersion: 'macOS 26.7', architecture: 'arm64', interactiveDesktop: true,
          sessionStatus: 'OK', displaySummary: '1920x1080', dpi: 72,
          runtimeVersion: 'AppKit/AXUIElement', backend: 'axuielement'
        }
      }});
      break;
    case 'attachTarget':
      send({ jsonrpc: '2.0', id: req.id, result: {
        attached: true, processId: 5150,
        executablePath: '/Applications/SampleApp.app/Contents/MacOS/SampleApp',
        bundleId: 'com.example.sampleapp',
        windowTitle: 'Sample App'
      }});
      break;
    case 'discover':
      send({ jsonrpc: '2.0', id: req.id, result: {
        location: 'Sample App',
        stateHash: 'ax_hash_' + status,
        nodes: [
          {
            key: 'ax_1',
            role: 'Button',
            name: 'Inspect Status',
            context: 'Sample App',
            automationId: 'native-safe-btn',
            visible: true, enabled: true, interactive: true,
            supportedActions: ['invoke', 'focus'],
            identityConfidence: 'HIGH',
            driverRef: 'ax_ref_1',
            children: []
          },
          {
            key: 'ax_2',
            role: 'Button',
            name: 'Delete Account',
            context: 'Sample App',
            automationId: 'native-delete-btn',
            visible: true, enabled: true, interactive: true,
            supportedActions: ['invoke', 'focus'],
            identityConfidence: 'HIGH',
            driverRef: 'ax_ref_2',
            children: []
          }
        ]
      }});
      break;
    case 'resolveNode':
      send({ jsonrpc: '2.0', id: req.id, result: {
        key: 'ax_1', role: 'Button', name: 'Inspect Status',
        context: 'Sample App', automationId: 'native-safe-btn',
        visible: true, enabled: true, interactive: true,
        supportedActions: ['invoke', 'focus'], identityConfidence: 'HIGH',
        driverRef: 'ax_ref_1', children: []
      }});
      break;
    case 'executeAction':
      if (req.params.automationId === 'native-delete-btn') {
        throw new Error('BUG: Delete Account should have been blocked by shared brain!');
      }
      status = 'clicked';
      send({ jsonrpc: '2.0', id: req.id, result: {
        attempted: true, succeeded: true, obscured: false, unstable: false,
        dispatchMayHaveHappened: true,
        signals: [{ kind: 'accessibility-event', detail: 'AXPress Inspect Status', inClickedSubtree: true }]
      }});
      break;
    case 'captureScreenshot':
      send({ jsonrpc: '2.0', id: req.id, result: { pngBase64: '${onePixelPngBase64}' } });
      break;
    case 'shutdown':
      send({ jsonrpc: '2.0', id: req.id, result: { ok: true } });
      process.exit(0);
  }
});`,
    "utf8",
  );

  return { scriptPath, outDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("MacosAxAdapter contract & shared brain parity", () => {
  it("runs discovery, safe execution, destructive blocking, and offline reporting via JSON-RPC helper", async () => {
    const { scriptPath, outDir } = createFakeMacosHelper();
    const adapter = new MacosAxAdapter();
    const target = makeDefaultTarget({
      id: "mac-sample-app",
      platform: "macos",
      adapter: "macos-ax",
      entryPoint: "/Applications/SampleApp.app",
      processIdentity: "com.example.sampleapp",
      evidence: {
        outputDir: outDir,
        runId: "mac-contract",
        screenshots: true,
        screenshotMasks: [],
        trace: "off",
      },
      macos: {
        bundleId: "com.example.sampleapp",
        helperCommand: process.execPath,
        helperArgs: [scriptPath],
      },
    });

    const availability = await adapter.checkAvailability(target);
    expect(availability.available).toBe(true);

    const report = await runCrawl({
      adapter,
      target,
      profile: "mac-contract",
      configHash: "mac_c1",
      limits: {
        maxDepth: 2,
        maxInteractions: 20,
        maxRunMinutes: 2,
        maxElementRetries: 1,
        maxRediscoveryPerState: 2,
      },
      confirmationMode: "off",
    });

    expect(report.completionStatus).toBe("COMPLETED");
    expect(report.elementOutcomes.some((o) => o.name === "Inspect Status" && o.outcome === "PASS")).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Delete Account" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.safetyCoverage.activeProtections).toContain("macos-tcc-accessibility");
    expect(report.safetyCoverage.activeProtections).toContain("macos-file-picker-guard");
    expect(
      report.safetyCoverage.unavailableProtections.some((u) => u.includes("http-interception")),
    ).toBe(true);

    const md = renderMarkdownReport(report);
    const html = renderHtmlReport(report);
    expect(md).toContain("macos-ax");
    expect(html).toContain("Inspect Status");
  });
});
