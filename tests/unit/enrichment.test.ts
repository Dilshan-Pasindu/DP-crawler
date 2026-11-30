import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runEnrichCommand } from "../../src/commands/enrich.js";
import { OpenAICompatibleEnrichmentProvider } from "../../src/enrichment/external.js";
import type { CrawlReport } from "../../src/model/index.js";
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
    adapter: { kind: "playwright", platform: "web", version: "0.1.0", capabilities: caps },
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
    const report = buildSampleReport();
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
                        findingId: "F-001",
                        rootCauseTheme: "Server 500 in cart coupon flow",
                        remediationHint: "Check coupon handler exceptions for admin@example.com",
                        reproSummary: "Cart -> Apply -> FAIL",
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
      expect(receivedBody).not.toContain("secretToken12345");
      expect(receivedBody).not.toContain("user@example.com");
      expect(enriched.enrichments[0]?.remediationHint).not.toContain("admin@example.com");
      expect(enriched.enrichments[0]?.rootCauseTheme).toContain("Server 500");
    } finally {
      delete process.env.DPCRAWL_TEST_AI_KEY;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
