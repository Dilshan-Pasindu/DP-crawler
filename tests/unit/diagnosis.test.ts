import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analysisFindingToFinding, consolidateFindings, normalizeFinding } from "../../src/brain/diagnosis.js";
import { renderHtmlReport } from "../../src/brain/report/html.js";
import { renderJsonReport } from "../../src/brain/report/json.js";
import { renderMarkdownReport } from "../../src/brain/report/markdown.js";
import { redactCrawlReport } from "../../src/brain/redact.js";
import { EvidenceAccessService } from "../../src/dashboard/server/evidence-service.js";
import { DashboardStorage } from "../../src/dashboard/server/storage.js";
import type { CrawlSessionRecord } from "../../src/dashboard/shared/types.js";
import type { AnalysisFinding } from "../../src/brain/analysis/level1/types.js";
import type { CrawlReport } from "../../src/model/index.js";

const entryPoint = "https://example.test/login";
const analysis: AnalysisFinding = {
  ruleId: "network-failure", category: "network-failure", severity: "HIGH",
  title: "Network Request Failed: timeout (GET https://example.test/api?token=first)",
  description: "Browser reported timeout", evidenceRefs: ["request_1", "console_1"],
  relatedActionIds: ["action_1"], relatedDiagnosticIds: ["diagnostic_1"],
  confidence: "medium", limitations: [],
};

function reportFor(finding: ReturnType<typeof analysisFindingToFinding>): CrawlReport {
  return {
    schemaVersion: "1.0.0", toolVersion: "0.1.0", platform: "web",
    adapter: { kind: "cdp", platform: "web", version: "1.0.0", capabilities: {} as CrawlReport["adapter"]["capabilities"] },
    configHash: "config", profile: "test", targetId: "project_1", targetEntryPoint: entryPoint,
    verificationLevel: "NONE", safetyCoverage: {
      activeProtections: [], unavailableProtections: [], missingRequiredProtections: [], fullCoverage: true,
    }, completionStatus: "COMPLETED", coverage: {
      discovered: 0, tested: 0, blocked: 0, notTested: 0, failed: 0, flaky: 0,
      obscured: 0, dead: 0, unvisited: 0, reachedDepth: 0, scrollLimitReached: false,
      rediscoveryCount: 0,
    }, elementOutcomes: [], findings: [finding], attributedErrors: [],
    evidenceReferences: [...(finding.evidenceRefs ?? [])], limitations: [],
    operational: { runId: "run_1", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", durationMs: 1000 },
  };
}

describe("finding diagnosis and identity", () => {
  it("keeps Level 1 identity stable across action IDs, query secrets, and occurrence counts", () => {
    const first = analysisFindingToFinding(analysis, "project_1", entryPoint);
    const second = analysisFindingToFinding({
      ...analysis,
      title: "Network Request Failed: timeout (GET https://example.test/api?token=second)",
      relatedActionIds: ["action_99"], relatedDiagnosticIds: ["diagnostic_99"],
      evidenceRefs: ["request_99"],
    }, "project_1", entryPoint);
    expect(first.id).toBe(second.id);
    expect(first.signature).toEqual(second.signature);
    expect(first.diagnosis).toMatchObject({ failureClass: "environment", certainty: "likely" });
    expect(first.evidenceRefs).toEqual(["request_1", "console_1"]);
    expect(analysisFindingToFinding({ ...analysis, title: "Network Request Failed: timeout (GET https://example.test/other)" }, "project_1", entryPoint).id)
      .not.toBe(first.id);
    const consolidated = consolidateFindings([first, second]);
    expect(consolidated).toHaveLength(1);
    expect(consolidated[0]?.evidenceRefs).toEqual(["request_1", "console_1", "request_99"]);
  });

  it("does not claim an application fault when ownership is unknown", () => {
    const base = analysisFindingToFinding(analysis, "project_1", entryPoint);
    const unknown = normalizeFinding({ ...base, category: "application-error",
      signature: { ...base.signature, category: "application-error", errorClassification: "unknown:runtime" },
      diagnosis: undefined });
    expect(unknown.diagnosis).toMatchObject({ failureClass: "inconclusive", certainty: "hypothesis" });
    const observed = normalizeFinding({ ...unknown,
      signature: { ...unknown.signature, errorClassification: "application:runtime" }, diagnosis: undefined });
    expect(observed.diagnosis).toMatchObject({ failureClass: "application", certainty: "observed" });
    const automation = normalizeFinding({ ...unknown, category: "restore-failure",
      signature: { ...unknown.signature, category: "restore-failure" }, diagnosis: undefined });
    expect(automation.diagnosis).toMatchObject({ failureClass: "automation", certainty: "observed" });
    const visual = normalizeFinding({ ...unknown, category: "visual-regression",
      signature: { ...unknown.signature, category: "visual-regression" }, diagnosis: undefined });
    expect(visual.diagnosis).toMatchObject({ failureClass: "inconclusive", certainty: "hypothesis" });
  });

  it("preserves identity, certainty, and all evidence across report formats and dashboard API", async () => {
    const finding = analysisFindingToFinding(analysis, "project_1", entryPoint);
    const report = reportFor(finding);
    const json = renderJsonReport(report);
    const html = renderHtmlReport(report);
    const markdown = renderMarkdownReport(report);
    for (const output of [json, html, markdown.replace(/\\/g, "")]) {
      expect(output).toContain(finding.id);
      expect(output).toContain("environment");
      expect(output).toContain("likely");
      expect(output).toContain("request_1");
      expect(output).toContain("console_1");
    }

    const dir = await mkdtemp(path.join(os.tmpdir(), "dp-diagnosis-"));
    const outputDir = path.join(dir, "run");
    await mkdir(outputDir);
    await writeFile(path.join(outputDir, "report.json"), json);
    const session = {
      id: "session_1", projectId: "project_1", outputDir, platform: "web",
      createdAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z",
    } as CrawlSessionRecord;
    const [dashboardFinding] = await new EvidenceAccessService(new DashboardStorage(dir)).listSessionFindings(session);
    expect(dashboardFinding).toMatchObject({
      id: finding.id, failureClass: "environment", certainty: "likely",
      evidenceRefs: ["request_1", "console_1"], observedFacts: finding.diagnosis?.observedFacts,
    });
  });

  it("redacts diagnostic facts and explanations before report export", () => {
    const finding = analysisFindingToFinding(analysis, "project_1", entryPoint);
    const secret = "ghp_abcdefghij123456";
    const dirty = { ...finding, diagnosis: {
      ...finding.diagnosis!,
      observedFacts: [`Observed ${secret}`],
      explanations: [{ statement: `Maybe ${secret}`, basis: `Evidence ${secret}`, certainty: "hypothesis" as const }],
    } };
    const serialized = renderJsonReport(redactCrawlReport(reportFor(dirty)));
    expect(serialized).not.toContain(secret);
    expect(serialized).toContain("[REDACTED_API_KEY]");
  });
});
