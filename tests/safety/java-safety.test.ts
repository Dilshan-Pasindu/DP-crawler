import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JavaAccessBridgeAdapter } from "../../src/adapters/java/jab.js";
import { probeJavaFxAvailability, verifyJavaProcessBoundary } from "../../src/adapters/java/process.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function writeFakeHelper(body: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-jab-safety-"));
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

describe("Java desktop safety, scoping & JavaFX gate", () => {
  it("enforces JVM process and bundle identifier boundaries", () => {
    expect(
      verifyJavaProcessBoundary(
        "javaw.exe",
        "C:\\Program Files\\Temurin21\\bin\\javaw.exe",
      ).valid,
    ).toBe(true);

    expect(
      verifyJavaProcessBoundary(
        "net.java.openjdk.java",
        "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java",
        "net.java.openjdk.java",
      ).valid,
    ).toBe(true);

    expect(
      verifyJavaProcessBoundary(
        "net.java.openjdk.java",
        "/System/Applications/Notes.app/Contents/MacOS/Notes",
        "com.apple.Notes",
      ).valid,
    ).toBe(false);
  });

  it("reports JavaFX UNPROVEN / BLOCKED when OpenJFX modules are missing on the configured JDK", async () => {
    const target = makeDefaultTarget({
      platform: "java-macos",
      adapter: "java-access-bridge",
      entryPoint: "JavaFxFixture",
      java: {
        toolkit: "javafx",
        modulePath: "/nonexistent/javafx-sdk-21/lib",
      },
    });

    const probe = probeJavaFxAvailability(target);
    expect(probe.available).toBe(false);
    expect(probe.reason).toContain("not found");

    const adapter = new JavaAccessBridgeAdapter();
    const avail = await adapter.checkAvailability(target);
    expect(avail.available).toBe(false);

    const report = await runCrawl({
      adapter,
      target,
      profile: "fx-missing",
      configHash: "fxm",
      limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });
    expect(report.completionStatus).toBe("RUN_BLOCKED");
    expect(report.completionReason).toContain("not found");
  });

  it("fails closed with RUN_BLOCKED on Windows JAB when WindowsAccessBridge-64.dll or desktop session is unavailable", async () => {
    const script = writeFakeHelper(`
      import readline from 'node:readline';
      const rl = readline.createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const req = JSON.parse(line);
        if (req.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {
            protocolVersion: '1.0.0', helperName: 'jab', helperVersion: '0.1',
            capabilities: { discovery: true, invoke: true, setValue: true, toggle: true, select: true, expand: false, collapse: false, focus: true, screenshots: false },
            environment: {
              osVersion: 'Windows Server 2022', architecture: 'X64', interactiveDesktop: false,
              sessionStatus: 'BLOCKED_ENVIRONMENT',
              sessionReason: 'WindowsAccessBridge-64.dll not found or not enabled (run jabswitch -enable).',
              runtimeVersion: '.NET 8.0', backend: 'java-access-bridge'
            }
          }}) + '\\n');
          return;
        }
        if (req.method === 'shutdown') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }) + '\\n'); process.exit(0); }
      });
    `);

    const adapter = new JavaAccessBridgeAdapter();
    const target = makeDefaultTarget({
      platform: "java-windows",
      adapter: "java-access-bridge",
      entryPoint: "SwingFixture",
      java: { toolkit: "swing", helperCommand: process.execPath, helperArgs: [script] },
    });

    const report = await runCrawl({
      adapter,
      target,
      profile: "jab-disabled",
      configHash: "jd",
      limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });
    expect(report.completionStatus).toBe("RUN_BLOCKED");
    expect(report.completionReason).toContain("WindowsAccessBridge-64.dll");
  });

  it("enforces foreground process boundary and attributes JAB helper crashes cleanly", async () => {
    const script = writeFakeHelper(`
      import readline from 'node:readline';
      const rl = readline.createInterface({ input: process.stdin });
      const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
      rl.on('line', (line) => {
        const req = JSON.parse(line);
        if (req.method === 'initialize') {
          send({ jsonrpc: '2.0', id: req.id, result: {
            protocolVersion: '1.0.0', helperName: 'jab', helperVersion: '0.1',
            capabilities: { discovery: true, invoke: true, setValue: true, toggle: true, select: true, expand: false, collapse: false, focus: true, screenshots: false },
            environment: { osVersion: 'Windows 11', architecture: 'X64', interactiveDesktop: true, sessionStatus: 'OK', runtimeVersion: '.NET 8.0', backend: 'java-access-bridge' }
          }});
          return;
        }
        if (req.method === 'attachTarget') {
          send({ jsonrpc: '2.0', id: req.id, result: { attached: true, processId: 77, executablePath: 'C:\\\\JDK\\\\bin\\\\javaw.exe', windowTitle: 'Swing' }});
          return;
        }
        if (req.method === 'discover') {
          send({ jsonrpc: '2.0', id: req.id, result: {
            location: 'Swing', stateHash: 'h1',
            nodes: [
              { key: '1', role: 'Button', name: 'Btn1', context: 'Swing', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'MEDIUM', driverRef: 'r1', children: [] },
              { key: '2', role: 'Button', name: 'Btn2', context: 'Swing', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'MEDIUM', driverRef: 'r2', children: [] }
            ]
          }});
          return;
        }
        if (req.method === 'executeAction') {
          if (req.params.name === 'Btn1') {
            send({ jsonrpc: '2.0', id: req.id, result: { attempted: false, succeeded: false, obscured: true, unstable: false, foregroundProcessMismatch: true, signals: [] }});
          } else {
            process.exit(42);
          }
          return;
        }
        if (req.method === 'resolveNode') {
          send({ jsonrpc: '2.0', id: req.id, result: { key: '1', role: 'Button', name: 'Btn1', context: 'Swing', visible: true, enabled: true, interactive: true, supportedActions: ['invoke'], identityConfidence: 'MEDIUM', driverRef: 'r1', children: [] }});
          return;
        }
        if (req.method === 'shutdown') { send({ jsonrpc: '2.0', id: req.id, result: {} }); process.exit(0); }
      });
    `);

    const adapter = new JavaAccessBridgeAdapter();
    const target = makeDefaultTarget({
      platform: "java-windows",
      adapter: "java-access-bridge",
      entryPoint: "Swing",
      processIdentity: "javaw.exe",
      java: { toolkit: "swing", helperCommand: process.execPath, helperArgs: [script] },
    });

    const report = await runCrawl({
      adapter,
      target,
      profile: "jab-fg-crash",
      configHash: "jfc",
      limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });

    expect(report.elementOutcomes.some((o) => o.name === "Btn1" && o.outcome === "OBSCURED")).toBe(true);
    expect(report.findings.some((f) => f.category === "process-crash" && f.severity === "CRITICAL")).toBe(true);
  });
});
