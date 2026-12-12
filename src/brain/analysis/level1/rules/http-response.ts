/**
 * Rule: HTTP Error Response Detection
 * Identifies unexpected HTTP error responses (4xx, 5xx) with context-aware interpretation
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding, NetworkRequestEvidence } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";
import { interpretHttpStatus } from "../../../../evidence/network-diagnostics.js";

export const HTTP_RESPONSE_RULE: AnalysisRule = {
  id: "http-error-response",
  version: "1.0.0",
  description: "Identifies unexpected HTTP error responses with context-aware interpretation",
  category: "http-error",
  severity: "HIGH",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    for (const eventWrapper of events) {
      for (const request of eventWrapper.relatedNetworkRequests ?? []) {
        if (!request.response || request.response.status < 400) continue;

        const actionContext = eventWrapper.relatedAction;
        const interpretation = interpretHttpStatus(
          request.response.status,
          request.request.resourceType,
          actionContext ? { actionId: actionContext.actionId } : undefined
        );

        // Skip expected responses
        if (interpretation.isExpected) continue;

        const evidenceRef = eventWrapper.event.rawEvidenceId;
        const actionIds = actionContext ? [actionContext.actionId] : [];
        const diagnosticIds = [request.requestId];

        // Determine severity from interpretation
        let severity: AnalysisFinding["severity"] = "HIGH";
        if (interpretation.severity === "critical") severity = "CRITICAL";
        else if (interpretation.severity === "warning") severity = "MEDIUM";
        else if (interpretation.severity === "info") severity = "LOW";

        findings.push({
          ruleId: this.id,
          category: this.category,
          severity,
          title: `HTTP ${request.response.status} ${request.response.statusText}: ${request.request.method} ${request.request.url}`,
          description:
            `Unexpected HTTP response received.\n` +
            `Status: ${request.response.status} ${request.response.statusText}\n` +
            `Method: ${request.request.method}\n` +
            `URL: ${request.request.url}\n` +
            `Resource Type: ${request.request.resourceType}\n` +
            `MIME Type: ${request.response.mimeType ?? "unknown"}\n` +
            `Interpretation: ${interpretation.description}\n` +
            `Suggested Action: ${interpretation.suggestedAction}`,
          evidenceRefs: [evidenceRef],
          relatedActionIds: actionIds,
          relatedDiagnosticIds: diagnosticIds,
          confidence: actionContext ? "high" : "medium",
          limitations: [
            "HTTP status alone does not indicate business logic failure",
            "Some 4xx/5xx responses may be expected for certain endpoints",
            "Response body not captured by default (enable captureResponseBodies)",
          ],
          rawData: {
            requestId: request.requestId,
            status: request.response.status,
            interpretation,
          },
        });
      }
    }

    return findings;
  },
};

getRuleRegistry().register(HTTP_RESPONSE_RULE);