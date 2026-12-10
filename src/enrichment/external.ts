import { z } from "zod";
import { redactCrawlReport, redactText } from "../brain/redact.js";
import type { CrawlReport } from "../model/index.js";
import type { EnrichedReport, EnrichmentProvider, EnrichmentProviderKind } from "./types.js";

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
      rootCauseTheme: z.string().trim().min(1).max(2000),
      remediationHint: z.string().trim().min(1).max(2000),
      reproSummary: z.string().trim().min(1).max(2000),
      evidenceRefs: z.array(z.string().min(1)).max(4).optional(),
    }),
  ).max(50),
});

const SAFE_SEVERITIES = new Set(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"]);
const SAFE_CATEGORIES = new Set([
  "application-error", "process-crash", "flaky-control", "obscured-control", "dead-control",
  "restore-failure", "console-error", "http-error", "navigation-failure", "network-failure",
  "repeated-failure", "capability-failure", "javascript-exception", "visual-regression",
]);
const SAFE_OUTCOMES = new Set(["PASS", "FAIL", "BLOCKED", "FLAKY", "OBSCURED", "DEAD", "RESTORE_FAILED", "NOT_TESTED", "SKIPPED"]);
const SAFE_CLASSES = new Set(["application", "automation", "environment", "inconclusive"]);
const SAFE_CERTAINTIES = new Set(["observed", "likely", "hypothesis"]);

async function readBounded(response: Response, maxBytes: number): Promise<string> {
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("External enrichment response exceeds the size limit.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("External enrichment response exceeds the size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Optional external OpenAI-compatible post-crawl enrichment provider.
 * Sends strictly redacted finding summaries and fails closed when credentials are absent.
 */
export class OpenAICompatibleEnrichmentProvider implements EnrichmentProvider {
  readonly kind: EnrichmentProviderKind = "openai-compatible";
  readonly model: string;
  private readonly endpoint: string;
  private readonly apiKeyEnvVar: string;
  private readonly maxEvidenceBytes: number;
  private readonly timeoutSeconds: number;

  constructor(options?: {
    readonly endpoint?: string;
    readonly model?: string;
    readonly apiKeyEnvVar?: string;
    readonly maxEvidenceBytes?: number;
    readonly timeoutSeconds?: number;
  }) {
    this.endpoint = options?.endpoint ?? "https://api.openai.com/v1/chat/completions";
    const endpoint = new URL(this.endpoint);
    if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) {
      throw new Error("External enrichment endpoint must use HTTPS or loopback HTTP.");
    }
    this.model = options?.model ?? "gpt-4o-mini";
    this.apiKeyEnvVar = options?.apiKeyEnvVar ?? "OPENAI_API_KEY";
    this.maxEvidenceBytes = options?.maxEvidenceBytes ?? 200_000;
    this.timeoutSeconds = options?.timeoutSeconds ?? 60;
    if (!Number.isInteger(this.maxEvidenceBytes) || this.maxEvidenceBytes < 512 || this.maxEvidenceBytes > 1_000_000 ||
        !Number.isInteger(this.timeoutSeconds) || this.timeoutSeconds < 1 || this.timeoutSeconds > 120) {
      throw new Error("External enrichment limits are outside the supported range.");
    }
  }

  async enrich(report: CrawlReport): Promise<EnrichedReport> {
    const apiKey = process.env[this.apiKeyEnvVar];
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new Error(
        `External AI enrichment requires environment variable "${this.apiKeyEnvVar}" to be set.`,
      );
    }

    const safeReport = redactCrawlReport(report);
    // Independently supplied reports may contain secrets that pattern redaction cannot recognize.
    // Only closed-set classification values and generated aliases may cross the provider boundary.
    const findingAliases = new Map<string, (typeof safeReport.findings)[number]>();
    const evidenceAliases = new Map<string, Map<string, string>>();
    const compactFindings: Record<string, unknown>[] = [];
    if (safeReport.findings.length > 50) throw new Error("External evidence package exceeds the 50-finding limit.");
    for (const finding of safeReport.findings) {
      if (!SAFE_SEVERITIES.has(finding.severity) || !SAFE_CATEGORIES.has(finding.category)) {
        throw new Error("External evidence package contains an unsupported classification.");
      }
      const findingId = `F${findingAliases.size + 1}`;
      const refs = new Map<string, string>();
      for (const ref of [...new Set([...(finding.evidenceRefs ?? []), ...(finding.evidenceRef ? [finding.evidenceRef] : [])])].slice(0, 4)) {
        refs.set(`E${refs.size + 1}`, ref);
      }
      const candidate = {
        findingId, severity: finding.severity, category: finding.category,
        ...(SAFE_OUTCOMES.has(finding.outcome) ? { outcome: finding.outcome } : {}),
        ...(finding.diagnosis && SAFE_CLASSES.has(finding.diagnosis.failureClass) ? { failureClass: finding.diagnosis.failureClass } : {}),
        ...(finding.diagnosis && SAFE_CERTAINTIES.has(finding.diagnosis.certainty) ? { certainty: finding.diagnosis.certainty } : {}),
        evidence: [...refs.keys()].map((ref) => ({ ref, type: "recorded-evidence" })),
      };
      if (new TextEncoder().encode(JSON.stringify({ findings: [...compactFindings, candidate] })).byteLength > this.maxEvidenceBytes) {
        throw new Error("External evidence package exceeds the configured byte limit.");
      }
      findingAliases.set(findingId, finding);
      evidenceAliases.set(findingId, refs);
      compactFindings.push(candidate);
    }
    if (safeReport.findings.length > 0 && compactFindings.length === 0) {
      throw new Error("No finding fits within the external evidence package limit.");
    }

    const res = await fetch(this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutSeconds * 1000),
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
              "Return JSON { enrichments: [{ findingId, rootCauseTheme, remediationHint, reproSummary, evidenceRefs? }] }. Use only supplied finding and evidence aliases. Explanations are advisory hypotheses; never change severity or invent evidence.",
          },
          {
            role: "user",
            content: JSON.stringify({ findings: compactFindings }),
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`External enrichment request failed with HTTP ${res.status}`);
    }

    const outer = ExternalResponseSchema.parse(JSON.parse(await readBounded(res, Math.min(this.maxEvidenceBytes, 256_000))));
    const content = outer.choices[0]?.message.content ?? "{}";
    const parsed = ParsedEnrichmentPayloadSchema.parse(JSON.parse(content));

    const seen = new Set<string>();
    const enrichments = parsed.enrichments
      .map((e) => {
        const orig = findingAliases.get(e.findingId);
        if (!orig || seen.has(e.findingId)) throw new Error(`External enrichment returned an unsupported or duplicate finding reference: ${e.findingId}`);
        seen.add(e.findingId);
        const supportingEvidenceRefs = (e.evidenceRefs ?? []).map((alias) => {
          const ref = evidenceAliases.get(e.findingId)?.get(alias);
          if (!ref) throw new Error(`External enrichment returned an unsupported evidence reference: ${alias}`);
          return ref;
        });
        return {
          findingId: orig.id,
          severity: orig.severity,
          category: orig.category,
          clusterKey: orig.category,
          rootCauseTheme: redactText(e.rootCauseTheme),
          remediationHint: redactText(e.remediationHint),
          reproSummary: redactText(e.reproSummary),
          supportingEvidenceRefs,
        };
      });
    if (enrichments.length !== findingAliases.size) {
      throw new Error("External enrichment returned an incomplete finding set.");
    }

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
