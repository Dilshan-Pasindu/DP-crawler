import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { redactText } from "../brain/redact.js";
import type { CrawlReport } from "../model/index.js";
import type { TargetEvidenceConfig } from "../model/target.js";
import { DeterministicEnrichmentProvider } from "./deterministic.js";
import { OpenAICompatibleEnrichmentProvider } from "./external.js";
import { OpenRouterFreeEnrichmentProvider, OPENROUTER_FREE_ENDPOINT } from "./openrouter-free.js";
import { renderEnrichedMarkdown } from "./render.js";
import type { EnrichmentProvider } from "./types.js";

export interface Level2RunStatus {
  readonly status: "completed" | "failed" | "skipped";
  readonly provider: string;
  readonly message: string;
  readonly advisoryOnly: true;
  readonly enrichedCount: number;
  readonly limitations: readonly string[];
}

/** Persist advisory output separately so provider failure never changes the Level 1 report. */
export async function runConfiguredEnrichment(options: {
  readonly report: CrawlReport;
  readonly outputDir: string;
  readonly config: NonNullable<NonNullable<TargetEvidenceConfig["analysis"]>["level2"]>;
  readonly provider?: EnrichmentProvider;
}): Promise<Level2RunStatus> {
  const { report, outputDir, config } = options;
  const limitations: string[] = [];
  if (config.sendScreenshots || config.sendDomSnapshots || config.sendNetworkBodies) {
    limitations.push("Raw screenshot, DOM, and network-body sharing is unsupported; only bounded typed evidence metadata is sent.");
  }
  let status: Level2RunStatus;
  try {
    await mkdir(outputDir, { recursive: true });
    if (report.findings.length === 0) {
      status = { status: "skipped", provider: config.provider, message: "No Level 1 findings require enrichment.", advisoryOnly: true, enrichedCount: 0, limitations };
    } else {
      const keyEnvVar = config.apiKeyEnvVar ?? (config.provider === "openrouter-free" ? "OPENROUTER_API_KEY" :
        process.env.OPENAI_API_KEY ? "OPENAI_API_KEY" : process.env.DP_CRAWLER_LLM_API_KEY ? "DP_CRAWLER_LLM_API_KEY" : "OPENAI_API_KEY");
      if (config.provider === "openrouter-free" && config.endpoint && config.endpoint !== OPENROUTER_FREE_ENDPOINT) {
        throw new Error("OpenRouter free provider uses only the official OpenRouter endpoint.");
      }
      if (config.provider === "openrouter-free" && config.apiKeyEnvVar && config.apiKeyEnvVar !== "OPENROUTER_API_KEY") {
        throw new Error("OpenRouter free provider requires OPENROUTER_API_KEY.");
      }
      const provider = options.provider ?? (config.provider === "deterministic"
        ? new DeterministicEnrichmentProvider()
        : config.provider === "openrouter-free"
          ? new OpenRouterFreeEnrichmentProvider({
            model: config.model,
            maxEvidenceBytes: config.maxEvidenceBytes, timeoutSeconds: config.timeoutSeconds,
          })
        : new OpenAICompatibleEnrichmentProvider({
          model: config.model,
          ...(config.endpoint ? { endpoint: config.endpoint } :
            process.env.DPCRAWL_LLM_ENDPOINT ? { endpoint: process.env.DPCRAWL_LLM_ENDPOINT } : {}),
          apiKeyEnvVar: keyEnvVar,
          maxEvidenceBytes: config.maxEvidenceBytes,
          timeoutSeconds: config.timeoutSeconds,
        }));
      if (provider.kind !== config.provider) throw new Error("Configured Level 2 provider does not match the execution provider.");
      const enriched = await provider.enrich(report);
      const findings = new Map(report.findings.map((finding) => [finding.id, finding]));
      const seen = new Set<string>();
      if (!enriched.advisoryOnly || enriched.provider !== provider.kind ||
          enriched.enrichments.length !== report.findings.length ||
          enriched.authoritativeReportRef.totalFindings !== report.findings.length ||
          enriched.authoritativeReportRef.runId !== report.operational.runId ||
          enriched.authoritativeReportRef.targetId !== report.targetId ||
          enriched.authoritativeReportRef.configHash !== report.configHash ||
          enriched.clusters.some((cluster) => cluster.findingIds.some((id) => !findings.has(id))) ||
          enriched.enrichments.some((item) => {
            const finding = findings.get(item.findingId);
            if (!finding || seen.has(item.findingId)) return true;
            seen.add(item.findingId);
            const references = new Set([finding.evidenceRef, ...(finding.evidenceRefs ?? [])].filter(Boolean));
            return item.severity !== finding.severity || item.category !== finding.category ||
              (item.supportingEvidenceRefs ?? []).some((ref) => !references.has(ref));
          })) {
        throw new Error("Level 2 provider returned references that do not match the authoritative report.");
      }
      await Promise.all([
        writeFile(path.join(outputDir, "report.enriched.json"), `${JSON.stringify(enriched, null, 2)}\n`, "utf8"),
        writeFile(path.join(outputDir, "bugs.enriched.md"), renderEnrichedMarkdown(enriched), "utf8"),
      ]);
      status = { status: "completed", provider: provider.kind,
        message: `${provider.kind === "deterministic" ? "Deterministic advisory" :
          provider.kind === "openrouter-free" ? "OpenRouter free advisory" : "External advisory"} enrichment completed.`,
        advisoryOnly: true, enrichedCount: enriched.enrichments.length, limitations };
    }
  } catch (error) {
    await Promise.all(["report.enriched.json", "bugs.enriched.md"].map((name) =>
      rm(path.join(outputDir, name), { force: true })));
    status = { status: "failed", provider: config.provider,
      message: redactText(error instanceof Error ? error.message : String(error)),
      advisoryOnly: true, enrichedCount: 0, limitations };
  }
  await writeFile(path.join(outputDir, "report.enrichment-status.json"), `${JSON.stringify(status, null, 2)}\n`, "utf8");
  return status;
}
