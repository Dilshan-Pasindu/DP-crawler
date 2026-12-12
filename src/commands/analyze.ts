/**
 * Analyze Command
 * Re-runs Level 1/2 analysis on saved evidence
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRunEvidence } from "../evidence/store.js";
import { runLevel1Analysis } from "../brain/analysis/level1/index.js";
import { analysisFindingToFinding, consolidateFindings } from "../brain/diagnosis.js";
import { DeterministicEnrichmentProvider } from "../enrichment/deterministic.js";
import { OpenAICompatibleEnrichmentProvider } from "../enrichment/external.js";
import { OpenRouterFreeEnrichmentProvider } from "../enrichment/openrouter-free.js";
import type { EnrichedReport } from "../enrichment/types.js";
import type { AnalysisResult } from "../brain/analysis/level1/types.js";
import type { CrawlReport } from "../model/index.js";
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

      const findings = consolidateFindings(baseLevel1.findings.map((finding) => analysisFindingToFinding(
        finding, evidence.manifest.target.id, evidence.manifest.target.entryPoint,
      )));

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

      const keyEnvVar = process.env.OPENAI_API_KEY ? "OPENAI_API_KEY"
        : process.env.DP_CRAWLER_LLM_API_KEY ? "DP_CRAWLER_LLM_API_KEY"
          : process.env.OPENROUTER_API_KEY ? "OPENROUTER_API_KEY" : undefined;
      try {
        const provider = keyEnvVar === "OPENROUTER_API_KEY"
          ? new OpenRouterFreeEnrichmentProvider()
          : keyEnvVar
          ? new OpenAICompatibleEnrichmentProvider({ apiKeyEnvVar: keyEnvVar,
            ...(process.env.DPCRAWL_LLM_ENDPOINT ? { endpoint: process.env.DPCRAWL_LLM_ENDPOINT } : {}) })
          : new DeterministicEnrichmentProvider();
        const enriched = await provider.enrich(syntheticReport);
        level2Result = {
          status: keyEnvVar ? "completed" : "deterministic-fallback",
          message: keyEnvVar
            ? "Level 2 advisory enrichment completed with the external provider."
            : "Level 2 deterministic advisory completed (no external key configured).",
          enriched,
        };
      } catch (error) {
        level2Result = { status: "failed", message: `Level 2 advisory failed: ${error instanceof Error ? error.message : String(error)}` };
      }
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
