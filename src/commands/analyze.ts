/**
 * Analyze Command
 * Re-runs Level 1/2 analysis on saved evidence
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRunEvidence } from "../evidence/store.js";
import { runLevel1Analysis } from "../brain/analysis/level1/index.js";
import { DeterministicEnrichmentProvider } from "../enrichment/deterministic.js";
import { OpenAICompatibleEnrichmentProvider } from "../enrichment/external.js";
import type { EnrichedReport } from "../enrichment/types.js";
import type { AnalysisResult } from "../brain/analysis/level1/types.js";
import type { CrawlReport, Finding } from "../model/index.js";
import type { ActionContext, NormalizedEvent, ConsoleMessageEvidence, ExceptionEvidence, NetworkRequestEvidence } from "../evidence/types.js";

export interface AnalyzeResult {
  readonly ok: boolean;
  readonly outputDir: string;
  readonly level1?: AnalysisResult;
  readonly level2?: { readonly status: string; readonly message: string; readonly enriched?: EnrichedReport };
  readonly errors: readonly string[];
}

export async function runAnalyzeCommand(
  runDir: string,
  outputDir: string,
  levels: readonly ("level1" | "level2")[] = ["level1"]
): Promise<AnalyzeResult> {
  const errors: string[] = [];

  try {
    const evidence = await loadRunEvidence(runDir);
    await mkdir(outputDir, { recursive: true });

    // Convert loaded evidence to required types
    const actionContexts = evidence.actions as ActionContext[];
    const normalizedEvents = evidence.normalizedEvents as NormalizedEvent[];
    const consoleMessages = evidence.consoleMessages as ConsoleMessageEvidence[];
    const exceptions = evidence.exceptions as ExceptionEvidence[];
    const networkRequests = evidence.networkRequests as NetworkRequestEvidence[];

    const runContext = {
      runId: evidence.manifest.runId,
      targetId: evidence.manifest.target.id,
      configHash: evidence.manifest.configHash,
      profile: evidence.manifest.target.id,
      startedAt: evidence.manifest.startedAt,
      finishedAt: evidence.manifest.finishedAt ?? new Date().toISOString(),
    };

    let level1Result: AnalysisResult | undefined;
    let level2Result: { status: string; message: string; enriched?: EnrichedReport } | undefined;

    if (levels.includes("level1")) {
      level1Result = await runLevel1Analysis(
        normalizedEvents,
        actionContexts,
        consoleMessages,
        exceptions,
        networkRequests,
        runContext
      );

      // Save Level 1 findings
      await writeFile(
        path.join(outputDir, "findings.level1.json"),
        JSON.stringify(level1Result, null, 2),
        "utf8"
      );
    }

    if (levels.includes("level2")) {
      const baseLevel1 =
        level1Result ??
        (await runLevel1Analysis(
          normalizedEvents,
          actionContexts,
          consoleMessages,
          exceptions,
          networkRequests,
          runContext
        ));

      const findings: Finding[] = baseLevel1.findings.map((f, index) => ({
        id: `level1_${f.ruleId}_${index}`,
        category: f.category,
        severity: f.severity,
        status: "NEW",
        targetId: evidence.manifest.target.id,
        elementKey: f.relatedActionIds[0] ?? "run-level",
        elementName: f.title,
        elementRole: "application",
        identityConfidence: "MEDIUM",
        outcome: "FAIL",
        reproductionPath: f.relatedActionIds,
        errorSummary: f.description,
        attributionConfidence: f.confidence === "high" ? "HIGH" : f.confidence === "medium" ? "MEDIUM" : "LOW",
        confirmed: f.confidence === "high",
        evidenceRefs: f.evidenceRefs,
        limitations: f.limitations,
        signature: {
          category: f.category,
          elementKey: f.relatedActionIds[0] ?? "run-level",
          targetId: evidence.manifest.target.id,
          pageContext: evidence.manifest.target.entryPoint,
          errorClassification: f.ruleId,
          normalizedErrorMessage: f.title,
          interactionContext: "reconstructed",
        },
      }));

      const syntheticReport: CrawlReport = {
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
          discovered: actionContexts.length,
          tested: actionContexts.length,
          blocked: 0,
          notTested: 0,
          failed: findings.length,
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
          runId: runContext.runId,
          startedAt: runContext.startedAt,
          finishedAt: runContext.finishedAt,
          durationMs: Math.max(0, Date.parse(runContext.finishedAt) - Date.parse(runContext.startedAt)) || 0,
        },
      };

      const hasExternalKey = Boolean(process.env.OPENAI_API_KEY || process.env.DP_CRAWLER_LLM_API_KEY);
      const provider = hasExternalKey
        ? new OpenAICompatibleEnrichmentProvider({})
        : new DeterministicEnrichmentProvider();

      const enriched = await provider.enrich(syntheticReport);
      level2Result = {
        status: hasExternalKey ? "completed" : "deterministic-fallback",
        message: hasExternalKey
          ? "Level 2 enrichment completed with OpenAICompatibleEnrichmentProvider"
          : "Level 2 enrichment completed with DeterministicEnrichmentProvider (no external LLM key configured)",
        enriched,
      };
      await writeFile(
        path.join(outputDir, "findings.level2.json"),
        JSON.stringify(level2Result, null, 2),
        "utf8"
      );
    }

    const result: AnalyzeResult = {
      ok: true,
      outputDir,
      errors,
      ...(level1Result !== undefined ? { level1: level1Result } : {}),
      ...(level2Result !== undefined ? { level2: level2Result } : {}),
    };
    return result;
  } catch (err) {
    errors.push(`Analysis failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, outputDir, errors };
  }
}