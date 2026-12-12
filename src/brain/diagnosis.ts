import type { AnalysisFinding } from "./analysis/level1/types.js";
import type { Finding, FindingDiagnosis, FindingSignature } from "../model/finding.js";
import { buildFindingId } from "./baseline.js";
import { buildElementKey } from "./identity.js";

const SEVERITY_RANK = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
const CONFIDENCE_RANK = ["HIGH", "MEDIUM", "LOW"] as const;

/** Preserve observed evidence while avoiding claims about an unverified root cause. */
export function diagnoseFinding(finding: Finding): FindingDiagnosis {
  const category = finding.category;
  const classification = finding.signature.errorClassification.toLowerCase();
  const networkClass = /Network Request Failed:\s*([\w-]+)/i.exec(finding.elementName)?.[1]?.toLowerCase();
  let failureClass: FindingDiagnosis["failureClass"] = "inconclusive";
  let certainty: FindingDiagnosis["certainty"] = "hypothesis";
  if (category === "application-error" && classification.startsWith("crawler:")) {
    failureClass = "automation";
    certainty = "observed";
  } else if ((category === "application-error" && classification.startsWith("application:")) ||
      category === "javascript-exception") {
    failureClass = "application";
    certainty = "observed";
  } else if (["restore-failure", "capability-failure"].includes(category)) {
    failureClass = "automation";
    certainty = "observed";
  } else if (category === "network-failure" &&
      networkClass !== undefined && /^(dns-failure|connection-refused|connection-reset|timeout)$/.test(networkClass)) {
    failureClass = "environment";
    certainty = "likely";
  }

  const observedFacts = [
    `Crawler outcome: ${finding.outcome}`,
    `Crawler recorded category: ${finding.category}`,
    `Direct evidence references: ${finding.evidenceRefs?.length ?? (finding.evidenceRef ? 1 : 0)}`,
    ...(finding.confirmed ? ["The behavior was reproduced in a confirmation attempt."] : []),
  ];
  const explanations: FindingDiagnosis["explanations"][number][] = [];
  if (failureClass === "environment") {
    explanations.push({ statement: "A host or network condition may have prevented the request.",
      basis: `Recorded network diagnostic: ${finding.errorSummary}`, certainty: "likely" });
  } else if (failureClass === "inconclusive") {
    explanations.push({ statement: "The cause and responsible component are not verified.",
      basis: `The ${category} signal does not establish root-cause ownership.`, certainty: "hypothesis" });
  }
  return { failureClass, certainty, observedFacts, explanations };
}

export function normalizeFinding(finding: Finding): Finding {
  const evidenceRefs = [...new Set([
    ...(finding.evidenceRef ? [finding.evidenceRef] : []),
    ...(finding.evidenceRefs ?? []),
  ])];
  return {
    ...finding,
    evidenceRefs,
    ...(evidenceRefs[0] ? { evidenceRef: evidenceRefs[0] } : {}),
    diagnosis: finding.diagnosis ?? diagnoseFinding(finding),
  };
}

export function consolidateFindings(findings: readonly Finding[]): Finding[] {
  const byId = new Map<string, Finding>();
  for (const raw of findings) {
    const finding = normalizeFinding(raw);
    const previous = byId.get(finding.id);
    if (!previous) {
      byId.set(finding.id, finding);
      continue;
    }
    const merged: Finding = {
      ...previous,
      severity: SEVERITY_RANK.indexOf(finding.severity) < SEVERITY_RANK.indexOf(previous.severity)
        ? finding.severity : previous.severity,
      attributionConfidence: CONFIDENCE_RANK.indexOf(finding.attributionConfidence) <
        CONFIDENCE_RANK.indexOf(previous.attributionConfidence)
        ? finding.attributionConfidence : previous.attributionConfidence,
      confirmed: previous.confirmed || finding.confirmed,
      evidenceRefs: [...new Set([...(previous.evidenceRefs ?? []), ...(finding.evidenceRefs ?? [])])],
      reproductionPath: [...new Set([...previous.reproductionPath, ...finding.reproductionPath])],
      limitations: [...new Set([...previous.limitations, ...finding.limitations])],
      diagnosis: undefined,
    };
    byId.set(finding.id, normalizeFinding(merged));
  }
  return [...byId.values()];
}

/** One conversion for live, analyze, and reconstructed report paths. */
export function analysisFindingToFinding(
  analysis: AnalysisFinding,
  targetId: string,
  targetEntryPoint: string,
): Finding {
  const stableTitle = analysis.title
    .replace(/https?:\/\/[^\s)]+/gi, (raw) => {
      try { const url = new URL(raw); return `${url.origin}${url.pathname}`; }
      catch { return raw; }
    })
    .replace(/\(\d+ occurrences\)/gi, "(occurrences)")
    .replace(/\b(?:run|action|request)_[a-z0-9-]+\b/gi, "<id>");
  const elementKey = buildElementKey({ role: "analysis", name: stableTitle, context: targetEntryPoint });
  const signature: FindingSignature = {
    category: analysis.category,
    elementKey,
    targetId,
    pageContext: targetEntryPoint,
    errorClassification: analysis.ruleId,
    normalizedErrorMessage: stableTitle,
    interactionContext: analysis.ruleId,
  };
  const confidence = { low: "LOW", medium: "MEDIUM", high: "HIGH" } as const;
  return normalizeFinding({
    id: buildFindingId(signature), category: analysis.category, severity: analysis.severity,
    status: "NEW", targetId, elementKey, elementName: analysis.title,
    elementRole: "application", identityConfidence: "MEDIUM", outcome: "FAIL",
    reproductionPath: analysis.relatedActionIds, errorSummary: analysis.description,
    attributionConfidence: confidence[analysis.confidence], confirmed: false,
    evidenceRefs: analysis.evidenceRefs, limitations: analysis.limitations, signature,
  });
}
