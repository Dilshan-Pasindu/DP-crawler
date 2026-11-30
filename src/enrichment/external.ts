import { z } from "zod";
import { redactCrawlReport, redactText } from "../brain/redact.js";
import type { CrawlReport } from "../model/index.js";
import type { EnrichedReport, EnrichmentProvider } from "./types.js";

const ExternalResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().min(1),
        }),
      }),
    )
    .min(1),
});

const ParsedEnrichmentPayloadSchema = z.object({
  enrichments: z.array(
    z.object({
      findingId: z.string().min(1),
      rootCauseTheme: z.string().min(1),
      remediationHint: z.string().min(1),
      reproSummary: z.string().min(1),
    }),
  ),
});

/**
 * Optional external OpenAI-compatible post-crawl enrichment provider.
 * Sends strictly redacted finding summaries and fails closed when credentials are absent.
 */
export class OpenAICompatibleEnrichmentProvider implements EnrichmentProvider {
  readonly kind = "openai-compatible" as const;
  readonly model: string;
  private readonly endpoint: string;
  private readonly apiKeyEnvVar: string;

  constructor(options?: {
    readonly endpoint?: string;
    readonly model?: string;
    readonly apiKeyEnvVar?: string;
  }) {
    this.endpoint = options?.endpoint ?? "https://api.openai.com/v1/chat/completions";
    this.model = options?.model ?? "gpt-4o-mini";
    this.apiKeyEnvVar = options?.apiKeyEnvVar ?? "OPENAI_API_KEY";
  }

  async enrich(report: CrawlReport): Promise<EnrichedReport> {
    const apiKey = process.env[this.apiKeyEnvVar];
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new Error(
        `External AI enrichment requires environment variable "${this.apiKeyEnvVar}" to be set.`,
      );
    }

    const safeReport = redactCrawlReport(report);
    const compactFindings = safeReport.findings.map((f) => ({
      findingId: f.id,
      severity: f.severity,
      category: f.category,
      elementName: f.elementName,
      errorSummary: f.errorSummary,
      reproductionPath: f.reproductionPath,
    }));

    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You summarize redacted UI crawler findings into JSON { enrichments: [{ findingId, rootCauseTheme, remediationHint, reproSummary }] }. Never change severities or invent evidence.",
          },
          {
            role: "user",
            content: JSON.stringify({ targetId: safeReport.targetId, findings: compactFindings }),
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`External enrichment request failed with HTTP ${res.status}`);
    }

    const outer = ExternalResponseSchema.parse(await res.json());
    const content = outer.choices[0]?.message.content ?? "{}";
    const parsed = ParsedEnrichmentPayloadSchema.parse(JSON.parse(content));

    const byId = new Map(safeReport.findings.map((f) => [f.id, f]));
    const enrichments = parsed.enrichments
      .filter((e) => byId.has(e.findingId))
      .map((e) => {
        const orig = byId.get(e.findingId)!;
        return {
          findingId: orig.id,
          severity: orig.severity,
          category: orig.category,
          clusterKey: `${orig.category}:${orig.signature.errorClassification}`,
          rootCauseTheme: redactText(e.rootCauseTheme),
          remediationHint: redactText(e.remediationHint),
          reproSummary: redactText(e.reproSummary),
        };
      });

    return {
      schemaVersion: "1.0.0",
      provider: this.kind,
      model: this.model,
      advisoryOnly: true,
      authoritativeReportRef: {
        targetId: safeReport.targetId,
        runId: safeReport.operational.runId,
        configHash: safeReport.configHash,
        totalFindings: safeReport.findings.length,
      },
      clusters: [],
      enrichments,
    };
  }
}
