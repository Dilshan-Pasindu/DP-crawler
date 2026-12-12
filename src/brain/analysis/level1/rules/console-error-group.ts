/**
 * Rule: Console Error Grouping
 * Groups repeated console errors and warnings by normalized message/stack
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding, ConsoleErrorGroup } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const CONSOLE_ERROR_GROUP_RULE: AnalysisRule = {
  id: "console-error-group",
  version: "1.0.0",
  description: "Groups repeated console errors and warnings by normalized message and stack trace",
  category: "console-error",
  severity: "HIGH",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    for (const group of context.consoleGroups) {
      // Only process error and assert types as findings
      const isError = group.occurrences.some((o) => o.type === "error" || o.type === "assert");
      if (!isError) continue;

      const evidenceRefs = group.occurrences.map((o) => o.messageId);
      const actionIds = new Set<string>();
      const diagnosticIds = group.occurrences.map((o) => o.messageId);

      // Find associated actions
      for (const occ of group.occurrences) {
        const occTime = new Date(occ.timestamp).getTime();
        for (const action of context.actionContexts) {
          const started = new Date(action.startedAt).getTime();
          const completed = action.completedAt ? new Date(action.completedAt).getTime() : Infinity;
          if (occTime >= started - 5000 && occTime <= completed + 5000) {
            actionIds.add(action.actionId);
          }
        }
      }

      const severity = group.severity === "high" ? "HIGH" : "MEDIUM";

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity,
        title: `Repeated Console ${group.severity === "high" ? "Error" : "Warning"}: ${group.normalizedMessage.slice(0, 100)}`,
        description:
          `Console ${group.severity === "high" ? "error" : "warning"} occurred ${group.count} time(s) ` +
          `between ${group.firstSeen} and ${group.lastSeen}.\n` +
          `Normalized message: ${group.normalizedMessage}${group.normalizedStack ? `\nNormalized stack: ${group.normalizedStack}` : ""}`,
        evidenceRefs,
        relatedActionIds: Array.from(actionIds),
        relatedDiagnosticIds: diagnosticIds,
        confidence: group.count > 3 ? "high" : group.count > 1 ? "medium" : "low",
        limitations: [
          "Console messages may include expected framework warnings",
          "Normalization may group distinct errors with similar patterns",
          "Cannot determine business impact without manual review",
        ],
        rawData: { groupId: group.groupId, count: group.count },
      });
    }

    return findings;
  },
};

getRuleRegistry().register(CONSOLE_ERROR_GROUP_RULE);