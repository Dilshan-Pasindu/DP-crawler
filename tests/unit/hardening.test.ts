import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "../../src/adapters/registry.js";
import { redactCrawlReport, redactStateSnapshot, redactText } from "../../src/brain/redact.js";
import { runAcceptCommand } from "../../src/commands/accept.js";
import { runInspectCommand } from "../../src/commands/inspect.js";
import { evaluateFailOnPolicy, runCrawlCommand } from "../../src/commands/run.js";
import type { CrawlReport, Finding } from "../../src/model/index.js";
import { makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-hardening-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "F-001",
    category: "application-error",
    severity: "HIGH",
    status: "NEW",
    targetId: "t1",
    elementKey: "k1",
    elementName: "Save",
    elementRole: "button",
    identityConfidence: "HIGH",
    outcome: "FAIL",
    reproductionPath: ["/"],
    errorSummary: "boom",
    attributionConfidence: "HIGH",
    confirmed: true,
    limitations: [],
    signature: {
      category: "application-error",
      elementKey: "k1",
      targetId: "t1",
      pageContext: "/",
      errorClassification: "runtime-exception",
      normalizedErrorMessage: "boom",
      interactionContext: "invoke",
    },
    ...overrides,
  };
}

describe("Phase 7 Hardening & Release Readiness", () => {
  it("redacts AWS keys, PEM keys, scheme query strings, limitations, completionReason, and discovery snapshots", () => {
    const raw =
      "AKIAIOSFODNN7EXAMPLE electron://fixture?token=secret123 -----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY----- user@example.com";
    const redacted = redactText(raw);
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redacted).not.toContain("secret123");
    expect(redacted).not.toContain("-----BEGIN RSA PRIVATE KEY-----");
    expect(redacted).not.toContain("user@example.com");
    expect(redacted).toContain("[REDACTED_AWS_KEY]");
    expect(redacted).toContain("[REDACTED_PRIVATE_KEY]");

    const snapshot = redactStateSnapshot({
      location: "electron://app?auth=xyz999",
      stateHash: "abc",
      nodes: [
        {
          ...makeMockNode({
            role: "textbox",
            name: "Email user@example.com",
            context: "/?token=1",
            destination: "https://example.org/reset?code=999",
          }),
          value: "Bearer supersecretvalue123",
        },
      ],
    });
    expect(snapshot.location).toBe("electron://app?[REDACTED]");
    expect(snapshot.nodes[0]?.name).not.toContain("user@example.com");
    expect(snapshot.nodes[0]?.value).not.toContain("supersecretvalue123");
    expect(snapshot.nodes[0]?.destination).toBe("https://example.org/reset?[REDACTED]");

    const dirtyReport: CrawlReport = {
      schemaVersion: "1.0.0",
      toolVersion: "0.1.0",
      adapter: { kind: "mock", platform: "web", version: "0.1.0", capabilities: new MockAdapter({ scenario: { initialLocation: "/", nodesByLocation: {} } }).info.capabilities },
      platform: "web",
      configHash: "h1",
      profile: "p1",
      targetId: "t1",
      targetEntryPoint: "https://example.org/?token=secret",
      verificationLevel: "MEDIUM",
      safetyCoverage: {
        fullCoverage: true,
        activeProtections: [],
        unavailableProtections: ["http-guard: https://internal/?api_key=abc"],
        missingRequiredProtections: ["perm: user@example.com"],
      },
      completionStatus: "RUN_BLOCKED",
      completionReason: "Blocked contacting https://auth.example.com/cb?code=secret99",
      coverage: {
        discovered: 0,
        tested: 0,
        blocked: 0,
        notTested: 0,
        failed: 0,
        flaky: 0,
        obscured: 0,
        dead: 0,
        unvisited: 0,
        reachedDepth: 0,
        scrollLimitReached: false,
        rediscoveryCount: 0,
      },
      elementOutcomes: [],
      findings: [makeFinding({ limitations: ["Token ghp_abcdefghij123456"], evidenceRef: "https://cdn.local/s.png?sig=123" })],
      attributedErrors: [],
      evidenceReferences: ["https://cdn.local/s.png?sig=123"],
      limitations: ["Limit user@example.com"],
      operational: { runId: "r1", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", durationMs: 1 },
    };

    const cleanReport = redactCrawlReport(dirtyReport);
    const serialized = JSON.stringify(cleanReport);
    expect(serialized).not.toContain("secret99");
    expect(serialized).not.toContain("user@example.com");
    expect(serialized).not.toContain("ghp_abcdefghij123456");
    expect(serialized).not.toContain("sig=123");
    expect(serialized).not.toContain("api_key=abc");
  });

  it("sanitizes inspect output and supports run outputDirOverride + fail-on CI policies", async () => {
    const dir = makeTempDir();
    const defaultOut = path.join(dir, "default-out");
    const overrideOut = path.join(dir, "override-out");
    const cfgPath = path.join(dir, "dpcrawl.json");
    const inspectOut = path.join(dir, "discovery.json");

    writeFileSync(
      cfgPath,
      JSON.stringify({
        profiles: {
          local: {
            target: {
              id: "app",
              platform: "web",
              adapter: "mock",
              startUrl: "http://localhost:5173/",
              allowedOrigins: ["http://localhost:5173"],
            },
            evidence: { outputDir: defaultOut },
            confirmation: "off",
          },
        },
      }),
      "utf8",
    );

    const sensitiveNode = makeMockNode({
      role: "button",
      name: "Profile admin@example.com",
      context: "/users?token=abc",
      testId: "profile-btn",
    });

    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "/",
        nodesByLocation: { "/": [sensitiveNode] },
        actionHandlers: {
          [sensitiveNode.key]: () => ({
            attempted: true,
            succeeded: true,
            obscured: false,
            unstable: false,
            signals: [],
          }),
        },
      },
    });
    const registry = new AdapterRegistry();
    registry.register(adapter);

    await runInspectCommand({
      configPath: cfgPath,
      profileName: "local",
      registry,
      outputFile: inspectOut,
    });
    const writtenDiscovery = readFileSync(inspectOut, "utf8");
    expect(writtenDiscovery).not.toContain("admin@example.com");

    const { report, outputDir } = await runCrawlCommand({
      configPath: cfgPath,
      profileName: "local",
      registry,
      outputDirOverride: overrideOut,
    });
    expect(outputDir).toBe(overrideOut);
    expect(evaluateFailOnPolicy(report, "none").failed).toBe(false);
    expect(evaluateFailOnPolicy(report, "any").failed).toBe(true);
    expect(evaluateFailOnPolicy(report, "new").failed).toBe(true);
    expect(evaluateFailOnPolicy(report, "critical").failed).toBe(false);
  });

  it("validates malformed accept reports cleanly and checks built dist CLI binary", async () => {
    const dir = makeTempDir();
    const badReport = path.join(dir, "bad.json");
    writeFileSync(badReport, JSON.stringify({ notFindings: true }), "utf8");
    await expect(runAcceptCommand(badReport)).rejects.toThrow(/missing "findings" array/);

    const cliPath = path.resolve(process.cwd(), "dist/cli.js");
    const ver = execFileSync(process.execPath, [cliPath, "--version"], { encoding: "utf8" }).trim();
    expect(ver).toBe("0.1.0");
    const runHelp = execFileSync(process.execPath, [cliPath, "run", "--help"], { encoding: "utf8" });
    expect(runHelp).toContain("--fail-on");
    expect(runHelp).toContain("--out");
  });
});
