import { escapeMarkdown } from "../brain/report/markdown.js";
import type { EnrichedReport } from "./types.js";

/**
 * Renders advisory enrichment output as escaped Markdown (`bugs.enriched.md`).
 */
export function renderEnrichedMarkdown(enriched: EnrichedReport): string {
  const header = [
    `# DP Crawler Advisory Enrichment — ${escapeMarkdown(enriched.authoritativeReportRef.targetId)}`,
    "",
    `- **Provider / Model:** ${escapeMarkdown(enriched.provider)} (${escapeMarkdown(enriched.model)})`,
    `- **Run ID:** \`${escapeMarkdown(enriched.authoritativeReportRef.runId)}\``,
    `- **Total Authoritative Findings:** ${enriched.authoritativeReportRef.totalFindings}`,
    `- **Advisory Notice:** Authoritative verdicts, severities, and coverage remain unchanged in \`report.json\`.`,
    "",
  ].join("\n");

  if (enriched.enrichments.length === 0) {
    return `${header}No findings to enrich.\n`;
  }

  const sections = enriched.enrichments.map((item) =>
    [
      `### ${escapeMarkdown(item.findingId)} (${escapeMarkdown(item.severity)} / ${escapeMarkdown(item.category)})`,
      "",
      `- **Root Cause Theme:** ${escapeMarkdown(item.rootCauseTheme)}`,
      `- **Repro Summary:** ${escapeMarkdown(item.reproSummary)}`,
      `- **Remediation Hint:** ${escapeMarkdown(item.remediationHint)}`,
      "",
    ].join("\n"),
  );

  return `${header}${sections.join("\n")}`;
}
