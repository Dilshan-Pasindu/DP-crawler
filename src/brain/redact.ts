import type {
  ConsoleLogEntry,
  CrawlReport,
  ElementOutcomeRecord,
  ErrorRecord,
  Finding,
  NetworkLogEntry,
  SessionDiagnostics,
  StateSnapshot,
  UniversalNode,
  UIAction,
} from "../model/index.js";

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const EMAIL_PATTERN = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
// Match phone numbers while avoiding IPv4 addresses (e.g. 127.0.0.1)
const PHONE_PATTERN = /\b(?!\d{1,3}(?:\.\d{1,3}){3}\b)(?:\+\d[\d\s()-]{7,}\d|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[\s-]\d{3}[\s-]\d{4}|\d{10,15})\b/g;
const BEARER_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KV_SECRET_PATTERN =
  /\b(password|passwd|pwd|secret|token|api[_-]?key|auth[_-]?token|cookie|set-cookie|authorization)\s*([:=])\s*([^\s,;]+)/gi;
const PREFIXED_TOKEN_PATTERN = /\b(sk_live|sk_test|pk_live|pk_test|ghp|gho|ghu|xoxb|xoxp)_[A-Za-z0-9]{10,}\b/g;
const AWS_KEY_PATTERN = /\bAKIA[0-9A-Z]{16}\b/g;
const PEM_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const QUERY_STRING_PATTERN = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#]+)\?[^\s#]+/gi;
const SENSITIVE_KEY_PATTERN = /(?:^|[-_])(?:password|passwd|pwd|secret|token|auth|authorization|cookie|session|credential|api[-_]?key|set[-_]?cookie)(?:$|[-_])|^(?:accessToken|refreshToken|postData|requestBody|responseBody)$/i;

/**
 * Redacts sensitive tokens, credentials, PII, and query strings from free text
 * before persistence in logs, findings, or reports.
 */
export function redactText(input: string, knownSecrets: readonly string[] = []): string {
  let safe = input;
  for (const secret of knownSecrets) {
    if (secret.length >= 3) safe = safe.split(secret).join("[REDACTED]");
  }
  return safe
    .replace(PEM_KEY_PATTERN, "[REDACTED_PRIVATE_KEY]")
    .replace(JWT_PATTERN, "[REDACTED_JWT]")
    .replace(BEARER_PATTERN, "$1 [REDACTED_TOKEN]")
    .replace(PREFIXED_TOKEN_PATTERN, "[REDACTED_API_KEY]")
    .replace(AWS_KEY_PATTERN, "[REDACTED_AWS_KEY]")
    .replace(KV_SECRET_PATTERN, "$1$2[REDACTED]")
    .replace(QUERY_STRING_PATTERN, "$1?[REDACTED]")
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]")
    .replace(PHONE_PATTERN, "[REDACTED_PHONE]");
}

/**
 * Returns a redacted copy of an ErrorRecord.
 */
export function redactErrorRecord(record: ErrorRecord): ErrorRecord {
  return {
    ...record,
    message: redactText(record.message),
    ...(record.origin !== undefined ? { origin: redactText(record.origin) } : {}),
  };
}

/** Remove submitted values regardless of whether they resemble a known token format. */
export function redactAction(action: UIAction): UIAction {
  if (action.type === "setValue" || action.type === "select") return { ...action, value: "[REDACTED]" };
  if (action.type === "fillForm") return { ...action, fieldValues: Object.fromEntries(Object.keys(action.fieldValues).map(key => [key, "[REDACTED]"])) };
  return action;
}

/** Redact structured protocol/evidence payloads without corrupting JSON syntax. */
export function redactEvidenceValue(value: unknown, knownSecrets: readonly string[] = []): unknown {
  if (typeof value === "string") return redactText(value, knownSecrets);
  if (Array.isArray(value)) return value.map((item) => redactEvidenceValue(item, knownSecrets));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      SENSITIVE_KEY_PATTERN.test(key)
        ? "[REDACTED]" : redactEvidenceValue(item, knownSecrets),
    ]));
  }
  return value;
}

function redactOutcomeRecord(record: ElementOutcomeRecord): ElementOutcomeRecord {
  return {
    ...record,
    ...(record.action ? { action: redactAction(record.action) } : {}),
    name: redactText(record.name),
    context: redactText(record.context),
    ...(record.reason !== undefined ? { reason: redactText(record.reason) } : {}),
    observation: {
      ...record.observation,
      ...(record.observation.expectedOutcome !== undefined
        ? {
            expectedOutcome: {
              ...record.observation.expectedOutcome,
              reason: redactText(record.observation.expectedOutcome.reason),
              ...(record.observation.expectedOutcome.observedPath !== undefined
                ? { observedPath: redactText(record.observation.expectedOutcome.observedPath) }
                : {}),
              ...(record.observation.expectedOutcome.matchedTestId !== undefined
                ? { matchedTestId: redactText(record.observation.expectedOutcome.matchedTestId) }
                : {}),
              ...(record.observation.expectedOutcome.matchedStateTestId !== undefined
                ? { matchedStateTestId: redactText(record.observation.expectedOutcome.matchedStateTestId) }
                : {}),
            },
          }
        : {}),
      attributedErrors: record.observation.attributedErrors.map(redactErrorRecord),
      signals: record.observation.signals.map((sig) => ({
        ...sig,
        detail: redactText(sig.detail),
        ...(sig.origin !== undefined ? { origin: redactText(sig.origin) } : {}),
        ...(sig.error !== undefined ? { error: redactErrorRecord(sig.error) } : {}),
      })),
      ...(record.observation.reason !== undefined
        ? { reason: redactText(record.observation.reason) }
        : {}),
    },
  };
}

