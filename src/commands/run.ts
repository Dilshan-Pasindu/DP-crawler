import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AdapterRegistry } from "../adapters/registry.js";
import { type BaselineFile } from "../brain/baseline.js";
import { runCrawl } from "../brain/crawler.js";
import { renderHtmlReport } from "../brain/report/html.js";
import { renderJsonReport } from "../brain/report/json.js";
import { runConfiguredEnrichment } from "../enrichment/orchestrator.js";
import { renderMarkdownReport } from "../brain/report/markdown.js";
import { getProfile, hashConfig, loadConfigFile, profileToTargetDescriptor } from "../config.js";
import { analyzeGitImpact, type GitImpactOptions } from "../dashboard/server/git-impact.js";
import type { CrawlReport, FeatureScopeConfig } from "../model/index.js";

export type FailOnPolicy = "none" | "new" | "any" | "high" | "critical";

export function evaluateFailOnPolicy(
  report: CrawlReport,
  policy: FailOnPolicy = "none",
): { readonly failed: boolean; readonly matchedCount: number; readonly reason?: string } {
  if (policy === "none") {
    return { failed: false, matchedCount: 0 };
  }

  const activeFindings = report.findings.filter((f) => f.status !== "FIXED_CANDIDATE");
  let matched = activeFindings;
  if (policy === "new") {
    matched = activeFindings.filter((f) => f.status === "NEW" || f.status === "REVIEW_REQUIRED");
  } else if (policy === "high") {
    matched = activeFindings.filter((f) => f.severity === "HIGH" || f.severity === "CRITICAL");
  } else if (policy === "critical") {
    matched = activeFindings.filter((f) => f.severity === "CRITICAL");
  }

  if (matched.length > 0) {
    return {
      failed: true,
      matchedCount: matched.length,
      reason: `${matched.length} finding(s) matched --fail-on=${policy}`,
    };
  }
  return { failed: false, matchedCount: 0 };
}

/**
 * Executes a controlled crawl (`dpcrawl run`) and writes report.json, report.html, and bugs.md.
 */
export async function runCrawlCommand(params: {
  readonly configPath: string;
  readonly profileName: string;
  readonly registry: AdapterRegistry;
  readonly outputDirOverride?: string;
  readonly featureScope?: FeatureScopeConfig;
  readonly gitDiff?: GitImpactOptions;
  readonly headed?: boolean;
}): Promise<{
  readonly report: CrawlReport;
  readonly outputDir: string;
  readonly resolvedFeatureScope?: FeatureScopeConfig;
}> {
  const config = await loadConfigFile(params.configPath);
  const profile = getProfile(config, params.profileName);
  const baseTarget = profileToTargetDescriptor(params.profileName, profile);
  const outputDir = params.outputDirOverride ?? profile.evidence.outputDir;
  const target = {
    ...baseTarget,
    ...(params.headed !== undefined ? { headless: !params.headed } : {}),
    ...(params.outputDirOverride !== undefined
      ? {
          evidence: {
            ...baseTarget.evidence,
            outputDir,
            screenshots: baseTarget.evidence?.screenshots ?? true,
            screenshotMasks: baseTarget.evidence?.screenshotMasks ?? [],
            trace: baseTarget.evidence?.trace ?? "off",
          },
        }
      : {}),
  };
  const adapter = params.registry.require(target.adapter);

  let baseline: BaselineFile | undefined;
  if (profile.baselinePath !== undefined) {
    const rawBaseline = await readFile(profile.baselinePath, "utf8");
    try {
      baseline = JSON.parse(rawBaseline) as BaselineFile;
    } catch (err) {
      throw new Error(
        `Invalid baseline JSON at "${profile.baselinePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  let resolvedFeatureScope: FeatureScopeConfig | undefined = params.featureScope;
  if (params.gitDiff !== undefined) {
    const impact = await analyzeGitImpact(params.gitDiff);
    const mergedInclude = Array.from(
      new Set([
        ...(impact.suggestedFeatureScope.includePaths ?? []),
        ...(params.featureScope?.includePaths ?? []),
      ]),
    );
    const mergedExclude = Array.from(
      new Set([
        ...(impact.suggestedFeatureScope.excludePaths ?? []),
        ...(params.featureScope?.excludePaths ?? []),
      ]),
    );
    resolvedFeatureScope = {
      featureLabel: params.featureScope?.featureLabel ?? impact.suggestedFeatureScope.featureLabel,
      ...(mergedInclude.length > 0 ? { includePaths: mergedInclude } : {}),
      ...(mergedExclude.length > 0 ? { excludePaths: mergedExclude } : {}),
    };
  }

  const report = await runCrawl({
    adapter,
    target,
    profile: params.profileName,
    configHash: hashConfig(profile),
    limits: profile.limits,
    confirmationMode: profile.confirmation,
    ...(baseline !== undefined ? { baseline } : {}),
    ...(resolvedFeatureScope !== undefined ? { featureScope: resolvedFeatureScope } : {}),
  });

  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDir, "report.json"), renderJsonReport(report), "utf8"),
    writeFile(path.join(outputDir, "report.html"), renderHtmlReport(report), "utf8"),
    writeFile(path.join(outputDir, "bugs.md"), renderMarkdownReport(report), "utf8"),
    ...(report.diagnostics !== undefined
      ? [writeFile(path.join(outputDir, "diagnostics.json"), JSON.stringify(report.diagnostics, null, 2), "utf8")]
      : []),
  ]);
  const level2 = target.evidence?.analysis?.level2;
  if (level2?.enabled && report.completionStatus !== "RUN_BLOCKED") {
    await runConfiguredEnrichment({ report, outputDir, config: level2 });
  }

  return {
    report,
    outputDir,
    ...(resolvedFeatureScope !== undefined ? { resolvedFeatureScope } : {}),
  };
}
