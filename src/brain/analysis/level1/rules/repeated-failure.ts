/**
 * Rule: Repeated Failure Detection
 * Identifies patterns of repeated failures across actions or runs
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const REPEATED_FAILURE_RULE: AnalysisRule = {
  id: "repeated-failure",
  version: "1.0.0",
  description: "Identifies patterns of repeated failures across actions or elements",
  category: "repeated-failure",
  severity: "MEDIUM",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    // Group by element key (from action context)
    const failuresByElement = new Map<string, AnalysisEvent[]>();

    for (const eventWrapper of events) {
      if (!eventWrapper.relatedAction) continue;

      const action = eventWrapper.relatedAction;
      const elementKey = action.elementId ?? `${action.actionType}-${action.actionId}`;

      // Check if this event represents a failure
      const isFailure =
        eventWrapper.event.category === "exception" ||
        (eventWrapper.event.category === "network" && eventWrapper.event.severity === "error") ||
        (eventWrapper.event.category === "console" && ["error", "assert"].includes(eventWrapper.event.severity ?? ""));

      if (isFailure) {
        const arr = failuresByElement.get(elementKey) ?? [];
        arr.push(eventWrapper);
        failuresByElement.set(elementKey, arr);
      }
    }

    // Report elements with multiple failures
    for (const [elementKey, failureEvents] of failuresByElement) {
      if (failureEvents.length < 2) continue;

      const uniqueCategories = new Set(failureEvents.map((e) => e.event.category));
      const evidenceRefs = failureEvents.map((e) => e.event.rawEvidenceId);
      const actionIds = failureEvents.flatMap((e) => e.relatedAction ? [e.relatedAction.actionId] : []);
      const diagnosticIds = failureEvents.map((e) => e.event.diagnosticId);

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity: failureEvents.length >= 5 ? "HIGH" : "MEDIUM",
        title: `Repeated Failures on Element ${elementKey} (${failureEvents.length} occurrences)`,
        description:
          `Element ${elementKey} experienced ${failureEvents.length} failure(s) across different actions.\n` +
          `Failure categories: ${Array.from(uniqueCategories).join(", ")}\n` +
          `This pattern suggests a systemic issue with this control or its associated logic.`,
        evidenceRefs,
        relatedActionIds: Array.from(new Set(actionIds)),
        relatedDiagnosticIds: diagnosticIds,
        confidence: failureEvents.length >= 3 ? "high" : "medium",
        limitations: [
          "Element identity matching may not be perfect across dynamic content",
          "Failures may be caused by different root causes",
          "Cannot distinguish flaky behavior from consistent bugs without more data",
        ],
        rawData: { elementKey, count: failureEvents.length, categories: Array.from(uniqueCategories) },
      });
    }

    // Group by action type
    const failuresByActionType = new Map<string, AnalysisEvent[]>();

    for (const eventWrapper of events) {
      if (!eventWrapper.relatedAction) continue;

      const actionType = eventWrapper.relatedAction.actionType;
      const isFailure =
        eventWrapper.event.category === "exception" ||
        (eventWrapper.event.category === "network" && eventWrapper.event.severity === "error") ||
        (eventWrapper.event.category === "console" && ["error", "assert"].includes(eventWrapper.event.severity ?? ""));

      if (isFailure) {
        const arr = failuresByActionType.get(actionType) ?? [];
        arr.push(eventWrapper);
        failuresByActionType.set(actionType, arr);
      }
    }

    for (const [actionType, failureEvents] of failuresByActionType) {
      if (failureEvents.length < 3) continue; // Higher threshold for action types

      const evidenceRefs = failureEvents.map((e) => e.event.rawEvidenceId);
      const actionIds = failureEvents.flatMap((e) => e.relatedAction ? [e.relatedAction.actionId] : []);
      const diagnosticIds = failureEvents.map((e) => e.event.diagnosticId);

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity: failureEvents.length >= 10 ? "HIGH" : "MEDIUM",
        title: `Repeated Failures for Action Type ${actionType} (${failureEvents.length} occurrences)`,
        description:
          `Action type "${actionType}" experienced ${failureEvents.length} failure(s) across different elements.\n` +
          `This may indicate a systemic issue with how this action type is handled.`,
        evidenceRefs,
        relatedActionIds: Array.from(new Set(actionIds)),
        relatedDiagnosticIds: diagnosticIds,
        confidence: "medium",
        limitations: ["Action type grouping is broad; failures may have different causes"],
        rawData: { actionType, count: failureEvents.length },
      });
    }

    return findings;
  },
};

getRuleRegistry().register(REPEATED_FAILURE_RULE);