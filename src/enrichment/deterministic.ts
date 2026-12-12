import { redactCrawlReport, redactText } from "../brain/redact.js";
import type { CrawlReport, Finding, FindingCategory } from "../model/index.js";
import type {
  EnrichedFindingSummary,
  EnrichedReport,
  EnrichmentCluster,
  EnrichmentProvider,
} from "./types.js";

function remediationForCategory(category: FindingCategory, confirmed: boolean): string {
  switch (category) {
    case "process-crash":
      return "Inspect target/helper crash dumps, native exception traces, and null/resource-lifetime guards around this interaction.";
    case "application-error":
      return confirmed
        ? "Reproduced deterministically: trace server/runtime error logs correlated with the clicked control and fix uncaught error handling."
        : "Unconfirmed error signal during interaction window: verify async error boundaries and server logs.";
    case "obscured-control":
      return "Check overlapping sticky headers, open modal backdrops, or z-index/hit-test layers obstructing pointer or accessibility coordinates.";
    case "dead-control":
      return "Verify event handler / command binding or accessible state updates; remove or disable non-functional interactive elements.";
    case "flaky-control":
      return "Stabilize async timing, focus retention, or dynamic DOM/AX re-rendering between initial attempt and confirmation pass.";
    case "restore-failure":
      return "Review post-interaction cleanup/reset hooks or external session state transitions so subsequent crawl steps remain isolated.";
    case "console-error":
    case "http-error":
    case "navigation-failure":
    case "network-failure":
    case "repeated-failure":
    case "capability-failure":
    case "javascript-exception":
      return "Review error details and correlate with interaction context for root cause analysis.";
    default:
      return "No specific remediation guidance available for this finding category.";
  }
}

function summarizeFinding(finding: Finding): EnrichedFindingSummary {
  const clusterKey = `${finding.category}:${finding.signature.errorClassification}:${finding.signature.pageContext}`;
  const theme = `${finding.category} (${finding.signature.errorClassification}) on ${finding.signature.pageContext}`;
  return {
    findingId: finding.id,
    severity: finding.severity,
    category: finding.category,
    clusterKey: redactText(clusterKey),
    rootCauseTheme: redactText(theme),
    remediationHint: redactText(remediationForCategory(finding.category, finding.confirmed)),
    reproSummary: redactText(
      `${finding.reproductionPath.join(" -> ")} -> ${finding.signature.interactionContext} => ${finding.outcome}`,
    ),
  };
}

/**
 * Offline, deterministic post-crawl enrichment provider.
 * Clusters findings and attaches advisory remediation metadata without modifying authoritative verdicts.
 */
export class DeterministicEnrichmentProvider implements EnrichmentProvider {
  readonly kind = "deterministic" as const;
  readonly model = "rule-cluster-v1";

  async enrich(report: CrawlReport): Promise<EnrichedReport> {
    const safeReport = redactCrawlReport(report);
    const enrichments = safeReport.findings.map(summarizeFinding);

    const clusterMap = new Map<
      string,
      { category: FindingCategory; theme: string; findingIds: string[] }
    >();
    for (const item of enrichments) {
      const existing = clusterMap.get(item.clusterKey);
      if (existing !== undefined) {
        existing.findingIds.push(item.findingId);
      } else {
        clusterMap.set(item.clusterKey, {
          category: item.category,
          theme: item.rootCauseTheme,
          findingIds: [item.findingId],
        });
      }
    }

    const clusters: EnrichmentCluster[] = [...clusterMap.entries()].map(([clusterKey, entry]) => ({
      clusterKey,
      category: entry.category,
      theme: entry.theme,
      findingIds: entry.findingIds,
    }));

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
      clusters,
      enrichments,
    };
  }
}
