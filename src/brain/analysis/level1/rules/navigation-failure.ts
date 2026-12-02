/**
 * Rule: Navigation Failure Detection
 * Detects failed navigations and navigation-related issues
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const NAVIGATION_FAILURE_RULE: AnalysisRule = {
  id: "navigation-failure",
  version: "1.0.0",
  description: "Detects navigation failures and unexpected navigation behavior",
  category: "navigation-failure",
  severity: "HIGH",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    // Group navigation events by frame
    const navigationsByFrame = new Map<string, AnalysisEvent[]>();

    for (const eventWrapper of events) {
      if (eventWrapper.event.category !== "navigation") continue;

      const frameKey = `${eventWrapper.event.targetId}|${eventWrapper.event.frameId ?? "main"}`;
      const arr = navigationsByFrame.get(frameKey) ?? [];
      arr.push(eventWrapper);
      navigationsByFrame.set(frameKey, arr);
    }

    for (const [frameKey, navEvents] of navigationsByFrame) {
      // Check for navigation errors (no response, aborted, etc.)
      for (const navEvent of navEvents) {
        const event = navEvent.event;
        const detail = event.detail as Record<string, unknown> | undefined;

        // Check for error in navigation
        const hasError = detail?.errorText !== undefined;
        const isAborted = detail?.isAborted === true;
        const isTimeout = detail?.timeout === true;

        if (hasError || isAborted || isTimeout) {
          const evidenceRef = event.rawEvidenceId;
          const actionIds = navEvent.relatedAction ? [navEvent.relatedAction.actionId] : [];
          const diagnosticIds = [event.diagnosticId];

          let title = "Navigation Failed";
          let description = "Navigation did not complete successfully.";
          if (hasError) {
            title += `: ${detail?.errorText}`;
            description += ` Error: ${detail?.errorText}`;
          }
          if (isAborted) {
            description += " Navigation was aborted.";
          }
          if (isTimeout) {
            description += " Navigation timed out.";
          }

          findings.push({
            ruleId: this.id,
            category: this.category,
            severity: "HIGH",
            title,
            description,
            evidenceRefs: [evidenceRef],
            relatedActionIds: actionIds,
            relatedDiagnosticIds: diagnosticIds,
            confidence: "medium",
            limitations: [
              "Navigation failures may be caused by user action (stop, reload)",
              "Cannot distinguish application errors from user cancellation without more context",
              "Frame navigation may be expected in some SPA routing patterns",
            ],
            rawData: { frameKey, detail },
          });
        }
      }

      // Check for unexpected navigation type changes
      const docNavigations = navEvents.filter((e) => {
        const detail = e.event.detail as Record<string, unknown> | undefined;
        return detail?.type === "navigate";
      });

      if (docNavigations.length > 1) {
        // Multiple full-page navigations in same frame - check if unexpected
        const first = docNavigations[0];
        const last = docNavigations[docNavigations.length - 1];
        if (!first || !last) {
          return findings;
        }
        const timeDiff = new Date(last.event.timestamp).getTime() - new Date(first.event.timestamp).getTime();

        if (timeDiff < 2000) {
          findings.push({
            ruleId: this.id,
            category: this.category,
            severity: "MEDIUM",
            title: `Rapid Successive Navigations in Frame ${frameKey}`,
            description:
              `${docNavigations.length} full-page navigations occurred within ${timeDiff}ms. ` +
              `This may indicate redirect loops, authentication issues, or routing problems.`,
            evidenceRefs: docNavigations.map((e) => e.event.rawEvidenceId),
            relatedActionIds: docNavigations.flatMap((e) => e.relatedAction ? [e.relatedAction.actionId] : []),
            relatedDiagnosticIds: docNavigations.map((e) => e.event.diagnosticId),
            confidence: "low",
            limitations: ["Rapid navigations may be expected in some authentication flows"],
            rawData: { frameKey, count: docNavigations.length, timeDiffMs: timeDiff },
          });
        }
      }
    }

    return findings;
  },
};

getRuleRegistry().register(NAVIGATION_FAILURE_RULE);