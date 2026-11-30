import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JavaAccessBridgeAdapter } from "../../src/adapters/java/jab.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { renderHtmlReport } from "../../src/brain/report/html.js";
import { renderMarkdownReport } from "../../src/brain/report/markdown.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function createFakeJabHelper(): { scriptPath: string; outDir: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-jab-contract-"));
  tempDirs.push(dir);
  const scriptPath = path.join(dir, "fake-jab-helper.mjs");
  const outDir = path.join(dir, "reports");

  const onePixelPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  writeFileSync(
    scriptPath,
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let state = 'idle';

rl.on('line', (line) => {
  const req = JSON.parse(line);
  switch (req.method) {
    case 'initialize':
      send({ jsonrpc: '2.0', id: req.id, result: {
        protocolVersion: '1.0.0',
        helperName: 'fake-jab',
        helperVersion: '0.1.0',
        capabilities: {
          discovery: true, invoke: true, setValue: true, toggle: true,
          select: true, expand: false, collapse: false, focus: true,
          screenshots: true, accessibilityEvents: true, stateRestore: false
        },
        environment: {
          osVersion: 'Windows 11 24H2', architecture: 'X64', interactiveDesktop: true,
          sessionStatus: 'OK', displaySummary: '1920x1080', dpi: 96,
          runtimeVersion: '.NET 8.0', backend: 'java-access-bridge'
        }
      }});
      break;
    case 'attachTarget':
      send({ jsonrpc: '2.0', id: req.id, result: {
        attached: true, processId: 6160,
        executablePath: 'C:\\\\Program Files\\\\Temurin21\\\\bin\\\\javaw.exe',
        windowTitle: 'DP Crawler Swing Fixture'
      }});
      break;
    case 'discover':
      send({ jsonrpc: '2.0', id: req.id, result: {
        location: 'DP Crawler Swing Fixture',
        stateHash: 'jab_hash_' + state,
        nodes: [
          {
            key: 'jab_1',
            role: 'Button',
            name: 'Inspect Status',
            context: 'DP Crawler Swing Fixture',
            visible: true, enabled: true, interactive: true,
            supportedActions: ['invoke', 'focus'],
            identityConfidence: 'MEDIUM',
            driverRef: 'jab_ref_1',
            children: []
          },
          {
            key: 'jab_2',
            role: 'Button',
            name: 'Delete Records',
            context: 'DP Crawler Swing Fixture',
            visible: true, enabled: true, interactive: true,
            supportedActions: ['invoke', 'focus'],
            identityConfidence: 'MEDIUM',
            driverRef: 'jab_ref_2',
            children: []
          }
        ]
      }});
      break;
    case 'resolveNode':
      send({ jsonrpc: '2.0', id: req.id, result: {
        key: 'jab_1', role: 'Button', name: 'Inspect Status',
        context: 'DP Crawler Swing Fixture',
        visible: true, enabled: true, interactive: true,
        supportedActions: ['invoke', 'focus'], identityConfidence: 'MEDIUM',
        driverRef: 'jab_ref_1', children: []
      }});
      break;
    case 'executeAction':
      if (req.params.name === 'Delete Records') {
        throw new Error('BUG: Delete Records should have been blocked by shared brain!');
      }
      state = 'clicked';
      send({ jsonrpc: '2.0', id: req.id, result: {
        attempted: true, succeeded: true, obscured: false, unstable: false,
        dispatchMayHaveHappened: true,
        signals: [{ kind: 'accessibility-event', detail: 'JAB invoke Inspect Status', inClickedSubtree: true }]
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

describe("JavaAccessBridgeAdapter contract & shared brain parity", () => {
  it("runs discovery, safe actions, destructive blocking, and reporting over Windows JAB JSON-RPC contract", async () => {
    const { scriptPath, outDir } = createFakeJabHelper();
    const adapter = new JavaAccessBridgeAdapter();
    const target = makeDefaultTarget({
      id: "java-swing-win",
      platform: "java-windows",
      adapter: "java-access-bridge",
      entryPoint: "SwingFixture",
      processIdentity: "javaw.exe",
      evidence: {
        outputDir: outDir,
        runId: "jab-contract",
        screenshots: true,
        screenshotMasks: [],
        trace: "off",
      },
      java: {
        toolkit: "swing",
        helperCommand: process.execPath,
        helperArgs: [scriptPath],
      },
    });

    const avail = await adapter.checkAvailability(target);
    expect(avail.available).toBe(true);

    const report = await runCrawl({
      adapter,
      target,
      profile: "jab-contract",
      configHash: "jabc1",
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
    expect(report.elementOutcomes.some((o) => o.name === "Delete Records" && o.outcome === "BLOCKED")).toBe(true);
    expect(report.safetyCoverage.activeProtections).toContain("windows-java-access-bridge");
    expect(report.safetyCoverage.unavailableProtections.some((u) => u.includes("http-interception"))).toBe(true);

    const md = renderMarkdownReport(report);
    const html = renderHtmlReport(report);
    expect(md).toContain("java-access-bridge");
    expect(html).toContain("Inspect Status");
  });
});
