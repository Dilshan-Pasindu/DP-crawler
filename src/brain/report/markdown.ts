import type { CrawlReport, Finding } from "../../model/index.js";

/**
 * Escapes untrusted application text before embedding in Markdown.
 */
export function escapeMarkdown(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_{}[\]()#+\-!|])/g, "\\$1");
}

function renderFindingSection(finding: Finding): string {
  const limitations =
    finding.limitations.length > 0
      ? finding.limitations.map(escapeMarkdown).join("; ")
      : "None";

  return [
    `### ${finding.id} — ${escapeMarkdown(finding.elementName)} (${escapeMarkdown(finding.elementRole)})`,
    "",
    `- **Severity:** ${finding.severity}`,
    `- **Status:** ${finding.status}`,
    `- **Target:** ${escapeMarkdown(finding.targetId)}`,
    `- **Element Identity:** \`${finding.elementKey}\` (confidence: ${finding.identityConfidence})`,
    `- **Outcome:** ${finding.outcome} (confirmed: ${finding.confirmed ? "yes" : "no"})`,
    `- **Reproduction Path:** ${finding.reproductionPath.map(escapeMarkdown).join(" -> ")}`,
    `- **Error Summary:** ${escapeMarkdown(finding.errorSummary)}`,
    `- **Evidence Reference:** ${finding.evidenceRef !== undefined ? `\`${escapeMarkdown(finding.evidenceRef)}\`` : "None"}`,
    `- **Attribution Confidence:** ${finding.attributionConfidence}`,
    `- **Limitations:** ${limitations}`,
    "",
  ].join("\n");
}

function renderDiagnosticsMarkdown(report: CrawlReport): string {
  const parts: string[] = [];
  if (report.evidenceReferences.length > 0) {
    parts.push("## Evidence Artifacts", "");
    for (const ref of report.evidenceReferences) {
      parts.push(`- \`${escapeMarkdown(ref)}\``);
    }
    parts.push("");
  }

  if (report.diagnostics !== undefined) {
    const netErrors = report.diagnostics.network.filter(
      (n) => (n.status !== undefined && n.status >= 400) || n.failedReason !== undefined || n.blockedBySafetyGuard,
    );
    const conErrors = report.diagnostics.console;
    parts.push(
      "## Network & Console Diagnostics",
      "",
      `- **Network Requests Observed:** ${report.diagnostics.network.length} (${netErrors.length} error/failed/blocked)`,
      `- **Console / PageError Entries:** ${conErrors.length}`,
      "",
    );
    if (netErrors.length > 0) {
      parts.push("### Failed / Error / Blocked Network Requests", "");
      for (const n of netErrors) {
        const statusText = n.status !== undefined ? String(n.status) : "FAILED";
        const detail = n.failedReason !== undefined ? ` — ${escapeMarkdown(n.failedReason)}` : "";
        parts.push(
          `- \`${escapeMarkdown(n.method)}\` \`${escapeMarkdown(n.url)}\` [${statusText}, ${escapeMarkdown(n.resourceType)}]${detail}`,
        );
      }
      parts.push("");
    }
    if (conErrors.length > 0) {
      parts.push("### Console & Runtime Entries", "");
      for (const c of conErrors) {
        const loc = c.location !== undefined ? ` (${escapeMarkdown(c.location)})` : "";
        parts.push(`- [${c.level}]${loc} ${escapeMarkdown(c.message)}`);
      }
      parts.push("");
    }
  }

  return parts.join("\n");
}

/**
 * Renders actionable findings in Markdown (`bugs.md`), escaping all untrusted text.
 */
export function renderMarkdownReport(report: CrawlReport): string {
  const header = [
    `# DP Crawler Findings — ${escapeMarkdown(report.targetId)}`,
    "",
    `- **Platform / Adapter:** ${report.platform} / ${report.adapter.kind} v${report.adapter.version}`,
    `- **Completion Status:** ${report.completionStatus}${report.completionReason !== undefined ? ` (${escapeMarkdown(report.completionReason)})` : ""}`,
    `- **Verification Level:** ${report.verificationLevel}`,
    `- **Coverage:** discovered=${report.coverage.discovered}, tested=${report.coverage.tested}, blocked=${report.coverage.blocked}, notTested=${report.coverage.notTested}, failed=${report.coverage.failed}`,
    "",
  ].join("\n");

  const diagnosticsSection = renderDiagnosticsMarkdown(report);
  if (report.findings.length === 0) {
    return `${header}No findings detected.\n${diagnosticsSection ? `\n${diagnosticsSection}` : ""}`;
  }

  return `${header}${report.findings.map(renderFindingSection).join("\n")}${diagnosticsSection ? `\n${diagnosticsSection}` : ""}`;
}
