/**
 * Rule: Uncaught JavaScript Exception Detection
 * Detects Runtime.exceptionThrown events and creates findings
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding, ExceptionGroup } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const UNCAUGHT_EXCEPTION_RULE: AnalysisRule = {
  id: "uncaught-exception",
  version: "1.0.0",
  description: "Detects uncaught JavaScript exceptions from Runtime.exceptionThrown events",
  category: "javascript-exception",
  severity: "CRITICAL",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    for (const eventWrapper of events) {
      const event = eventWrapper.event;
      if (event.category !== "exception") continue;

      // Get exception details from related exceptions
      const exception = eventWrapper.relatedExceptions?.find((e) => {
        const eventTime = new Date(event.timestamp).getTime();
        const excTime = new Date(e.timestamp).getTime();
        return Math.abs(eventTime - excTime) < 1000 && e.targetId === event.targetId;
      });

      if (!exception) continue;

      const evidenceRef = event.rawEvidenceId;
      const actionIds = eventWrapper.relatedAction ? [eventWrapper.relatedAction.actionId] : [];
      const diagnosticIds = [event.diagnosticId];

      // Determine if this exception was already grouped
      const group = context.exceptionGroups.find((g) =>
        g.occurrences.some((o) => o.exceptionId === exception.exceptionId)
      );

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity: this.severity,
        title: `Uncaught JavaScript Exception: ${exception.description.slice(0, 100)}`,
        description:
          `An uncaught JavaScript exception was observed during the crawl. ` +
          `Exception: ${exception.description}${exception.stackTrace ? `\nStack: ${exception.stackTrace}` : ""}`,
        evidenceRefs: [evidenceRef],
        relatedActionIds: actionIds,
        relatedDiagnosticIds: diagnosticIds,
        confidence: "high",
        limitations: [
          "Exception may be handled asynchronously after being thrown",
          "Stack trace may be incomplete due to minification",
          "Cannot determine if exception caused user-visible failure",
        ],
        rawData: { exceptionId: exception.exceptionId, groupId: group?.groupId },
      });
    }

    return findings;
  },
};

// Auto-register
getRuleRegistry().register(UNCAUGHT_EXCEPTION_RULE);