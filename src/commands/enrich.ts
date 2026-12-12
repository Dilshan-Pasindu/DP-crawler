import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeterministicEnrichmentProvider } from "../enrichment/deterministic.js";
import { OpenAICompatibleEnrichmentProvider } from "../enrichment/external.js";
import { OpenRouterFreeEnrichmentProvider } from "../enrichment/openrouter-free.js";
import { renderEnrichedMarkdown } from "../enrichment/render.js";
import type { EnrichedReport, EnrichmentProviderKind } from "../enrichment/types.js";
import type { CrawlReport } from "../model/index.js";

/**
 * Runs optional post-crawl enrichment on an authoritative `report.json`,
 * writing additive `report.enriched.json` and `bugs.enriched.md` outputs without modifying `report.json`.
 */
export async function runEnrichCommand(params: {
  readonly reportPath: string;
  readonly provider?: EnrichmentProviderKind;
  readonly outJsonPath?: string;
  readonly outMarkdownPath?: string;
  readonly endpoint?: string;
  readonly model?: string;
  readonly apiKeyEnvVar?: string;
}): Promise<{
  readonly enriched: EnrichedReport;
  readonly outJsonPath: string;
  readonly outMarkdownPath: string;
}> {
  const raw = await readFile(params.reportPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in report file "${params.reportPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (
    parsed === null ||
    typeof parsed !== "object" ||
    !("findings" in parsed) ||
    !Array.isArray((parsed as { findings?: unknown }).findings) ||
    !("operational" in parsed)
  ) {
    throw new Error(`Invalid CrawlReport in "${params.reportPath}".`);
  }

  const report = parsed as CrawlReport;
  const providerKind = params.provider ?? "deterministic";
  if (providerKind === "openrouter-free" && params.endpoint !== undefined) {
    throw new Error("OpenRouter free provider uses the official endpoint; omit --endpoint.");
  }
  if (providerKind === "openrouter-free" && params.apiKeyEnvVar !== undefined && params.apiKeyEnvVar !== "OPENROUTER_API_KEY") {
    throw new Error("OpenRouter free provider requires OPENROUTER_API_KEY; omit --api-key-env.");
  }
  const provider =
    providerKind === "openai-compatible"
      ? new OpenAICompatibleEnrichmentProvider({
          ...(params.endpoint !== undefined ? { endpoint: params.endpoint } : {}),
          ...(params.model !== undefined ? { model: params.model } : {}),
          ...(params.apiKeyEnvVar !== undefined ? { apiKeyEnvVar: params.apiKeyEnvVar } :
            !process.env.OPENAI_API_KEY && process.env.DP_CRAWLER_LLM_API_KEY
              ? { apiKeyEnvVar: "DP_CRAWLER_LLM_API_KEY" } : {}),
        })
      : providerKind === "openrouter-free"
        ? new OpenRouterFreeEnrichmentProvider({
          ...(params.model !== undefined ? { model: params.model } : {}),
        })
        : new DeterministicEnrichmentProvider();

  const enriched = await provider.enrich(report);
  const reportDir = path.dirname(path.resolve(params.reportPath));
  const outJsonPath = params.outJsonPath ?? path.join(reportDir, "report.enriched.json");
  const outMarkdownPath = params.outMarkdownPath ?? path.join(reportDir, "bugs.enriched.md");

  await mkdir(path.dirname(outJsonPath), { recursive: true });
  await mkdir(path.dirname(outMarkdownPath), { recursive: true });
  await Promise.all([
    writeFile(outJsonPath, `${JSON.stringify(enriched, null, 2)}\n`, "utf8"),
    writeFile(outMarkdownPath, renderEnrichedMarkdown(enriched), "utf8"),
  ]);

  return { enriched, outJsonPath, outMarkdownPath };
}
