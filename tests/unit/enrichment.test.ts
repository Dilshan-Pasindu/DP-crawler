import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runEnrichCommand } from "../../src/commands/enrich.js";
import { OpenAICompatibleEnrichmentProvider } from "../../src/enrichment/external.js";
import { OpenRouterFreeEnrichmentProvider } from "../../src/enrichment/openrouter-free.js";
import { runConfiguredEnrichment } from "../../src/enrichment/orchestrator.js";
import { DeterministicEnrichmentProvider } from "../../src/enrichment/deterministic.js";
import type { EnrichmentProvider } from "../../src/enrichment/types.js";
import type { CrawlReport } from "../../src/model/index.js";
import { ProfileConfigSchema } from "../../src/config.js";
import { makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function buildSampleReport(): CrawlReport {
  const caps = new MockAdapter({ scenario: { initialLocation: "/", nodesByLocation: {} } }).info.capabilities;
  const n = makeMockNode({ role: "button", name: "Checkout", context: "/cart" });
  return {
    schemaVersion: "1.0.0",
    toolVersion: "0.1.0",
    adapter: { kind: "cdp", platform: "web", version: "0.1.0", capabilities: caps },
    platform: "web",
    configHash: "cfg1",
    profile: "web-local",
    targetId: "shop-app",
    targetEntryPoint: "http://localhost:5173",
    verificationLevel: "MEDIUM",
    safetyCoverage: {
      fullCoverage: true,
      activeProtections: ["http-interception"],
      unavailableProtections: [],
      missingRequiredProtections: [],
    },
    completionStatus: "COMPLETED",
    coverage: {
      discovered: 1,
      tested: 1,
      blocked: 0,
      notTested: 0,
      failed: 1,
      flaky: 0,
      obscured: 0,
      dead: 0,
      unvisited: 0,
      reachedDepth: 0,
      scrollLimitReached: false,
      rediscoveryCount: 0,
    },
    elementOutcomes: [],
    findings: [
      {
        id: "F-001",
        category: "application-error",
        severity: "HIGH",
        status: "NEW",
        targetId: "shop-app",
        elementKey: n.key,
        elementName: "Apply Coupon Bearer secretToken12345",
        elementRole: "button",
        identityConfidence: "HIGH",
        outcome: "FAIL",
        reproductionPath: ["/", "button:Apply"],
        errorSummary: "HTTP 500 calling user@example.com",
        attributionConfidence: "HIGH",
        confirmed: true,
        limitations: [],
        signature: {
          category: "application-error",
          elementKey: n.key,
          targetId: "shop-app",
          pageContext: "/cart",
          errorClassification: "http",
          normalizedErrorMessage: "HTTP 500",
          interactionContext: "invoke",
        },
      },
    ],
    attributedErrors: [],
    evidenceReferences: [],
    limitations: [],
    operational: {
      runId: "run_123",
      startedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-01-01T00:00:02Z",
      durationMs: 2000,
    },
  };
}

describe("Phase 8 Post-Crawl Enrichment", () => {
  it("runs deterministic offline enrichment without mutating authoritative report.json and redacts output", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-enrich-"));
    tempDirs.push(dir);
    const reportPath = path.join(dir, "report.json");
    const originalJson = JSON.stringify(buildSampleReport(), null, 2);
    writeFileSync(reportPath, originalJson, "utf8");

    const res = await runEnrichCommand({
      reportPath,
      provider: "deterministic",
    });

    expect(res.enriched.advisoryOnly).toBe(true);
    expect(res.enriched.provider).toBe("deterministic");
    expect(res.enriched.clusters).toHaveLength(1);
    expect(res.enriched.enrichments[0]?.findingId).toBe("F-001");

    const writtenJson = readFileSync(res.outJsonPath, "utf8");
    const writtenMd = readFileSync(res.outMarkdownPath, "utf8");
    expect(writtenJson).not.toContain("secretToken12345");
    expect(writtenMd).not.toContain("user@example.com");
    expect(writtenMd).toContain("Advisory Notice");

    // Authoritative report.json remains completely untouched
    expect(readFileSync(reportPath, "utf8")).toBe(originalJson);
  });

  it("fails closed when external AI key env var is absent, and sends redacted data when configured", async () => {
    const seed = buildSampleReport();
    const unclassifiedSecret = "MORNING-ORCHID-VAULT";
    const report: CrawlReport = {
      ...seed,
      findings: seed.findings.map((finding) => ({
        ...finding,
        elementName: unclassifiedSecret,
        errorSummary: unclassifiedSecret,
        reproductionPath: [unclassifiedSecret],
        evidenceRefs: ["request_1"],
      })),
    };
    const missingKeyProvider = new OpenAICompatibleEnrichmentProvider({
      apiKeyEnvVar: "DPCRAWL_MISSING_KEY_XYZ",
    });
    await expect(missingKeyProvider.enrich(report)).rejects.toThrow(/DPCRAWL_MISSING_KEY_XYZ/);

    let receivedBody = "";
    const server = createServer((req, res) => {
      let buf = "";
      req.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8");
      });
      req.on("end", () => {
        receivedBody = buf;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    enrichments: [
                      {
                        findingId: "F1",
                        rootCauseTheme: "Server 500 in cart coupon flow",
                        remediationHint: "Check coupon handler exceptions for admin@example.com",
                        reproSummary: "Cart -> Apply -> FAIL",
                        evidenceRefs: ["E1"],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    try {
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("Unexpected address");
      process.env.DPCRAWL_TEST_AI_KEY = "test-key";
      const provider = new OpenAICompatibleEnrichmentProvider({
        endpoint: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
        apiKeyEnvVar: "DPCRAWL_TEST_AI_KEY",
      });
      const enriched = await provider.enrich(report);
      expect(receivedBody).not.toContain(unclassifiedSecret);
      expect(receivedBody).not.toContain("secretToken12345");
      expect(receivedBody).not.toContain("user@example.com");
      expect(receivedBody).not.toContain("elementName");
      expect(receivedBody).not.toContain("errorSummary");
      expect(receivedBody).not.toContain("reproductionPath");
      expect(enriched.enrichments[0]?.findingId).toBe("F-001");
      expect(enriched.enrichments[0]?.supportingEvidenceRefs).toEqual(["request_1"]);
      expect(enriched.enrichments[0]?.remediationHint).not.toContain("admin@example.com");
      expect(enriched.enrichments[0]?.rootCauseTheme).toContain("Server 500");
    } finally {
      delete process.env.DPCRAWL_TEST_AI_KEY;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("rejects unknown finding and evidence aliases, malformed responses, and provider HTTP failures", async () => {
    process.env.DPCRAWL_TEST_AI_KEY = "test-key";
    let status = 200;
    let body = "";
    const server = createServer((_req, res) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Unexpected address");
      const provider = new OpenAICompatibleEnrichmentProvider({
        endpoint: `http://127.0.0.1:${address.port}/v1/chat/completions`,
        apiKeyEnvVar: "DPCRAWL_TEST_AI_KEY",
      });
      const reply = (enrichment: object) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(enrichment) } }] });
      body = "not json";
      await expect(provider.enrich(buildSampleReport())).rejects.toThrow();
      body = reply({ enrichments: [{ findingId: "F99", rootCauseTheme: "a", remediationHint: "b", reproSummary: "c" }] });
      await expect(provider.enrich(buildSampleReport())).rejects.toThrow(/unsupported or duplicate finding/);
      body = reply({ enrichments: [{ findingId: "F1", rootCauseTheme: "a", remediationHint: "b", reproSummary: "c", evidenceRefs: ["E99"] }] });
      await expect(provider.enrich(buildSampleReport())).rejects.toThrow(/unsupported evidence/);
      status = 503;
      await expect(provider.enrich(buildSampleReport())).rejects.toThrow(/HTTP 503/);
    } finally {
      delete process.env.DPCRAWL_TEST_AI_KEY;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("times out stalled providers and preserves Level 1 output on enrichment failure", async () => {
    process.env.DPCRAWL_TEST_AI_KEY = "test-key";
    const server = createServer(() => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Unexpected address");
      const provider = new OpenAICompatibleEnrichmentProvider({
        endpoint: `http://127.0.0.1:${address.port}/v1/chat/completions`,
        apiKeyEnvVar: "DPCRAWL_TEST_AI_KEY", timeoutSeconds: 1,
      });
      await expect(provider.enrich(buildSampleReport())).rejects.toThrow();
    } finally {
      delete process.env.DPCRAWL_TEST_AI_KEY;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-level2-"));
    tempDirs.push(dir);
    const original = JSON.stringify(buildSampleReport());
    writeFileSync(path.join(dir, "report.json"), original);
    const failingProvider: EnrichmentProvider = {
      kind: "openai-compatible", model: "mock",
      async enrich() { throw new Error("provider unavailable"); },
    };
    const result = await runConfiguredEnrichment({
      report: buildSampleReport(), outputDir: dir, provider: failingProvider,
      config: { enabled: true, provider: "openai-compatible", model: "mock", maxEvidenceBytes: 1024, timeoutSeconds: 1,
        sendScreenshots: false, sendDomSnapshots: false, sendNetworkBodies: false },
    });
    expect(result.status).toBe("failed");
    expect(readFileSync(path.join(dir, "report.json"), "utf8")).toBe(original);
    expect(JSON.parse(readFileSync(path.join(dir, "report.enrichment-status.json"), "utf8")).status).toBe("failed");
  });

  it("persists valid advisory output and rejects provider references outside the Level 1 report", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-level2-valid-"));
    tempDirs.push(dir);
    const report = buildSampleReport();
    const config = { enabled: true, provider: "deterministic", model: "deterministic", maxEvidenceBytes: 4096,
      timeoutSeconds: 10, sendScreenshots: false, sendDomSnapshots: false, sendNetworkBodies: false };
    const completed = await runConfiguredEnrichment({ report, outputDir: dir, config });
    expect(completed.status).toBe("completed");
    expect(JSON.parse(readFileSync(path.join(dir, "report.enriched.json"), "utf8")).enrichments[0].findingId).toBe("F-001");
    const base = await new DeterministicEnrichmentProvider().enrich(report);
    const invalidProvider: EnrichmentProvider = { kind: "deterministic", model: "mock",
      async enrich() { return { ...base, enrichments: base.enrichments.map((item) => ({
        ...item, supportingEvidenceRefs: ["missing-evidence"],
      })) }; },
    };
    const failed = await runConfiguredEnrichment({ report, outputDir: dir, config, provider: invalidProvider });
    expect(failed.status).toBe("failed");
    expect(failed.message).toMatch(/references/);
  });

  it("routes OpenRouter free requests with its own key and rejects paid models", async () => {
    expect(() => new OpenRouterFreeEnrichmentProvider({ model: "openai/gpt-4o" })).toThrow(/requires openrouter\/free/);
    expect(() => new OpenRouterFreeEnrichmentProvider({ model: "openai/gpt-4o:free", testEndpoint: "https://other.example/v1" })).toThrow(/loopback/);
    let receivedModel = "";
    let receivedAuthorization = "";
    const server = createServer((req, res) => {
      receivedAuthorization = req.headers.authorization ?? "";
      let body = "";
      req.on("data", (chunk: Buffer) => { body += chunk.toString("utf8"); });
      req.on("end", () => {
        receivedModel = (JSON.parse(body) as { model: string }).model;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ enrichments: [{
          findingId: "F1", rootCauseTheme: "Possible application error",
          remediationHint: "Check the handler", reproSummary: "Repeat the action",
        }] }) } }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Unexpected address");
      process.env.OPENROUTER_API_KEY = "mock-openrouter-key";
      const provider = new OpenRouterFreeEnrichmentProvider({ testEndpoint: `http://127.0.0.1:${address.port}/api/v1/chat/completions` });
      const enriched = await provider.enrich(buildSampleReport());
      expect(receivedModel).toBe("openrouter/free");
      expect(receivedAuthorization).toBe("Bearer mock-openrouter-key");
      expect(enriched.provider).toBe("openrouter-free");
      expect(enriched.enrichments[0]?.findingId).toBe("F-001");
    } finally {
      delete process.env.OPENROUTER_API_KEY;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("defaults a CLI OpenRouter profile to the free router", () => {
    const profile = ProfileConfigSchema.parse({
      target: { platform: "web", startUrl: "http://127.0.0.1:5173" },
      evidence: { analysis: { level2: { enabled: true, provider: "openrouter-free" } } },
    });
    expect(profile.evidence.analysis.level2.model).toBe("openrouter/free");
    expect(ProfileConfigSchema.safeParse({
      target: { platform: "web", startUrl: "http://127.0.0.1:5173" },
      evidence: { analysis: { level2: { enabled: true, provider: "openrouter-free", model: "openai/gpt-4o" } } },
    }).success).toBe(false);
  });

  it("keeps Level 1 available when the OpenRouter key is missing", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-openrouter-missing-"));
    tempDirs.push(dir);
    const saved = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      const status = await runConfiguredEnrichment({
        report: buildSampleReport(), outputDir: dir,
        config: { enabled: true, provider: "openrouter-free", model: "openrouter/free",
          maxEvidenceBytes: 4096, timeoutSeconds: 10,
          sendScreenshots: false, sendDomSnapshots: false, sendNetworkBodies: false },
      });
      expect(status.status).toBe("failed");
      expect(status.message).toContain("OPENROUTER_API_KEY");
      expect(readFileSync(path.join(dir, "report.enrichment-status.json"), "utf8")).toContain('"failed"');
    } finally {
      if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved;
    }
  });
});
