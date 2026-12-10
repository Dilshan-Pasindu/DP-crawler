/**
 * Report Command
 * Regenerates HTML/JSON reports from saved evidence
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRunEvidence } from "../evidence/store.js";
import { runLevel1Analysis } from "../brain/analysis/level1/index.js";
import { analysisFindingToFinding, consolidateFindings } from "../brain/diagnosis.js";
import { redactCrawlReport } from "../brain/redact.js";
import { renderHtmlReport } from "../brain/report/html.js";
import { renderJsonReport } from "../brain/report/json.js";
import { renderMarkdownReport } from "../brain/report/markdown.js";
import type { CrawlReport } from "../model/index.js";
import type { RunManifest } from "../evidence/types.js";

export interface ReportRegenerateResult {
  readonly ok: boolean;
  readonly outputDir: string;
  readonly manifest: RunManifest;
  readonly errors: readonly string[];
}

export async function runReportCommand(
  runDir: string,
  outputDir?: string,
  formats: readonly ("html" | "json" | "markdown")[] = ["html", "json", "markdown"]
): Promise<ReportRegenerateResult> {
  const errors: string[] = [];
  const outDir = outputDir ?? path.join(runDir, "reports", `regenerated-${Date.now()}`);

  try {
    const evidence = await loadRunEvidence(runDir);
    await mkdir(outDir, { recursive: true });

    // Prefer saved report.json if present; otherwise reconstruct from evidence + Level 1 analysis
    const loadedReport = await loadOrReconstructReport(runDir, evidence);
    const report = redactCrawlReport({
      ...loadedReport,
      findings: consolidateFindings(loadedReport.findings),
    });

    await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(evidence.manifest, null, 2), "utf8");

    const writePromises: Promise<void>[] = [];

    if (formats.includes("json")) {
      writePromises.push(writeFile(path.join(outDir, "report.json"), renderJsonReport(report), "utf8"));
    }
    if (formats.includes("html")) {
      writePromises.push(writeFile(path.join(outDir, "report.html"), renderHtmlReport(report), "utf8"));
    }
    if (formats.includes("markdown")) {
      writePromises.push(writeFile(path.join(outDir, "bugs.md"), renderMarkdownReport(report), "utf8"));
    }

    await Promise.all(writePromises);

    return { ok: true, outputDir: outDir, manifest: evidence.manifest, errors };
  } catch (err) {
    errors.push(`Report generation failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, outputDir: outDir, manifest: null as any, errors };
  }
}

async function loadOrReconstructReport(
  runDir: string,
  evidence: Awaited<ReturnType<typeof loadRunEvidence>>
): Promise<CrawlReport> {
  for (const candidate of [
    path.join(runDir, "report.json"),
    path.join(runDir, "reports", "report.json"),
    path.join(runDir, "..", "report.json"),
  ]) {
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw) as CrawlReport;
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.findings)) {
        return parsed;
      }
    } catch {
      // Fall through to reconstruction
    }
  }

  const finishedAt = evidence.manifest.finishedAt ?? new Date().toISOString();
  const startedMs = Date.parse(evidence.manifest.startedAt);
  const finishedMs = Date.parse(finishedAt);
  const durationMs = Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? Math.max(0, finishedMs - startedMs) : 0;

  const level1 = await runLevel1Analysis(
    evidence.normalizedEvents,
    evidence.actions,
    evidence.consoleMessages,
    evidence.exceptions,
    evidence.networkRequests,
    {
      runId: evidence.manifest.runId,
      targetId: evidence.manifest.target.id,
      configHash: evidence.manifest.configHash,
      profile: evidence.manifest.target.id,
      startedAt: evidence.manifest.startedAt,
      finishedAt,
    }
  );

  const findings = consolidateFindings(level1.findings.map((finding) => analysisFindingToFinding(
    finding, evidence.manifest.target.id, evidence.manifest.target.entryPoint,
  )));

  const testedCount = evidence.actions.length;
  const failedCount = findings.length;

  return {
    schemaVersion: evidence.manifest.schemaVersion,
    toolVersion: evidence.manifest.toolVersion,
    adapter: {
      kind: evidence.manifest.target.adapter,
      platform: evidence.manifest.target.platform,
      version: "unknown",
      capabilities: {} as any,
    },
    platform: evidence.manifest.target.platform,
    configHash: evidence.manifest.configHash,
    profile: evidence.manifest.target.id,
    targetId: evidence.manifest.target.id,
    targetEntryPoint: evidence.manifest.target.entryPoint,
    verificationLevel: "NONE",
    safetyCoverage: {
      activeProtections: [],
      unavailableProtections: [],
      missingRequiredProtections: [],
      fullCoverage: true,
    },
    completionStatus: "COMPLETED",
    coverage: {
      discovered: testedCount,
      tested: testedCount,
      blocked: 0,
      notTested: 0,
      failed: failedCount,
      flaky: 0,
      obscured: 0,
      dead: 0,
      unvisited: 0,
      reachedDepth: 0,
      scrollLimitReached: false,
      rediscoveryCount: 0,
    },
    elementOutcomes: [],
    findings,
    attributedErrors: [],
    evidenceReferences: evidence.screenshots.map((s) => s.filePath),
    limitations: evidence.manifest.limitations,
    operational: {
      runId: evidence.manifest.runId,
      startedAt: evidence.manifest.startedAt,
      finishedAt,
      durationMs,
    },
  };
}