function redactFinding(finding: Finding): Finding {
  return {
    ...finding,
    elementName: redactText(finding.elementName),
    errorSummary: redactText(finding.errorSummary),
    reproductionPath: finding.reproductionPath.map((value) => redactText(value)),
    ...(finding.evidenceRef !== undefined ? { evidenceRef: redactText(finding.evidenceRef) } : {}),
    ...(finding.evidenceRefs !== undefined ? { evidenceRefs: finding.evidenceRefs.map((ref) => redactText(ref)) } : {}),
    ...(finding.diagnosis !== undefined ? { diagnosis: {
      ...finding.diagnosis,
      observedFacts: finding.diagnosis.observedFacts.map((fact) => redactText(fact)),
      explanations: finding.diagnosis.explanations.map((item) => ({
        ...item, statement: redactText(item.statement), basis: redactText(item.basis),
      })),
    } } : {}),
    limitations: finding.limitations.map((value) => redactText(value)),
    signature: {
      ...finding.signature,
      pageContext: redactText(finding.signature.pageContext),
      normalizedErrorMessage: redactText(finding.signature.normalizedErrorMessage),
      interactionContext: redactText(finding.signature.interactionContext),
    },
  };
}

function redactUniversalNode(node: UniversalNode): UniversalNode {
  return {
    ...node,
    name: redactText(node.name),
    context: redactText(node.context),
    ...(node.title !== undefined ? { title: redactText(node.title) } : {}),
    ...(node.tooltip !== undefined ? { tooltip: redactText(node.tooltip) } : {}),
    ...(node.destination !== undefined ? { destination: redactText(node.destination) } : {}),
    ...(node.value !== undefined ? { value: redactText(node.value) } : {}),
    children: node.children.map(redactUniversalNode),
  };
}

/**
 * Redacts sensitive text/attributes in a StateSnapshot before persisting discovery output.
 */
export function redactStateSnapshot(snapshot: StateSnapshot): StateSnapshot {
  return {
    ...snapshot,
    location: redactText(snapshot.location),
    nodes: snapshot.nodes.map(redactUniversalNode),
  };
}

function redactNetworkEntry(entry: NetworkLogEntry): NetworkLogEntry {
  return {
    ...entry,
    url: redactText(entry.url),
    ...(entry.failedReason !== undefined ? { failedReason: redactText(entry.failedReason) } : {}),
  };
}

function redactConsoleEntry(entry: ConsoleLogEntry): ConsoleLogEntry {
  return {
    ...entry,
    message: redactText(entry.message),
    ...(entry.location !== undefined ? { location: redactText(entry.location) } : {}),
  };
}

function redactSessionDiagnostics(diagnostics: SessionDiagnostics): SessionDiagnostics {
  return {
    network: diagnostics.network.map(redactNetworkEntry),
    console: diagnostics.console.map(redactConsoleEntry),
    ...(diagnostics.networkLogPath !== undefined
      ? { networkLogPath: redactText(diagnostics.networkLogPath) }
      : {}),
    ...(diagnostics.consoleLogPath !== undefined
      ? { consoleLogPath: redactText(diagnostics.consoleLogPath) }
      : {}),
    ...(diagnostics.tracePath !== undefined ? { tracePath: redactText(diagnostics.tracePath) } : {}),
  };
}

/**
 * Redacts all untrusted and potentially sensitive fields across a CrawlReport.
 */
export function redactCrawlReport(report: CrawlReport): CrawlReport {
  return {
    ...report,
    targetEntryPoint: redactText(report.targetEntryPoint),
    ...(report.completionReason !== undefined
      ? { completionReason: redactText(report.completionReason) }
      : {}),
    safetyCoverage: {
      ...report.safetyCoverage,
      unavailableProtections: report.safetyCoverage.unavailableProtections.map((value) => redactText(value)),
      missingRequiredProtections: report.safetyCoverage.missingRequiredProtections.map((value) => redactText(value)),
    },
    elementOutcomes: report.elementOutcomes.map(redactOutcomeRecord),
    findings: report.findings.map(redactFinding),
    attributedErrors: report.attributedErrors.map(redactErrorRecord),
    evidenceReferences: report.evidenceReferences.map((value) => redactText(value)),
    ...(report.diagnostics !== undefined
      ? { diagnostics: redactSessionDiagnostics(report.diagnostics) }
      : {}),
    limitations: report.limitations.map((value) => redactText(value)),
  };
}
