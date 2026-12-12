import type { CrawlReport, FindingCategory, FindingSeverity } from "../model/index.js";

export type EnrichmentProviderKind = "deterministic" | "openai-compatible" | "openrouter-free";

export interface EnrichedFindingSummary {
  readonly findingId: string;
  readonly severity: FindingSeverity;
  readonly category: FindingCategory;
  readonly clusterKey: string;
  readonly rootCauseTheme: string;
  readonly remediationHint: string;
  readonly reproSummary: string;
  readonly supportingEvidenceRefs?: readonly string[];
}

export interface EnrichmentCluster {
  readonly clusterKey: string;
  readonly category: FindingCategory;
  readonly theme: string;
  readonly findingIds: readonly string[];
}

export interface EnrichedReport {
  readonly schemaVersion: "1.0.0";
  readonly provider: EnrichmentProviderKind;
  readonly model: string;
  readonly advisoryOnly: true;
  readonly authoritativeReportRef: {
    readonly targetId: string;
    readonly runId: string;
    readonly configHash: string;
    readonly totalFindings: number;
  };
  readonly clusters: readonly EnrichmentCluster[];
  readonly enrichments: readonly EnrichedFindingSummary[];
}

export interface EnrichmentProvider {
  readonly kind: EnrichmentProviderKind;
  readonly model: string;
  enrich(redactedReport: CrawlReport): Promise<EnrichedReport>;
}
