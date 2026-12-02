/**
 * Rule: Capability Failure Detection
 * Detects when required adapter capabilities are unavailable or fail
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const CAPABILITY_FAILURE_RULE: AnalysisRule = {
  id: "capability-failure",
  version: "1.0.0",
  description: "Detects unavailable or failed adapter capabilities that limit crawl coverage",
  category: "capability-failure",
  severity: "MEDIUM",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    // Check for platform events indicating capability issues
    const capabilityEvents = events.filter((e) => e.event.category === "platform");

    const unavailableCapabilities = new Map<string, AnalysisEvent[]>();

    for (const eventWrapper of capabilityEvents) {
      const detail = eventWrapper.event.detail as Record<string, unknown> | undefined;
      if (!detail) continue;

      const capability = detail.capability as string | undefined;
      const status = detail.status as string | undefined; // "unavailable", "failed", "degraded"
      const reason = detail.reason as string | undefined;

      if (capability && (status === "unavailable" || status === "failed")) {
        const arr = unavailableCapabilities.get(capability) ?? [];
        arr.push(eventWrapper);
        unavailableCapabilities.set(capability, arr);
      }
    }

    for (const [capability, capEvents] of unavailableCapabilities) {
      const evidenceRefs = capEvents.map((e) => e.event.rawEvidenceId);
      const diagnosticIds = capEvents.map((e) => e.event.diagnosticId);

      const reasons = capEvents
        .map((e) => (e.event.detail as Record<string, unknown> | undefined)?.reason as string | undefined)
        .filter(Boolean);

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity: "MEDIUM",
        title: `Capability Unavailable: ${capability}`,
        description:
          `Required or expected capability "${capability}" was reported as unavailable or failed ${capEvents.length} time(s).\n` +
          `Reasons: ${reasons.join("; ")}\n` +
          `This may limit crawl coverage and prevent certain interactions from being tested.`,
        evidenceRefs,
        relatedActionIds: [],
        relatedDiagnosticIds: diagnosticIds,
        confidence: "high",
        limitations: [
          "Capability status reported by adapter; may be environment-specific",
          "Some capabilities may be optionally required",
          "Cannot automatically determine impact on specific test objectives",
        ],
        rawData: { capability, count: capEvents.length, reasons },
      });
    }

    // Check for safety coverage gaps (missing required protections)
    // This would come from the safety coverage report in the crawl context
    // For now, we emit a finding if there are events about missing protections
    const safetyEvents = events.filter(
      (e) => e.event.category === "platform" && (e.event.detail as Record<string, unknown> | undefined)?.safetyProtection !== undefined
    );

    for (const eventWrapper of safetyEvents) {
      const detail = eventWrapper.event.detail as Record<string, unknown>;
      const protection = detail.safetyProtection as string;
      const available = detail.available as boolean;
      const required = detail.required as boolean;

      if (!available && required) {
        findings.push({
          ruleId: this.id,
          category: this.category,
          severity: "HIGH",
          title: `Missing Required Safety Protection: ${protection}`,
          description:
            `Required safety protection "${protection}" is not available in the current environment. ` +
            `This protection is required for safe crawling and its absence may prevent the run from proceeding.`,
          evidenceRefs: [eventWrapper.event.rawEvidenceId],
          relatedActionIds: [],
          relatedDiagnosticIds: [eventWrapper.event.diagnosticId],
          confidence: "high",
          limitations: ["Protection availability depends on browser/adapter version and environment"],
          rawData: { protection, required },
        });
      }
    }

    return findings;
  },
};

getRuleRegistry().register(CAPABILITY_FAILURE_RULE);