/**
 * Rule: Network Failure Detection
 * Detects failed network requests with classification
 */

import type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding, NetworkCorrelation, NetworkRequestEvidence } from "../types.js";
import { getRuleRegistry } from "../rule-registry.js";

export const NETWORK_FAILURE_RULE: AnalysisRule = {
  id: "network-failure",
  version: "1.0.0",
  description: "Detects failed network requests and classifies failure types",
  category: "network-failure",
  severity: "HIGH",

  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[] {
    const findings: AnalysisFinding[] = [];

    for (const correlation of context.networkCorrelations) {
      const request = findRequestById(context, correlation.networkRequestId);
      if (!request || !request.failure) continue;

      // Skip safety-policy-blocked connections - these are intentional blocks, not failures
      if (request.failure.classification === "blocked-by-policy") {
        continue;
      }

      const evidenceRef = findEvidenceRefForRequest(events, request.requestId);
      const actionIds = correlation.actionId ? [correlation.actionId] : [];
      const diagnosticIds = [request.requestId];

      // Determine severity based on classification
      let severity: AnalysisFinding["severity"] = "HIGH";
      if (["dns-failure", "connection-refused", "timeout"].includes(request.failure.classification)) {
        severity = "CRITICAL";
      } else if (["cancelled"].includes(request.failure.classification)) {
        severity = "MEDIUM";
      }

      findings.push({
        ruleId: this.id,
        category: this.category,
        severity,
        title: `Network Request Failed: ${request.failure.classification} (${request.request.method} ${request.request.url})`,
        description:
          `Network request failed with classification: ${request.failure.classification}.\n` +
          `Error: ${request.failure.errorText}\n` +
          `Method: ${request.request.method}\n` +
          `URL: ${request.request.url}\n` +
          `Resource Type: ${request.request.resourceType}\n` +
          `Is Retryable: ${classifyRetryable(request.failure.classification)}`,
        evidenceRefs: evidenceRef ? [evidenceRef] : [],
        relatedActionIds: actionIds,
        relatedDiagnosticIds: diagnosticIds,
        confidence: correlation.confidence === "high" ? "high" : correlation.confidence === "medium" ? "medium" : "low",
        limitations: [
          "Failure classification based on browser-reported error text",
          "Some failures may be transient or environment-specific",
          "Cannot distinguish application-level failures from infrastructure",
        ],
        rawData: { requestId: request.requestId, correlation },
      });
    }

    return findings;
  },
};

function findRequestById(context: AnalysisContext, requestId: string): NetworkRequestEvidence | undefined {
  return context.networkRequests?.find((r) => r.requestId === requestId);
}

function findEvidenceRefForRequest(events: AnalysisEvent[], requestId: string): string | undefined {
  for (const eventWrapper of events) {
    for (const req of eventWrapper.relatedNetworkRequests ?? []) {
      if (req.requestId === requestId) {
        return eventWrapper.event.rawEvidenceId;
      }
    }
  }
  return undefined;
}

function classifyRetryable(classification: string): string {
  const retryable = ["dns-failure", "connection-refused", "connection-reset", "timeout"];
  return retryable.includes(classification) ? "Yes" : "No";
}

getRuleRegistry().register(NETWORK_FAILURE_RULE);