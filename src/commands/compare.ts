/**
 * Compare Command
 * Compares two runs (baseline vs current) for regressions
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRunEvidence } from "../evidence/store.js";
import { runLevel1Analysis } from "../brain/analysis/level1/index.js";
import { comparePngScreenshots } from "../vision/diff.js";
import type { CrawlReport } from "../model/index.js";
import type { RunManifest } from "../evidence/types.js";

export interface ComparisonResult {
  readonly ok: boolean;
  readonly outputDir: string;
  readonly summary: {
    readonly newFindings: number;
    readonly resolvedFindings: number;
    readonly persistentFindings: number;
    readonly regressedFindings: number;
    readonly coverageChange: { readonly discovered: number; readonly tested: number; readonly blocked: number };
    readonly newConsoleErrors: number;
    readonly newExceptions: number;
    readonly newNetworkFailures: number;
  };
  readonly details: {
    readonly findings: FindingComparison[];
    readonly consoleErrors: ConsoleErrorComparison[];
    readonly exceptions: ExceptionComparison[];
    readonly networkRequests: NetworkComparison[];
    readonly screenshots: ScreenshotComparison[];
  };
  readonly errors: readonly string[];
}

export interface FindingComparison {
  readonly findingId: string;
  readonly title: string;
  readonly category: string;
  readonly severity: string;
  readonly baselineStatus: "absent" | "present";
  readonly currentStatus: "absent" | "present";
  readonly changeType: "new" | "resolved" | "persistent" | "regressed";
  readonly baselineEvidenceRefs?: readonly string[];
  readonly currentEvidenceRefs?: readonly string[];
}

export interface ConsoleErrorComparison {
  readonly groupId: string;
  readonly normalizedMessage: string;
  readonly baselineCount: number;
  readonly currentCount: number;
  readonly change: "new" | "resolved" | "increased" | "decreased" | "unchanged";
}

export interface ExceptionComparison {
  readonly groupId: string;
  readonly normalizedDescription: string;
  readonly baselineCount: number;
  readonly currentCount: number;
  readonly change: "new" | "resolved" | "increased" | "decreased" | "unchanged";
}

export interface NetworkComparison {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly baselineStatus: number | "failed" | "absent";
  readonly currentStatus: number | "failed" | "absent";
  readonly change: "new" | "resolved" | "status-changed" | "unchanged";
}

export interface ScreenshotComparison {
  readonly evidenceId: string;
  readonly baselinePath?: string;
  readonly currentPath?: string;
  readonly diffPath?: string;
  readonly percentDifference?: number;
  readonly thresholdExceeded?: boolean;
  readonly status: "new" | "changed" | "unchanged" | "missing-baseline" | "missing-current";
}

export async function runCompareCommand(
  baselineDir: string,
  currentDir: string,
  outputDir: string
): Promise<ComparisonResult> {
  const errors: string[] = [];

  try {
    const [baseline, current] = await Promise.all([
      loadRunEvidence(baselineDir),
      loadRunEvidence(currentDir),
    ]);
    await mkdir(outputDir, { recursive: true });

    const summary = {
      newFindings: 0,
      resolvedFindings: 0,
      persistentFindings: 0,
      regressedFindings: 0,
      coverageChange: { discovered: 0, tested: 0, blocked: 0 },
      newConsoleErrors: 0,
      newExceptions: 0,
      newNetworkFailures: 0,
    };

    // Compare findings (from report.json or Level 1 analysis)
    const findings = await compareFindings(baselineDir, currentDir, baseline, current, summary);
    const consoleErrors = compareConsoleErrors(baseline, current, summary);
    const exceptions = compareExceptions(baseline, current, summary);
    const networkRequests = compareNetworkRequests(baseline, current, summary);
    const screenshots = await compareScreenshots(baseline, current, outputDir);

    const result: ComparisonResult = {
      ok: true,
      outputDir,
      summary,
      details: { findings, consoleErrors, exceptions, networkRequests, screenshots },
      errors,
    };

    await writeFile(
      path.join(outputDir, "comparison.json"),
      JSON.stringify(result, null, 2),
      "utf8"
    );

    return result;
  } catch (err) {
    errors.push(`Comparison failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, outputDir, summary: null as any, details: null as any, errors };
  }
}

interface MutableSummary {
  newFindings: number;
  resolvedFindings: number;
  persistentFindings: number;
  regressedFindings: number;
  coverageChange: { discovered: number; tested: number; blocked: number };
  newConsoleErrors: number;
  newExceptions: number;
  newNetworkFailures: number;
}

const SEVERITY_RANK: Record<string, number> = {
  INFO: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

async function loadRunFindingsAndCoverage(
  runDir: string,
  evidence: Awaited<ReturnType<typeof loadRunEvidence>>
): Promise<{
  findings: Array<{ key: string; id: string; title: string; category: string; severity: string; evidenceRefs: readonly string[] }>;
  coverage: { discovered: number; tested: number; blocked: number };
}> {
  for (const candidate of [
    path.join(runDir, "report.json"),
    path.join(runDir, "reports", "report.json"),
    path.join(runDir, "..", "report.json"),
  ]) {
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw) as CrawlReport;
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.findings)) {
        return {
          findings: parsed.findings.map((f) => ({
            key: `${f.category}|${f.elementKey}|${f.errorSummary}`,
            id: f.id,
            title: f.elementName,
            category: f.category,
            severity: f.severity,
            evidenceRefs: f.evidenceRefs ?? [],
          })),
          coverage: {
            discovered: parsed.coverage?.discovered ?? evidence.actions.length,
            tested: parsed.coverage?.tested ?? evidence.actions.length,
            blocked: parsed.coverage?.blocked ?? 0,
          },
        };
      }
    } catch {
      // Fall through to Level 1 reconstruction
    }
  }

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
      finishedAt: evidence.manifest.finishedAt ?? new Date().toISOString(),
    }
  );

  return {
    findings: level1.findings.map((f, index) => ({
      key: `${f.ruleId}|${f.category}|${f.title}`,
      id: `${f.ruleId}_${index}`,
      title: f.title,
      category: f.category,
      severity: f.severity,
      evidenceRefs: f.evidenceRefs,
    })),
    coverage: {
      discovered: evidence.actions.length,
      tested: evidence.actions.length,
      blocked: 0,
    },
  };
}

async function compareFindings(
  baselineDir: string,
  currentDir: string,
  baseline: Awaited<ReturnType<typeof loadRunEvidence>>,
  current: Awaited<ReturnType<typeof loadRunEvidence>>,
  summary: MutableSummary
): Promise<FindingComparison[]> {
  const [baseData, currData] = await Promise.all([
    loadRunFindingsAndCoverage(baselineDir, baseline),
    loadRunFindingsAndCoverage(currentDir, current),
  ]);

  summary.coverageChange = {
    discovered: currData.coverage.discovered - baseData.coverage.discovered,
    tested: currData.coverage.tested - baseData.coverage.tested,
    blocked: currData.coverage.blocked - baseData.coverage.blocked,
  };

  const baseMap = new Map(baseData.findings.map((f) => [f.key, f]));
  const currMap = new Map(currData.findings.map((f) => [f.key, f]));
  const allKeys = new Set([...baseMap.keys(), ...currMap.keys()]);
  const comparisons: FindingComparison[] = [];

  for (const key of allKeys) {
    const base = baseMap.get(key);
    const curr = currMap.get(key);

    if (base && !curr) {
      summary.resolvedFindings++;
      comparisons.push({
        findingId: base.id,
        title: base.title,
        category: base.category,
        severity: base.severity,
        baselineStatus: "present",
        currentStatus: "absent",
        changeType: "resolved",
        baselineEvidenceRefs: base.evidenceRefs,
      });
    } else if (!base && curr) {
      summary.newFindings++;
      comparisons.push({
        findingId: curr.id,
        title: curr.title,
        category: curr.category,
        severity: curr.severity,
        baselineStatus: "absent",
        currentStatus: "present",
        changeType: "new",
        currentEvidenceRefs: curr.evidenceRefs,
      });
    } else if (base && curr) {
      const baseRank = SEVERITY_RANK[base.severity] ?? 0;
      const currRank = SEVERITY_RANK[curr.severity] ?? 0;
      const regressed = currRank > baseRank;
      if (regressed) {
        summary.regressedFindings++;
      } else {
        summary.persistentFindings++;
      }
      comparisons.push({
        findingId: curr.id,
        title: curr.title,
        category: curr.category,
        severity: curr.severity,
        baselineStatus: "present",
        currentStatus: "present",
        changeType: regressed ? "regressed" : "persistent",
        baselineEvidenceRefs: base.evidenceRefs,
        currentEvidenceRefs: curr.evidenceRefs,
      });
    }
  }

  return comparisons;
}

function compareConsoleErrors(
  baseline: Awaited<ReturnType<typeof loadRunEvidence>>,
  current: Awaited<ReturnType<typeof loadRunEvidence>>,
  summary: MutableSummary
): ConsoleErrorComparison[] {
  // Group and compare console messages
  const baselineGroups = groupConsoleMessages(baseline.consoleMessages);
  const currentGroups = groupConsoleMessages(current.consoleMessages);

  const results: ConsoleErrorComparison[] = [];
  const allKeys = new Set([...baselineGroups.keys(), ...currentGroups.keys()]);

  for (const key of allKeys) {
    const base = baselineGroups.get(key);
    const curr = currentGroups.get(key);

    if (base && !curr) {
      results.push({ groupId: key, normalizedMessage: base.normalizedMessage, baselineCount: base.count, currentCount: 0, change: "resolved" });
      summary.resolvedFindings++;
    } else if (!base && curr) {
      results.push({ groupId: key, normalizedMessage: curr.normalizedMessage, baselineCount: 0, currentCount: curr.count, change: "new" });
      summary.newConsoleErrors++;
    } else if (base && curr) {
      const change = curr.count > base.count ? "increased" : curr.count < base.count ? "decreased" : "unchanged";
      if (change !== "unchanged") {
        if (change === "increased") summary.newConsoleErrors++;
        else summary.resolvedFindings++;
      }
      results.push({ groupId: key, normalizedMessage: curr.normalizedMessage, baselineCount: base.count, currentCount: curr.count, change });
    }
  }

  return results;
}

function groupConsoleMessages(messages: any[]): Map<string, { normalizedMessage: string; count: number }> {
  const groups = new Map<string, { normalizedMessage: string; count: number }>();

  for (const msg of messages) {
    const normalized = normalizeMessage(msg.text);
    const key = `${msg.type}|${normalized}`;
    const existing = groups.get(key) ?? { normalizedMessage: normalized, count: 0 };
    existing.count++;
    groups.set(key, existing);
  }

  return groups;
}

function normalizeMessage(text: string): string {
  return text
    .replace(/\b\d+\b/g, "N")
    .replace(/\b[0-9a-f]{8,}\b/gi, "HEX")
    .replace(/https?:\/\/[^\s]+/g, "URL")
    .replace(/\b\w+@\w+\.\w+\b/g, "EMAIL")
    .trim();
}

function compareExceptions(
  baseline: Awaited<ReturnType<typeof loadRunEvidence>>,
  current: Awaited<ReturnType<typeof loadRunEvidence>>,
  summary: MutableSummary
): ExceptionComparison[] {
  const baselineGroups = groupExceptions(baseline.exceptions);
  const currentGroups = groupExceptions(current.exceptions);

  const results: ExceptionComparison[] = [];
  const allKeys = new Set([...baselineGroups.keys(), ...currentGroups.keys()]);

  for (const key of allKeys) {
    const base = baselineGroups.get(key);
    const curr = currentGroups.get(key);

    if (base && !curr) {
      results.push({ groupId: key, normalizedDescription: base.normalizedDescription, baselineCount: base.count, currentCount: 0, change: "resolved" });
    } else if (!base && curr) {
      results.push({ groupId: key, normalizedDescription: curr.normalizedDescription, baselineCount: 0, currentCount: curr.count, change: "new" });
      summary.newExceptions++;
    } else if (base && curr) {
      const change = curr.count > base.count ? "increased" : curr.count < base.count ? "decreased" : "unchanged";
      if (change === "increased") summary.newExceptions++;
      results.push({ groupId: key, normalizedDescription: curr.normalizedDescription, baselineCount: base.count, currentCount: curr.count, change });
    }
  }

  return results;
}

function groupExceptions(exceptions: any[]): Map<string, { normalizedDescription: string; count: number }> {
  const groups = new Map<string, { normalizedDescription: string; count: number }>();

  for (const exc of exceptions) {
    const normalized = exc.description.replace(/\b\d+\b/g, "N").replace(/https?:\/\/[^\s]+/g, "URL");
    const stack = exc.stackTrace ? normalizeStack(exc.stackTrace) : "no-stack";
    const key = `${normalized}|${stack}`;
    const existing = groups.get(key) ?? { normalizedDescription: normalized, count: 0 };
    existing.count++;
    groups.set(key, existing);
  }

  return groups;
}

function normalizeStack(stack: string): string {
  return stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .map((line) =>
      line
        .replace(/\b\d+:\d+\b/g, "LINE:COL")
        .replace(/https?:\/\/[^\s]+/g, "URL")
        .replace(/\b\w+\.\w+\b/g, "FILE")
    )
    .slice(0, 5)
    .join(" | ");
}

function compareNetworkRequests(
  baseline: Awaited<ReturnType<typeof loadRunEvidence>>,
  current: Awaited<ReturnType<typeof loadRunEvidence>>,
  summary: MutableSummary
): NetworkComparison[] {
  const baselineReqs = new Map(baseline.networkRequests.map((r) => [r.requestId, r]));
  const currentReqs = new Map(current.networkRequests.map((r) => [r.requestId, r]));

  const results: NetworkComparison[] = [];
  const allIds = new Set([...baselineReqs.keys(), ...currentReqs.keys()]);

  for (const id of allIds) {
    const base = baselineReqs.get(id);
    const curr = currentReqs.get(id);

    if (base && !curr) {
      results.push({ requestId: id, url: base.request.url, method: base.request.method, baselineStatus: base.response?.status ?? "failed", currentStatus: "absent", change: "resolved" });
    } else if (!base && curr) {
      results.push({ requestId: id, url: curr.request.url, method: curr.request.method, baselineStatus: "absent", currentStatus: curr.response?.status ?? "failed", change: "new" });
      if (curr.failure) summary.newNetworkFailures++;
    } else if (base && curr) {
      const baseStatus = base.response?.status ?? "failed";
      const currStatus = curr.response?.status ?? "failed";
      if (baseStatus !== currStatus) {
        results.push({ requestId: id, url: curr.request.url, method: curr.request.method, baselineStatus: baseStatus, currentStatus: currStatus, change: "status-changed" });
        if (curr.failure && !base.failure) summary.newNetworkFailures++;
      }
    }
  }

  return results;
}

async function compareScreenshots(
  baseline: Awaited<ReturnType<typeof loadRunEvidence>>,
  current: Awaited<ReturnType<typeof loadRunEvidence>>,
  _outputDir: string
): Promise<ScreenshotComparison[]> {
  const baseByKey = new Map(baseline.screenshots.map((s) => [s.evidenceId, s]));
  const currByKey = new Map(current.screenshots.map((s) => [s.evidenceId, s]));
  const allIds = new Set([...baseByKey.keys(), ...currByKey.keys()]);
  const comparisons: ScreenshotComparison[] = [];

  for (const evidenceId of allIds) {
    const base = baseByKey.get(evidenceId);
    const curr = currByKey.get(evidenceId);

    if (!base && curr) {
      comparisons.push({ evidenceId, currentPath: curr.filePath, status: "new" });
    } else if (base && !curr) {
      comparisons.push({ evidenceId, baselinePath: base.filePath, status: "missing-current" });
    } else if (base && curr) {
      try {
        const [baseBuf, currBuf] = await Promise.all([readFile(base.filePath), readFile(curr.filePath)]);
        const diff = comparePngScreenshots(baseBuf, currBuf);
        comparisons.push({
          evidenceId,
          baselinePath: base.filePath,
          currentPath: curr.filePath,
          percentDifference: Number((diff.changedRatio * 100).toFixed(4)),
          thresholdExceeded: diff.changed,
          status: diff.changed ? "changed" : "unchanged",
        });
      } catch {
        comparisons.push({
          evidenceId,
          baselinePath: base.filePath,
          currentPath: curr.filePath,
          status: base.sha256 === curr.sha256 ? "unchanged" : "changed",
        });
      }
    }
  }

  return comparisons;
}