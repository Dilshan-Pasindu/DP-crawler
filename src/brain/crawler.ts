import {
  describeAction,
  RunBlockedError,
  type AdapterSession,
  type BehaviorGraph,
  type BehaviorGraphEdge,
  type BehaviorGraphNode,
  type CompletionStatus,
  type ConsoleLogEntry,
  type CrawlReport,
  type ElementOutcomeRecord,
  type ErrorRecord,
  type FeatureScopeConfig,
  type Finding,
  type FindingCategory,
  type FindingSeverity,
  type InputField,
  type InputProvider,
  type InputRequest,
  type InputResponse,
  type InteractionObservation,
  type NetworkLogEntry,
  type Outcome,
  type PlatformAdapter,
  type StateSnapshot,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../model/index.js";
import { buildFindingId, compareWithBaseline, type BaselineFile } from "./baseline.js";
import { correlateSignals } from "./correlation.js";
import { analysisFindingToFinding, consolidateFindings } from "./diagnosis.js";
import { CoverageTracker } from "./coverage.js";
import { fingerprintState } from "./discovery.js";
import { ExplorationQueue } from "./exploration-queue.js";
import { evaluateExpectedOutcome, withExpectedOutcome } from "./expected-outcome.js";
import { flattenNodes } from "./identity.js";
import { classifyOutcome, mergeAttemptOutcomes } from "./outcome.js";
import { redactCrawlReport, redactErrorRecord, redactEvidenceValue, redactText } from "./redact.js";
import { executeWithRetry, safeRestoreState } from "./replay.js";
import { evaluateSafety, evaluateSafetyCoverage } from "./safety.js";
import { compareInitialVisualBaseline } from "./visual-baseline.js";
import { EvidenceStore, type EvidenceStoreConfig } from "../evidence/store.js";
import { runLevel1Analysis, type AnalysisEngineConfig } from "./analysis/level1/index.js";
import type { NormalizedEvent, ActionContext, ConsoleMessageEvidence, ExceptionEvidence, NetworkRequestEvidence, ScreenshotEvidence } from "../evidence/types.js";

export const REPORT_SCHEMA_VERSION = "1.0.0";
export const TOOL_VERSION = "0.1.0";

export interface CrawlLimits {
  readonly maxDepth: number;
  readonly maxPages?: number;
  readonly maxInteractions: number;
  readonly maxRunMinutes: number;
  readonly maxElementRetries: number;
  readonly maxRediscoveryPerState: number;
}

export interface CrawlClock {
  nowMs(): number;
  isoNow(): string;
  generateRunId(): string;
}

export const SYSTEM_CLOCK: CrawlClock = {
  nowMs: () => Date.now(),
  isoNow: () => new Date().toISOString(),
  generateRunId: () => `run_${Date.now().toString(36)}`,
};

export interface DashboardCrawlEvent {
  readonly type:
    | "crawl.started"
    | "crawl.progress"
    | "page.discovered"
    | "interaction.started"
    | "interaction.completed"
    | "screenshot.captured"
    | "network.failure"
    | "finding.detected"
    | "analysis.completed"
    | "input.requested"
    | "input.responded"
    | "input.skipped"
    | "input.timeout"
    | "graph.updated"
    | "browser.frame";
  readonly level?: "debug" | "info" | "warn" | "error";
  readonly category?: "lifecycle" | "navigation" | "interaction" | "screenshot" | "finding" | "analysis" | "input" | "network";
  readonly message: string;
  readonly payload: Record<string, unknown>;
}

export interface CrawlOptions {
  readonly adapter: PlatformAdapter;
  readonly target: TargetDescriptor;
  readonly profile: string;
  readonly configHash: string;
  readonly limits: CrawlLimits;
  readonly confirmationMode: "off" | "failures";
  readonly baseline?: BaselineFile;
  readonly activeProcessIdentity?: string;
  readonly clock?: CrawlClock;
  readonly evidenceConfig?: EvidenceStoreConfig;
  readonly analysisConfig?: AnalysisEngineConfig;
  readonly featureScope?: FeatureScopeConfig;
  readonly onDashboardEvent?: (event: DashboardCrawlEvent) => void;
  readonly abortSignal?: AbortSignal;
}

function matchesFeatureScope(context: string, scope?: FeatureScopeConfig): boolean {
  if (!scope) return true;
  let targetPath = context;
  try {
    const u = new URL(context);
    targetPath = `${u.pathname}${u.search}${u.hash}`;
  } catch {
    // Non-URL context (desktop screen/title)
  }
  const normalized = targetPath.toLowerCase();
  if (scope.excludePaths && scope.excludePaths.length > 0) {
    if (scope.excludePaths.some((p) => normalized.includes(p.toLowerCase()))) {
      return false;
    }
  }
  if (scope.includePaths && scope.includePaths.length > 0) {
    return scope.includePaths.some((p) => normalized.includes(p.toLowerCase()));
  }
  return true;
}

function selectPrimaryAction(node: UniversalNode): UIAction {
  // Handle forms: if node is a form with fields, we'll fill it
  if (node.role === "form" && node.formMetadata && node.formMetadata.fields.length > 0) {
    const fieldValues = buildFormValues(node.formMetadata);
    return { type: "fillForm", formKey: node.key, fieldValues };
  }
  if (node.supportedActions.includes("invoke")) return { type: "invoke" };
  if (node.supportedActions.includes("expand")) return { type: "expand" };
  if (node.supportedActions.includes("toggle")) return { type: "toggle" };
  if (node.supportedActions.includes("focus")) return { type: "focus" };
  if (node.supportedActions.includes("scroll")) return { type: "scroll", direction: "down" };
  return { type: "invoke" };
}

/**
 * Generates test data for a form field based on its type and attributes.
 */
function generateTestValue(field: NonNullable<UniversalNode["formMetadata"]>["fields"][number]): string {
  const type = field.type.toLowerCase();
  const autocomplete = (field.autocomplete ?? "").toLowerCase();
  const name = (field.name ?? "").toLowerCase();
  const placeholder = (field.placeholder ?? "").toLowerCase();

  // Email fields
  if (type === "email" || autocomplete.includes("email") || name.includes("email") || placeholder.includes("email")) {
    return "test@example.com";
  }

  // Password fields
  if (type === "password" || autocomplete.includes("password") || name.includes("password") || placeholder.includes("password")) {
    return "TestPass123!";
  }

  // Phone fields
  if (type === "tel" || autocomplete.includes("tel") || name.includes("phone") || placeholder.includes("phone")) {
    return "555-123-4567";
  }

  // Name fields
  if (autocomplete.includes("name") || name.includes("name") || placeholder.includes("name")) {
    return "Test User";
  }

  // Address fields
  if (autocomplete.includes("address") || name.includes("address") || placeholder.includes("address")) {
    return "123 Test Street";
  }

  // City fields
  if (autocomplete.includes("city") || name.includes("city") || placeholder.includes("city")) {
    return "Test City";
  }

  // Zip/postal code
  if (autocomplete.includes("postal") || autocomplete.includes("zip") || name.includes("zip") || placeholder.includes("zip")) {
    return "12345";
  }

  // Country
  if (autocomplete.includes("country") || name.includes("country") || placeholder.includes("country")) {
    return "US";
  }

  // Credit card
  if (autocomplete.includes("cc") || name.includes("card") || placeholder.includes("card")) {
    return "4242 4242 4242 4242";
  }

  // Date fields
  if (type === "date" || placeholder.includes("date") || name.includes("date")) {
    return "2024-01-15";
  }

  // Number fields
  if (type === "number" || placeholder.includes("age") || name.includes("age") || name.includes("quantity") || name.includes("amount")) {
    return "25";
  }

  // Select/combobox - return first option if we had options, otherwise default
  if (type === "select" || type === "combobox") {
    return "option1";
  }

  // Checkbox
  if (type === "checkbox" || type === "switch") {
    return "true";
  }

  // Radio
  if (type === "radio") {
    return "option1";
  }

  // Textarea
  if (type === "textarea") {
    return "Test input for automated crawl";
  }

  // Default for text, search, url, etc.
  return "test";
}

/**
 * Builds a set of form field values for automated filling.
 */
function buildFormValues(formMetadata: UniversalNode["formMetadata"]): Record<string, string> {
  const values: Record<string, string> = {};
  if (!formMetadata) return values;

  for (const field of formMetadata.fields) {
    if (field.required || field.type !== "hidden") {
      values[field.name] = generateTestValue(field);
    }
  }
  return values;
}

function redactInputValues(
  values: Readonly<Record<string, string>>,
  fields: readonly InputField[],
): Record<string, string> {
  const sensitiveNames = new Set(
    fields.filter((f) => f.sensitive || f.type === "password").map((f) => f.name.toLowerCase()),
  );
  const redacted: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const kl = k.toLowerCase();
    const isSensitive =
      sensitiveNames.has(kl) ||
      kl.includes("password") ||
      kl.includes("pass") ||
      kl.includes("otp") ||
      kl.includes("secret") ||
      kl.includes("token") ||
      kl.includes("card") ||
      kl.includes("cvv") ||
      kl.includes("cvc");
    redacted[k] = isSensitive ? "[REDACTED]" : v;
  }
  return redacted;
}

function findMatchingFieldNode(
  nodes: readonly UniversalNode[],
  fieldName: string,
  fieldMeta: InputField | undefined,
  parentNode: UniversalNode,
): UniversalNode | undefined {
  const lowerField = fieldName.toLowerCase().trim();
  const sameFormNodes = nodes.filter(
    (n) => parentNode.role === "form" ? n.ownedByFormKey === parentNode.key :
      n.ownedByFormKey === parentNode.key ||
      n.context === parentNode.context ||
      n.context.split("#")[0] === parentNode.context.split("#")[0],
  );
  const pool = parentNode.role === "form" || sameFormNodes.length > 0 ? sameFormNodes : nodes;
  const inputPool = pool.filter(
    (n) =>
      n.supportedActions.includes("setValue") ||
      n.supportedActions.includes("select") ||
      n.supportedActions.includes("toggle"),
  );

  return (
    inputPool.find((n) => n.htmlName === fieldName) ??
    inputPool.find((n) => n.elementId === fieldName) ??
    inputPool.find((n) => n.testId === fieldName) ??
    inputPool.find((n) => n.name === fieldName) ??
    inputPool.find((n) => n.name.toLowerCase().trim() === lowerField) ??
    (fieldMeta?.type === "password"
      ? inputPool.find((n) => n.inputType?.toLowerCase() === "password")
      : undefined) ??
    (fieldMeta?.type === "email"
      ? inputPool.find(
          (n) =>
            n.inputType?.toLowerCase() === "email" ||
            n.htmlName?.toLowerCase().includes("email") ||
            n.name.toLowerCase().includes("email") ||
            n.name.toLowerCase().includes("user"),
        )
      : undefined) ??
    (lowerField === "username"
      ? inputPool.find(
          (n) =>
            n.inputType?.toLowerCase() === "email" ||
            n.inputType?.toLowerCase() === "text" ||
            n.role === "textbox",
        )
      : undefined) ??
    (fieldMeta?.placeholder
      ? inputPool.find((n) => n.ref.driverRef.includes(fieldMeta.placeholder!))
      : undefined)
  );
}

function emptyObservation(reason?: string): InteractionObservation {
  return {
    interactionAttempted: false,
    interactionSucceeded: false,
    interactionDetected: false,
    changeDetected: false,
    changeCorrelated: false,
    expectedBehaviourVerified: false,
    attributedErrors: [],
    attributionConfidence: "LOW",
    signals: [],
    ...(reason !== undefined ? { reason } : {}),
  };
}

function mapOutcomeToFindingMeta(
  outcome: Outcome,
): { readonly category: FindingCategory; readonly severity: FindingSeverity } | null {
  switch (outcome) {
    case "FAIL":
      return { category: "application-error", severity: "HIGH" };
    case "FLAKY":
      return { category: "flaky-control", severity: "MEDIUM" };
    case "OBSCURED":
      return { category: "obscured-control", severity: "MEDIUM" };
    case "DEAD":
      return { category: "dead-control", severity: "LOW" };
    case "RESTORE_FAILED":
      return { category: "restore-failure", severity: "MEDIUM" };
    case "PASS":
    case "BLOCKED":
    case "NOT_TESTED":
    case "SKIPPED":
      return null;
  }
}

function buildFindingFromOutcome(params: {
  readonly targetId: string;
  readonly node: UniversalNode;
  readonly action: UIAction;
  readonly path: readonly string[];
  readonly outcome: Outcome;
  readonly reason: string | undefined;
  readonly observation: InteractionObservation;
  readonly confirmed: boolean;
  readonly evidenceRef: string | undefined;
  readonly limitations: readonly string[];
}): Finding | null {
  const meta = mapOutcomeToFindingMeta(params.outcome);
  if (meta === null) {
    return null;
  }

  const firstError = params.observation.attributedErrors[0];
  const hasCrash = params.observation.signals.some((s) => s.kind === "process-crash");
  const category: FindingCategory = hasCrash ? "process-crash" : meta.category;
  const severity: FindingSeverity = hasCrash ? "CRITICAL" : meta.severity;
  const errorClassification = firstError
    ? `${firstError.source}:${firstError.category}`
    : params.outcome;
  const errorSummary =
    firstError?.message ?? params.reason ?? `Element interaction classified as ${params.outcome}`;

  const signature = {
    category,
    elementKey: params.node.key,
    targetId: params.targetId,
    pageContext: params.node.context,
    errorClassification,
    normalizedErrorMessage: errorSummary,
    interactionContext: describeAction(params.action),
  };

  return {
    id: buildFindingId(signature),
    category,
    severity,
    status: params.node.identityConfidence === "LOW" ? "REVIEW_REQUIRED" : "NEW",
    targetId: params.targetId,
    elementKey: params.node.key,
    elementName: params.node.name,
    elementRole: params.node.role,
    identityConfidence: params.node.identityConfidence,
    outcome: params.outcome,
    reproductionPath: [...params.path, `${params.node.role}:${params.node.name}`],
    errorSummary,
    attributionConfidence: params.observation.attributionConfidence,
    confirmed: params.confirmed,
    ...(params.evidenceRef !== undefined ? { evidenceRef: params.evidenceRef } : {}),
    limitations: [...params.limitations],
    signature,
  };
}

async function confirmInFreshSession(params: {
  readonly adapter: PlatformAdapter;
  readonly target: TargetDescriptor;
  readonly node: UniversalNode;
  readonly action: UIAction;
  readonly maxRetries: number;
  readonly activeProcessIdentity?: string;
}): Promise<Outcome | null> {
  let freshSession: AdapterSession | null = null;
  try {
    freshSession = await params.adapter.openSession(params.target);
    await freshSession.discover();
    const resolved = await freshSession.resolveNode(params.node);
    if (resolved === null) {
      return "NOT_TESTED";
    }
    const safety = evaluateSafety({
      target: params.target,
      node: resolved,
      action: params.action,
      capabilities: freshSession.adapterInfo.capabilities,
      ...(params.activeProcessIdentity !== undefined
        ? { activeProcessIdentity: params.activeProcessIdentity }
        : {}),
    });
    if (!safety.allowed) {
      return "BLOCKED";
    }
    const retryRes = await executeWithRetry({
      session: freshSession,
      node: resolved,
      action: params.action,
      maxRetries: params.maxRetries,
    });
    const observation = correlateSignals(resolved.key, retryRes.execution);
    return classifyOutcome(observation, true).outcome;
  } finally {
    if (freshSession !== null) {
      await freshSession.dispose();
    }
  }
}

interface HandleGatedElementParams {
  readonly session: AdapterSession;
  readonly node: UniversalNode;
  readonly action: UIAction;
  readonly actionId: string;
  readonly path: readonly string[];
  readonly depth: number;
  readonly clock: CrawlClock;
  readonly evidenceStore: EvidenceStore;
  readonly registerSensitiveValues: (values: readonly string[]) => void;
  readonly emitEvent: (event: DashboardCrawlEvent) => void;
  readonly options: CrawlOptions;
  readonly idCounter: () => number;
}

type HandleGatedElementResult =
  | "skipped"
  | "timeout"
  | "error"
  | "submitted"
  | Readonly<Record<string, string>>;

async function handleGatedElement(params: HandleGatedElementParams): Promise<HandleGatedElementResult> {
  const { session, node, action, actionId, path, depth, clock, evidenceStore, emitEvent, options, idCounter } = params;

  // Generate input fields based on gate type and context
  const fields = generateInputFields(node);
  const prompt = generatePrompt(node);

  const requestId = `input_${actionId}`;
  const inputRequest: InputRequest = {
    requestId,
    sessionId: session.sessionId,
    elementKey: node.key,
    gateType: node.gateType ?? "custom",
    prompt,
    fields,
    timeoutMs: 5 * 60 * 1000, // 5 minutes default
    allowSkip: true,
    createdAt: clock.isoNow(),
  };

  // Emit input requested event with full request object
  emitEvent({
    type: "input.requested",
    level: "info",
    category: "input",
    message: `Input requested for gated element: ${node.name || node.role} (${node.gateType})`,
    payload: {
      request: { ...inputRequest, status: "pending" },
      requestId,
      elementKey: node.key,
      elementName: node.name,
      elementRole: node.role,
      gateType: node.gateType,
      prompt,
      fields,
      timeoutMs: inputRequest.timeoutMs,
      allowSkip: inputRequest.allowSkip,
    },
  });

  try {
    // Request input from provider (dashboard)
    const response = await session.inputProvider!.requestInput(inputRequest);

    if (response.skipped) {
      emitEvent({
        type: "input.skipped",
        level: "info",
        category: "input",
        message: `User skipped input for ${node.name || node.role}`,
        payload: { requestId, elementKey: node.key },
      });
      return "skipped";
    }

    if (response.submitted) {
      params.registerSensitiveValues(Object.values(response.values));
      emitEvent({
        type: "input.responded",
        level: "info",
        category: "input",
        message: `User submitted input for ${node.name || node.role}`,
        payload: { requestId, elementKey: node.key, fieldCount: Object.keys(response.values).length },
      });
      return response.values;
    }

    emitEvent({
      type: "input.timeout",
      level: "warn",
      category: "input",
      message: `Input request timed out for ${node.name || node.role}`,
      payload: { requestId, elementKey: node.key },
    });
    return "timeout";
  } catch (err) {
    emitEvent({
      type: "input.timeout",
      level: "error",
      category: "input",
      message: `Input request failed for ${node.name || node.role}: ${err instanceof Error ? err.message : String(err)}`,
      payload: { requestId, elementKey: node.key, error: err instanceof Error ? err.message : String(err) },
    });
    return "error";
  }
}

function generateInputFields(node: UniversalNode): InputField[] {
  const context = node.gateContext ?? {};
  const contextFields = context.fields as InputField[] | undefined;
  if (Array.isArray(contextFields) && contextFields.length > 0) {
    return contextFields.map((f) => ({
      name: f.name,
      label: f.label || f.name,
      type: f.type,
      required: f.required,
      ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
      ...(f.options !== undefined ? { options: f.options } : {}),
      sensitive: f.sensitive || f.type === "password",
      ...(f.autocomplete !== undefined ? { autocomplete: f.autocomplete } : {}),
    }));
  }

  if (node.formMetadata && node.formMetadata.fields.length > 0) {
    return node.formMetadata.fields.map((f) => ({
      name: f.name,
      label: f.name || f.placeholder || f.type,
      type: (["text", "password", "email", "tel", "select", "checkbox", "hidden"].includes(f.type)
        ? f.type
        : "text") as InputField["type"],
      required: f.required,
      ...(f.placeholder ? { placeholder: f.placeholder } : {}),
      sensitive: f.type === "password",
      ...(f.autocomplete ? { autocomplete: f.autocomplete } : {}),
    }));
  }

  const fields: InputField[] = [];

  switch (node.gateType) {
    case "login":
      // Username/email field
      fields.push({
        name: "username",
        label: "Username or Email",
        type: "email",
        required: true,
        placeholder: context.usernamePlaceholder as string ?? "Enter username or email",
        sensitive: false,
        autocomplete: "username",
      });
      // Password field
      fields.push({
        name: "password",
        label: "Password",
        type: "password",
        required: true,
        placeholder: context.passwordPlaceholder as string ?? "Enter password",
        sensitive: true,
        autocomplete: "current-password",
      });
      // Optional: remember me checkbox
      if (context.hasRememberMe) {
        fields.push({
          name: "rememberMe",
          label: "Remember me",
          type: "checkbox",
          required: false,
          sensitive: false,
        });
      }
      break;

    case "otp":
      // OTP code field
      fields.push({
        name: "otp",
        label: `OTP Code (${context.otpLength ?? 6} digits)`,
        type: "text",
        required: true,
        placeholder: "Enter OTP code",
        sensitive: true,
        autocomplete: "one-time-code",
      });
      break;

    case "captcha":
      // For CAPTCHA, we can't automate - provide a text field for manual entry
      // or a checkbox to acknowledge
      fields.push({
        name: "captchaAcknowledged",
        label: "I have completed the CAPTCHA challenge",
        type: "checkbox",
        required: true,
        sensitive: false,
      });
      break;

    case "consent":
      // Cookie consent / terms acceptance
      fields.push({
        name: "consentGiven",
        label: "I accept the terms and conditions",
        type: "checkbox",
        required: true,
        sensitive: false,
      });
      break;

    case "payment":
      // Payment form - we don't collect actual payment info
      // Just acknowledge or provide test card fields
      fields.push({
        name: "paymentAcknowledged",
        label: "I have completed the payment step",
        type: "checkbox",
        required: true,
        sensitive: false,
      });
      break;

    case "custom":
    default:
      // Generic form fields from gateContext
      const customFields = context.fields as InputField[] | undefined;
      if (customFields && Array.isArray(customFields)) {
        fields.push(...customFields);
      } else {
        // Fallback: single text input
        fields.push({
          name: "value",
          label: "Enter value",
          type: "text",
          required: true,
          placeholder: "Enter required value",
          sensitive: false,
        });
      }
      break;
  }

  return fields;
}

function generatePrompt(node: UniversalNode): string {
  const gateType = node.gateType ?? "custom";
  const elementName = node.name ?? node.role;

  switch (gateType) {
    case "login":
      return `Please log in to continue crawling. The element "${elementName}" requires authentication.`;
    case "otp":
      return `Please enter the one-time password (OTP) to continue. The element "${elementName}" requires OTP verification.`;
    case "captcha":
      return `Please complete the CAPTCHA challenge to continue. The element "${elementName}" is protected by CAPTCHA.`;
    case "consent":
      return `Please accept the consent/terms to continue. The element "${elementName}" requires consent.`;
    case "payment":
      return `Please complete the payment step to continue. The element "${elementName}" requires payment.`;
    case "custom":
    default:
      return `Human input required for "${elementName}". This element cannot be interacted with automatically.`;
  }
}

/**
 * Executes a deterministic, safety-gated UI crawl using an injected PlatformAdapter.
 * Contains zero platform-specific or AI imports.
 */
export async function runCrawl(options: CrawlOptions): Promise<CrawlReport> {
  const clock = options.clock ?? SYSTEM_CLOCK;
  const startedMs = clock.nowMs();
  const startedAt = clock.isoNow();
  const runId = options.target.evidence?.runId ?? clock.generateRunId();
  const maxDurationMs = options.limits.maxRunMinutes * 60_000;

  // Initialize evidence store
  const evidenceStore = new EvidenceStore({
    runId,
    outputDir: options.target.evidence?.outputDir ?? "reports",
    maxRawCdpEvents: 100000,
    maxNormalizedEvents: 50000,
    captureRequestBodies: options.target.evidence?.diagnostics?.captureRequestBodies ?? false,
    captureResponseBodies: options.target.evidence?.diagnostics?.captureResponseBodies ?? false,
    maxBodyBytes: options.target.evidence?.diagnostics?.maxBodyBytes ?? 1024 * 1024,
    redactSensitiveData: true,
  });
  await evidenceStore.initialize();
  const knownSecrets = new Set<string>();
  let inputValuesSubmitted = false;
  const registerSensitiveValues = (values: readonly string[]) => {
    evidenceStore.registerSensitiveValues(values);
    for (const value of values) if (value.length >= 3) knownSecrets.add(value);
    if (!inputValuesSubmitted && values.some((value) => value.length > 0)) {
      inputValuesSubmitted = true;
      limitations.push("Screenshots suppressed after interactive input because submitted values may appear outside maskable controls");
    }
  };

  let session: AdapterSession | null = null;
  const coverage = new CoverageTracker();
  const outcomes: ElementOutcomeRecord[] = [];
  const findings: Finding[] = [];
  const allErrors: ErrorRecord[] = [];
  const evidenceRefs = new Set<string>();
  const limitations: string[] = [];
  const testedOrFailedKeys = new Set<string>();

  // Track action contexts for analysis
  const actionContexts: ActionContext[] = [];
  const normalizedEvents: NormalizedEvent[] = [];
  const recordActionSignals = async (actionId: string, observation: InteractionObservation): Promise<void> => {
    for (const signal of observation.signals) {
      const diagnosticId = nextId("signal");
      const event: NormalizedEvent = {
        diagnosticId, runId, targetId: options.target.id, actionId,
        timestamp: clock.isoNow(), monotonicTimestamp: clock.nowMs(),
        category: signal.kind === "network-blocked" ? "network" : signal.kind === "navigation" || signal.kind === "url-change" ? "navigation" : "dom",
        severity: signal.kind === "network-blocked" ? "warning" : "info",
        source: signal.kind === "network-blocked" ? "safety-policy-blocked" : "application",
        summary: signal.detail,
        rawEvidenceId: diagnosticId,
      };
      normalizedEvents.push(event);
      await evidenceStore.writeNormalizedEvent(event);
      await evidenceStore.writeCorrelation({ correlationId: nextId("correlation"), runId,
        actionId, diagnosticId, reason: "explicit", confidence: "high",
        description: "Signal returned by the action execution and attributed to this action" });
    }
  };
  const consoleMessages: ConsoleMessageEvidence[] = [];
  const exceptions: ExceptionEvidence[] = [];
  const networkRequests: NetworkRequestEvidence[] = [];
  const graphNodes = new Map<string, BehaviorGraphNode>();
  const graphEdges: BehaviorGraphEdge[] = [];
  const graphEdgeKeys = new Set<string>();

  // Deterministic ID generator using counter only (not clock) for cross-run determinism
  let idCounter = 0;
  const nextId = (prefix: string) => `${prefix}_${idCounter++}`;

  let completionStatus: CompletionStatus = "COMPLETED";
  let completionReason: string | undefined;
  let safetyCoverage = evaluateSafetyCoverage([]);
  let adapterInfo = options.adapter.info;

  const emitEvent = (event: DashboardCrawlEvent) => {
    try {
      options.onDashboardEvent?.(redactEvidenceValue(event, [...knownSecrets]) as DashboardCrawlEvent);
    } catch {
      // Never allow dashboard telemetry callbacks to abort or crash a crawl
    }
  };

  emitEvent({
    type: "crawl.started",
    level: "info",
    category: "lifecycle",
    message: `Started crawl ${runId} for ${options.target.entryPoint}`,
    payload: { runId, targetId: options.target.id, entryPoint: options.target.entryPoint },
  });

  try {
    try {
      session = await options.adapter.openSession(options.target);
    } catch (err) {
      if (err instanceof RunBlockedError) {
        completionStatus = "RUN_BLOCKED";
        completionReason = err.message;
        const finishedMs = clock.nowMs();
        const finishedAt = clock.isoNow();
        await evidenceStore.finalize(options.target, options.configHash, limitations, REPORT_SCHEMA_VERSION, TOOL_VERSION);
        return redactCrawlReport({
          schemaVersion: REPORT_SCHEMA_VERSION,
          toolVersion: TOOL_VERSION,
          adapter: adapterInfo,
          platform: options.target.platform,
          ...(options.target.buildId !== undefined ? { applicationBuildId: options.target.buildId } : {}),
          configHash: options.configHash,
          profile: options.profile,
          targetId: options.target.id,
          targetEntryPoint: options.target.entryPoint,
          verificationLevel: options.target.safety.verificationLevel,
          safetyCoverage,
          completionStatus,
          completionReason,
          coverage: coverage.buildReport(),
          elementOutcomes: outcomes,
          findings,
          attributedErrors: allErrors,
          evidenceReferences: [],
          limitations,
          operational: {
            runId,
            startedAt,
            finishedAt,
            durationMs: Math.max(0, finishedMs - startedMs),
          },
        });
      }
      throw err;
    }

    adapterInfo = session.adapterInfo;
    const activeSession = session;
    if (options.target.evidence?.screenshots !== false && !activeSession.adapterInfo.capabilities.screenshots) {
      limitations.push(`Screenshots unsupported by adapter "${activeSession.adapterInfo.kind}"; sensitive-region masking is not verified`);
    }
    const liveFramesCaptureDisabled = options.target.evidence?.screenshots === false;
    const liveFramesMasked = (options.target.evidence?.screenshotMasks?.length ?? 0) > 0;
    const liveFramesNeedInputProtection = activeSession.inputProvider !== undefined;
    if (liveFramesCaptureDisabled) limitations.push("Live browser frames suppressed because screenshot capture is disabled");
    if (liveFramesMasked) limitations.push("Live browser frames suppressed because screenshot masks cannot be applied to the volatile stream");
    if (liveFramesNeedInputProtection) limitations.push("Live browser frames suppressed for interactive input sessions because volatile pixels cannot be redacted safely");
    const unsubscribeLiveFrames =
      options.onDashboardEvent !== undefined && !liveFramesCaptureDisabled && !liveFramesMasked &&
      !liveFramesNeedInputProtection && typeof activeSession.subscribeLiveFrames === "function"
        ? activeSession.subscribeLiveFrames((frame) => {
            emitEvent({
              type: "browser.frame",
              level: "debug",
              category: "screenshot",
              message: `Viewport frame at ${frame.url}`,
              payload: { data: frame.data, mimeType: frame.mimeType, url: frame.url },
            });
          })
        : undefined;
    const protections = await activeSession.getSafetyCoverage();
    safetyCoverage = evaluateSafetyCoverage(protections);
    if (safetyCoverage.unavailableProtections.length > 0) {
      limitations.push(
        `Unavailable safety protections: ${safetyCoverage.unavailableProtections.join(", ")}`,
      );
    }

    // Check for enhanced screenshot capability
    const hasEnhancedScreenshots =
      activeSession.adapterInfo.capabilities.screenshots &&
      typeof activeSession.captureScreenshotEvidence === "function";

    if (!safetyCoverage.fullCoverage) {
      completionStatus = "RUN_BLOCKED";
      completionReason = `Missing required safety protections: ${safetyCoverage.missingRequiredProtections.join(", ")}`;
    } else if (!activeSession.adapterInfo.capabilities.discovery) {
      completionStatus = "RUN_BLOCKED";
      completionReason = `Adapter "${activeSession.adapterInfo.kind}" does not support UI discovery`;
    } else {
      const queue = new ExplorationQueue({
        maxDepth: options.limits.maxDepth,
        maxRediscoveryPerState: options.limits.maxRediscoveryPerState,
      });
      const seenPageLocations = new Set<string>();

      const markUnexploredControls = (nodes: readonly UniversalNode[], reason: string): number => {
        let count = 0;
        for (const node of nodes) {
          if (!node.interactive || coverage.wasDiscovered(node.key)) continue;
          const record: ElementOutcomeRecord = {
            elementKey: node.key,
            name: node.name,
            role: node.role,
            context: node.context,
            identityConfidence: node.identityConfidence,
            action: selectPrimaryAction(node),
            outcome: "NOT_TESTED",
            reason,
            observation: emptyObservation(reason),
          };
          outcomes.push(record);
          coverage.recordOutcome(record);
          count += 1;
        }
        return count;
      };

      const enqueueSnapshot = (
        snapshotNodes: readonly UniversalNode[],
        location: string,
        depth: number,
        path: readonly string[],
        isRediscovery: boolean,
      ): { enqueuedAny: boolean; fingerprint: string } => {
        const flat = flattenNodes(snapshotNodes);
        const fingerprint = fingerprintState(location, flat);
        if (!graphNodes.has(fingerprint)) {
          graphNodes.set(fingerprint, {
            id: fingerprint,
            location,
            stateFingerprint: fingerprint,
            nodeCount: flat.length,
            interactiveCount: flat.filter((n) => n.interactive).length,
            findingsCount: 0,
          });
          emitEvent({
            type: "graph.updated",
            level: "debug",
            category: "navigation",
            message: `Graph node recorded for ${location}`,
            payload: { nodes: [...graphNodes.values()], edges: graphEdges },
          });
        }
        if (!seenPageLocations.has(location) && seenPageLocations.size >= (options.limits.maxPages ?? Number.POSITIVE_INFINITY)) {
          const reason = `Exploration incomplete: maxPages limit (${options.limits.maxPages}) reached`;
          markUnexploredControls(flat, reason);
          coverage.recordDiscovered(flat.map((node) => node.key), depth, isRediscovery);
          limitations.push(reason);
          completionStatus = "LIMIT_REACHED";
          completionReason ??= reason;
          return { enqueuedAny: false, fingerprint };
        }
        seenPageLocations.add(location);
        const withinRediscoveryLimit = queue.recordStateDiscovery(fingerprint);
        if (!withinRediscoveryLimit) {
          const reason = `maxRediscoveryPerState guard (${options.limits.maxRediscoveryPerState}) stopped repeated discovery of an unchanged state`;
          const prunedCount = markUnexploredControls(flat, reason);
          limitations.push(reason);
          if (prunedCount > 0) {
            completionStatus = "LIMIT_REACHED";
            completionReason ??= reason;
          }
        }
        coverage.recordDiscovered(
          flat.map((n) => n.key),
          depth,
          isRediscovery,
        );
        emitEvent({
          type: "page.discovered",
          level: "info",
          category: "navigation",
          message: `Discovered ${flat.length} nodes at ${location}`,
          payload: { location, nodeCount: flat.length, depth, isRediscovery },
        });
        if (!withinRediscoveryLimit) {
          return { enqueuedAny: false, fingerprint };
        }
        const gatedFormKeys = new Set(
          flat
            .filter((n) => n.role === "form" && n.gated && n.interactive)
            .map((n) => n.key),
        );
        const nonCustomGatedFormKeys = new Set(
          flat
            .filter((n) => n.role === "form" && n.gated && n.interactive && n.gateType !== "custom")
            .map((n) => n.key),
        );
        // Prioritize gated forms/gates before outgoing navigation links when interactive input is active,
        // so the crawler collects credentials/submits forms on the current route before navigating away.
        const orderedNodes = activeSession.inputProvider
          ? [
              ...flat.filter((n) => n.gated && n.gateType !== "custom"),
              ...flat.filter((n) => !(n.gated && n.gateType !== "custom") && n.role !== "link"),
              ...flat.filter((n) => !(n.gated && n.gateType !== "custom") && n.role === "link"),
            ]
          : flat;
        let enqueuedAny = false;
        for (const node of orderedNodes) {
          if (!node.interactive) {
            continue;
          }
          if (
            node.ownedByFormKey &&
            (activeSession.inputProvider
              ? gatedFormKeys.has(node.ownedByFormKey)
              : nonCustomGatedFormKeys.has(node.ownedByFormKey))
          ) {
            // Controls owned by a gated form are handled with the form or gated behind it when unauthenticated
            continue;
          }
          if (!matchesFeatureScope(node.context || location, options.featureScope)) {
            continue;
          }
          if (
            queue.enqueue({
              node,
              action: selectPrimaryAction(node),
              depth,
              path,
              stateFingerprint: fingerprint,
              location,
            })
          ) {
            enqueuedAny = true;
          }
        }
        return { enqueuedAny, fingerprint };
      };

      const initialSnapshot = await activeSession.discover();
      if (initialSnapshot.scrollLimitReached === true) {
        coverage.markScrollLimitReached();
        limitations.push("Exploration incomplete: scroll limit reached during discovery");
      }
      const initialState = enqueueSnapshot(initialSnapshot.nodes, initialSnapshot.location, 0, [initialSnapshot.location], false);
      let activeStateFingerprint: string | undefined = initialState.fingerprint;
      let expectedTargetOrigin: string | undefined;
      try {
        const entryUrl = new URL(options.target.entryPoint);
        if (entryUrl.protocol === "http:" || entryUrl.protocol === "https:") {
          expectedTargetOrigin = entryUrl.origin;
        }
      } catch {
        // Native targets have no browser origin to compare.
      }
      const verifyExpectedResult = async (
        node: UniversalNode,
        observation: InteractionObservation,
        outcome: Outcome,
        knownSnapshot?: StateSnapshot,
      ): Promise<{ observation: InteractionObservation; snapshot?: StateSnapshot }> => {
        const criterion = options.target.successCriteria?.find((entry) => entry.actionKey === node.key);
        if (criterion === undefined) {
          return { observation: withExpectedOutcome(observation, evaluateExpectedOutcome(undefined)) };
        }
        if (!criterion.expectedPath && !criterion.expectedVisibleTestId && !criterion.expectedState) {
          return { observation: withExpectedOutcome(observation, evaluateExpectedOutcome(criterion)) };
        }
        if (outcome !== "PASS" || !observation.interactionSucceeded) {
          return {
            observation: withExpectedOutcome(
              observation,
              evaluateExpectedOutcome(criterion, undefined, "Action did not pass; expected state was not checked"),
            ),
          };
        }
        try {
          let snapshot = knownSnapshot ?? await activeSession.discover();
          let verification = evaluateExpectedOutcome(criterion, snapshot, undefined, expectedTargetOrigin);
          const deadline = Date.now() + 2_000;
          while (
            verification.status !== "VERIFIED" &&
            Date.now() < deadline &&
            !options.abortSignal?.aborted
          ) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            snapshot = await activeSession.discover();
            verification = evaluateExpectedOutcome(criterion, snapshot, undefined, expectedTargetOrigin);
          }
          return {
            observation: withExpectedOutcome(observation, verification),
            snapshot,
          };
        } catch {
          return {
            observation: withExpectedOutcome(
              observation,
              evaluateExpectedOutcome(criterion, undefined, "Post-action discovery failed"),
            ),
          };
        }
      };

      const visualBaselinePath = options.target.evidence?.visualBaselinePath;
      let initialScreenshotCaptured = false;
      // Capture initial screenshot if enhanced screenshots available
      if (hasEnhancedScreenshots && !inputValuesSubmitted && options.target.evidence?.screenshotConfig?.initial !== false) {
        const screenshot = await activeSession.captureScreenshotEvidence!({
          targetId: options.target.id,
          captureMode: "initial",
          url: initialSnapshot.location,
        });
        if (screenshot) {
          initialScreenshotCaptured = true;
          await evidenceStore.recordScreenshot(screenshot);
          evidenceRefs.add(screenshot.filePath);
          if (visualBaselinePath) {
            const comparison = await compareInitialVisualBaseline({
              baselinePath: visualBaselinePath,
              screenshot,
              outputDir: options.target.evidence?.outputDir ?? "reports",
              runId,
            });
            if (comparison.status === "unsupported") {
              limitations.push(comparison.reason);
            } else {
              evidenceRefs.add(comparison.evidencePath);
              if (comparison.diff.changed) {
                const signature = {
                  category: "visual-regression" as const,
                  elementKey: "initial-page",
                  targetId: options.target.id,
                  pageContext: initialSnapshot.location,
                  errorClassification: "visual-difference",
                  normalizedErrorMessage: "Initial page differs from configured visual baseline",
                  interactionContext: "initial screenshot",
                };
                findings.push({
                  id: buildFindingId(signature), category: "visual-regression", severity: "MEDIUM",
                  status: "NEW", targetId: options.target.id, elementKey: "initial-page",
                  elementName: "Initial page", elementRole: "page", identityConfidence: "MEDIUM",
                  outcome: "FAIL", reproductionPath: [initialSnapshot.location],
                  errorSummary: `Initial screenshot differs from baseline in ${comparison.diff.changedPixels} of ${comparison.diff.totalPixels} pixels (${(comparison.diff.changedRatio * 100).toFixed(2)}%).`,
                  attributionConfidence: "LOW", confirmed: false,
                  evidenceRef: comparison.evidencePath,
                  limitations: ["Pixel difference is observed; human review is needed to determine whether it is a regression."],
                  signature,
                });
              }
            }
          }
          emitEvent({
            type: "screenshot.captured",
            level: "info",
            category: "screenshot",
            message: `Captured initial screenshot (${screenshot.evidenceId})`,
            payload: { evidenceId: screenshot.evidenceId, url: screenshot.url, captureMode: screenshot.captureMode },
          });
        }
      }
      if (visualBaselinePath && !initialScreenshotCaptured) {
        limitations.push("Visual baseline comparison unsupported: the initial screenshot was not captured.");
      }

      let interactionsUsed = 0;

      while (queue.size() > 0) {
        if (options.abortSignal?.aborted) {
          completionStatus = "LIMIT_REACHED";
          completionReason = "Cancelled by user";
          break;
        }
        if (interactionsUsed >= options.limits.maxInteractions) {
          completionStatus = "LIMIT_REACHED";
          completionReason = `Reached maxInteractions limit (${options.limits.maxInteractions})`;
          break;
        }
        if (clock.nowMs() - startedMs >= maxDurationMs) {
          completionStatus = "LIMIT_REACHED";
          completionReason = `Reached maxRunMinutes limit (${options.limits.maxRunMinutes})`;
          break;
        }

        const item = queue.dequeue();
        if (item === undefined) break;

        // A queued action belongs to the state in which it was discovered. Restore
        // only reproducible URL/baseline states; never replay UI transitions to
        // manufacture a dialog or menu state.
        if (!item.node.gated && activeStateFingerprint !== item.stateFingerprint) {
          let current = await activeSession.discover();
          let currentNodes = flattenNodes(current.nodes);
          let currentFingerprint = fingerprintState(current.location, currentNodes);
          const isControlActive = (nodes: readonly UniversalNode[]): boolean =>
            nodes.some((node) => node.key === item.node.key && node.visible && node.enabled && node.interactive);
          activeStateFingerprint = currentFingerprint;
          let recoveryFailure: string | undefined;
          if (currentFingerprint !== item.stateFingerprint && !isControlActive(currentNodes)) {
            if (item.stateFingerprint === initialState.fingerprint && activeSession.adapterInfo.capabilities.stateRestore) {
              const restored = await safeRestoreState(activeSession);
              if (restored.ok) {
                current = await activeSession.discover();
                currentNodes = flattenNodes(current.nodes);
                currentFingerprint = fingerprintState(current.location, currentNodes);
              } else {
                recoveryFailure = `Adapter state restore failed: ${restored.reason ?? "unknown reason"}`;
              }
            }
            if (currentFingerprint !== item.stateFingerprint && !isControlActive(currentNodes) && item.location && activeSession.navigate) {
              try {
                const destination = new URL(item.location);
                const entry = new URL(options.target.entryPoint);
                if (destination.origin === entry.origin || options.target.allowedOrigins.includes(destination.origin)) {
                  await activeSession.navigate(item.location);
                  current = await activeSession.discover();
                  currentNodes = flattenNodes(current.nodes);
                  currentFingerprint = fingerprintState(current.location, currentNodes);
                }
              } catch (error) {
                recoveryFailure = `Allowed URL recovery failed: ${error instanceof Error ? error.message : String(error)}`;
              }
            }
          }
          if (currentFingerprint !== item.stateFingerprint && !isControlActive(currentNodes)) {
            const reason = recoveryFailure ?? "Discovered UI state is no longer active and cannot be restored safely";
            if (recoveryFailure) limitations.push(`Exploration incomplete: ${recoveryFailure}`);
            const rec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: recoveryFailure ? "RESTORE_FAILED" : "NOT_TESTED",
              reason,
              observation: emptyObservation(reason),
            };
            outcomes.push(rec);
            coverage.recordOutcome(rec);
            continue;
          }
          activeStateFingerprint = currentFingerprint;
        }

        emitEvent({
          type: "interaction.started",
          level: "info",
          category: "interaction",
          message: `Executing ${describeAction(item.action)} on "${item.node.name || item.node.role}"`,
          payload: {
            elementKey: item.node.key,
            elementName: item.node.name,
            elementRole: item.node.role,
            actionType: item.action.type,
            url: item.node.context,
          },
        });

        // Handle gated elements without an interactive InputProvider:
        // do not click login/OTP/CAPTCHA/payment controls unauthenticated and falsely mark them DEAD.
        if (item.node.gated && !activeSession.inputProvider && item.node.gateType !== "custom") {
          const reason = `Gated ${item.node.gateType ?? "interactive"} element requires human input (enable Interactive Input to prompt)`;
          const obs = emptyObservation(reason);
          const rec: ElementOutcomeRecord = {
            elementKey: item.node.key,
            name: item.node.name,
            role: item.node.role,
            context: item.node.context,
            identityConfidence: item.node.identityConfidence,
            action: item.action,
            outcome: "NOT_TESTED",
            reason,
            observation: obs,
          };
          outcomes.push(rec);
          coverage.recordOutcome(rec);
          continue;
        }

        // Handle gated elements - request human input if needed
        let humanInputValues: Readonly<Record<string, string>> | undefined;
        if (item.node.gated && activeSession.inputProvider) {
          // Verify the gated form/element is actually present on the current view before prompting the user;
          // if the browser navigated away to another route, try returning to item.location first.
          const isGatedNodeActive = (nodes: readonly UniversalNode[]): boolean => {
            if (nodes.some((n) => n.key === item.node.key && n.visible && n.enabled)) return true;
            if (item.node.role === "form") {
              const btnKey = item.node.formMetadata?.submitButtonKey;
              if (btnKey && nodes.some((n) => n.key === btnKey && n.visible && n.enabled)) return true;
            }
            return false;
          };

          let preCheckSnap = await activeSession.discover();
          let preCheckFlat = flattenNodes(preCheckSnap.nodes);

          if (
            !isGatedNodeActive(preCheckFlat) &&
            item.location &&
            preCheckSnap.location !== item.location &&
            activeSession.navigate
          ) {
            let canReturn = false;
            try {
              const targetUrl = new URL(item.location);
              const entryUrl = new URL(options.target.entryPoint);
              canReturn =
                targetUrl.origin === entryUrl.origin ||
                options.target.allowedOrigins.includes(targetUrl.origin);
            } catch {
              canReturn = false;
            }
            if (canReturn) {
              await activeSession.navigate(item.location).catch(() => {});
              preCheckSnap = await activeSession.discover();
              preCheckFlat = flattenNodes(preCheckSnap.nodes);
            }
          }

          if (!isGatedNodeActive(preCheckFlat)) {
            const staleReason = "Gated element is not active on the current view";
            const obs = emptyObservation(staleReason);
            const rec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: "NOT_TESTED",
              reason: staleReason,
              observation: obs,
            };
            outcomes.push(rec);
            coverage.recordOutcome(rec);
            continue;
          }

          const inputResult = await handleGatedElement({
            session: activeSession,
            node: item.node,
            action: item.action,
            actionId: `action_${interactionsUsed}_${idCounter++}`,
            path: item.path,
            depth: item.depth,
            clock,
            evidenceStore,
            registerSensitiveValues,
            emitEvent,
            options,
            idCounter: () => idCounter++,
          });

          // If user skipped, record as SKIPPED and continue
          if (inputResult === "skipped") {
            const obs = emptyObservation("Skipped by user");
            const rec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: "SKIPPED",
              reason: "User skipped gated element",
              observation: obs,
            };
            outcomes.push(rec);
            coverage.recordOutcome(rec);
            continue;
          }

          // If timeout or error, record as BLOCKED and continue
          if (inputResult === "timeout" || inputResult === "error") {
            const obs = emptyObservation(inputResult === "timeout" ? "Input request timed out" : "Input request failed");
            const rec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: "BLOCKED",
              reason: inputResult === "timeout" ? "Input request timed out" : "Input request failed",
              observation: obs,
            };
            outcomes.push(rec);
            coverage.recordOutcome(rec);
            continue;
          }

          if (inputResult !== "submitted" && typeof inputResult === "object" && inputResult !== null) {
            humanInputValues = inputResult;
          }
        }

        if (humanInputValues !== undefined) {
          const generatedFields = generateInputFields(item.node);
          const redactedMap = redactInputValues(humanInputValues, generatedFields);
          const actionId = `action_${interactionsUsed}_${idCounter++}`;
          const actionContext: ActionContext = {
            runId,
            actionId,
            targetId: options.target.id,
            elementId: item.node.key,
            actionType: item.action.type,
            actionParams: { type: item.action.type, redactedFields: redactedMap },
            startedAt: clock.isoNow(),
            urlBefore: item.node.context,
            dispatchState: "uncertain",
          };
          actionContexts.push(actionContext);
          await evidenceStore.writeActionContext(actionContext);
          interactionsUsed += 1;

          const currentSnapshot = await activeSession.discover();
          const flatCurrent = flattenNodes(currentSnapshot.nodes);
          let allFieldsApplied = true;
          let nonEmptyInputCount = 0;
          let matchedFieldCount = 0;

          for (const [fieldName, rawValue] of Object.entries(humanInputValues)) {
            if (rawValue === undefined || rawValue === "") continue;
            nonEmptyInputCount += 1;
            const fieldMeta = generatedFields.find((f) => f.name === fieldName);
            const fieldNode = findMatchingFieldNode(flatCurrent, fieldName, fieldMeta, item.node);
            if (!fieldNode) {
              allFieldsApplied = false;
              continue;
            }
            matchedFieldCount += 1;
            let fieldAction: UIAction | null = null;
            if (fieldNode.role === "checkbox" || fieldNode.role === "switch") {
              if (rawValue === "true") {
                fieldAction = { type: "toggle" };
              }
            } else if (fieldNode.role === "combobox" && fieldNode.supportedActions.includes("select")) {
              fieldAction = { type: "select", value: rawValue };
            } else if (fieldNode.supportedActions.includes("setValue")) {
              fieldAction = { type: "setValue", value: rawValue };
            }
            if (!fieldAction) continue;

            const fieldSafety = evaluateSafety({
              target: options.target,
              node: fieldNode,
              action: fieldAction,
              capabilities: activeSession.adapterInfo.capabilities,
              humanAuthorizedInput: true,
              ...(options.activeProcessIdentity !== undefined
                ? { activeProcessIdentity: options.activeProcessIdentity }
                : {}),
            });
            if (!fieldSafety.allowed) {
              allFieldsApplied = false;
              continue;
            }

            const fieldRes = await executeWithRetry({
              session: activeSession,
              node: fieldNode,
              action: fieldAction,
              maxRetries: options.limits.maxElementRetries,
            });
            if (!fieldRes.execution.succeeded) {
              allFieldsApplied = false;
            }
          }

          if (nonEmptyInputCount > 0 && matchedFieldCount === 0) {
            allFieldsApplied = false;
          }

          const submitNode =
            item.node.role === "form"
              ? (item.node.formMetadata?.submitButtonKey
                  ? flatCurrent.find((n) => n.key === item.node.formMetadata!.submitButtonKey)
                  : undefined) ??
                flatCurrent.find(
                  (n) =>
                    n.ownedByFormKey === item.node.key &&
                    (n.role === "button" || n.inputType === "submit"),
                )
              : flatCurrent.find((n) => n.key === item.node.key) ?? item.node;

          let gatedObservation = emptyObservation(
            allFieldsApplied ? "Human input applied" : "Failed to apply one or more human input fields",
          );
          let gatedOutcome: Outcome = allFieldsApplied ? "PASS" : "FAIL";
          let gatedReason: string | undefined = allFieldsApplied
            ? undefined
            : "Failed to apply one or more human input fields";
          let gatedEvidenceRef: string | undefined;

          if (!submitNode && item.node.role === "form") {
            gatedOutcome = allFieldsApplied ? "NOT_TESTED" : "FAIL";
            gatedReason = allFieldsApplied
              ? "Submit button not found for gated form"
              : "Gated form fields and submit button not found on current page";
            gatedObservation = emptyObservation(gatedReason);
          } else if (submitNode && allFieldsApplied) {
            const submitSafety = evaluateSafety({
              target: options.target,
              node: submitNode,
              action: { type: "invoke" },
              capabilities: activeSession.adapterInfo.capabilities,
              humanAuthorizedInput: true,
              ...(options.activeProcessIdentity !== undefined
                ? { activeProcessIdentity: options.activeProcessIdentity }
                : {}),
            });
            if (!submitSafety.allowed) {
              gatedOutcome = "BLOCKED";
              gatedReason = submitSafety.reason;
              gatedObservation = emptyObservation(submitSafety.reason);
            } else {
              const submitRes = await executeWithRetry({
                session: activeSession,
                node: submitNode,
                action: { type: "invoke" },
                maxRetries: options.limits.maxElementRetries,
              });
              gatedObservation = correlateSignals(submitNode.key, submitRes.execution);
              await recordActionSignals(actionId, gatedObservation);
              for (const err of gatedObservation.attributedErrors) {
                allErrors.push(redactErrorRecord(err));
              }
              const classifiedGated = classifyOutcome(gatedObservation, true);
              gatedOutcome = classifiedGated.outcome;
              gatedReason = classifiedGated.reason;
              gatedEvidenceRef = submitRes.execution.evidenceRef;
              const blockedRequest = gatedObservation.signals.find(signal => signal.kind === "network-blocked");
              if (blockedRequest) {
                gatedOutcome = "BLOCKED";
                gatedReason = blockedRequest.detail;
                emitEvent({
                  type: "network.failure", level: "warn", category: "network",
                  message: redactText(blockedRequest.detail),
                  payload: { actionId, elementKey: item.node.key, blockedBySafetyGuard: true },
                });
              }
              testedOrFailedKeys.add(submitNode.key);
            }
          }

          const isAuthGate = item.node.gateType === "login" || item.node.gateType === "otp";
          const verifiedGated = await verifyExpectedResult(item.node, gatedObservation, gatedOutcome);
          gatedObservation = verifiedGated.observation;
          if (isAuthGate) {
            const selector = options.target.auth?.expectedAuthenticatedSelector;
            if (gatedOutcome === "PASS" && selector) {
              try {
                if (activeSession.isSelectorVisible === undefined) {
                  gatedObservation = withExpectedOutcome(gatedObservation, {
                    status: "NOT_VERIFIED", reason: "Adapter cannot verify the authenticated selector",
                  });
                } else if (await activeSession.isSelectorVisible(selector)) {
                  if (gatedObservation.expectedOutcome?.status === "NOT_CONFIGURED") {
                    gatedObservation = withExpectedOutcome(gatedObservation, {
                      status: "VERIFIED", reason: "Expected authenticated selector is visible",
                    });
                  }
                } else {
                  gatedObservation = withExpectedOutcome(gatedObservation, {
                    status: "NOT_VERIFIED", reason: "Expected authenticated selector is not visible",
                  });
                }
              } catch {
                gatedObservation = withExpectedOutcome(gatedObservation, {
                  status: "NOT_VERIFIED", reason: "Authenticated selector check failed",
                });
              }
            } else if (gatedObservation.expectedOutcome?.status === "NOT_CONFIGURED") {
              gatedObservation = withExpectedOutcome(gatedObservation, {
                status: "NOT_VERIFIED", reason: "No authenticated-state check is configured",
              });
            }
          }

          const rec: ElementOutcomeRecord = {
            elementKey: item.node.key,
            name: item.node.name,
            role: item.node.role,
            context: item.node.context,
            identityConfidence: item.node.identityConfidence,
            action: item.action,
            outcome: gatedOutcome,
            ...(gatedReason !== undefined ? { reason: gatedReason } : {}),
            observation: gatedObservation,
            ...(gatedEvidenceRef !== undefined ? { evidenceRef: gatedEvidenceRef } : {}),
          };
          outcomes.push(rec);
          coverage.recordOutcome(rec);
          if (gatedOutcome === "PASS" || gatedOutcome === "FAIL") {
            testedOrFailedKeys.add(item.node.key);
          }

          const maybeFinding = buildFindingFromOutcome({
            targetId: options.target.id,
            node: item.node,
            action: item.action,
            path: item.path,
            outcome: gatedOutcome,
            reason: gatedReason,
            observation: gatedObservation,
            confirmed: false,
            evidenceRef: gatedEvidenceRef,
            limitations,
          });
          if (maybeFinding !== null) {
            findings.push(maybeFinding);
          }

          if (
            (gatedObservation.changeDetected || (isAuthGate && gatedOutcome === "PASS")) &&
            (item.depth < options.limits.maxDepth || (isAuthGate && options.limits.maxDepth > 0))
          ) {
            const nextSnapshot = verifiedGated.snapshot ?? await activeSession.discover();
            const unlockedDepth =
              isAuthGate && nextSnapshot.location !== currentSnapshot.location
                ? 0
                : Math.min(item.depth + 1, options.limits.maxDepth);
            const rediscovered = enqueueSnapshot(
              nextSnapshot.nodes,
              nextSnapshot.location,
              unlockedDepth,
              [...item.path, `input:${item.node.name || item.node.role}`],
              true,
            );
            activeStateFingerprint = rediscovered.fingerprint;
            if (rediscovered.enqueuedAny) {
              queue.prioritizeState(rediscovered.fingerprint);
            }
            const edgeKey = `${item.stateFingerprint}|${rediscovered.fingerprint}|${item.node.key}`;
            if (!graphEdgeKeys.has(edgeKey)) {
              graphEdgeKeys.add(edgeKey);
              graphEdges.push({
                id: `edge_${graphEdges.length + 1}`,
                from: item.stateFingerprint,
                to: rediscovered.fingerprint,
                actionLabel: `${describeAction(item.action)} (human input)`,
                elementKey: item.node.key,
                outcome: gatedOutcome,
                observed: true,
              });
              emitEvent({
                type: "graph.updated",
                level: "debug",
                category: "navigation",
                message: `Graph edge ${item.stateFingerprint} -> ${rediscovered.fingerprint}`,
                payload: { nodes: [...graphNodes.values()], edges: graphEdges },
              });
            }
          }

          if (hasEnhancedScreenshots && !inputValuesSubmitted && options.target.evidence?.screenshotConfig?.afterAction !== false) {
            const screenshot = await activeSession.captureScreenshotEvidence!({
              actionId,
              targetId: options.target.id,
              captureMode: "after-action",
              url: item.node.context,
            });
            if (screenshot) {
              await evidenceStore.recordScreenshot(screenshot);
              emitEvent({
                type: "screenshot.captured",
                level: "info",
                category: "screenshot",
                message: `Captured ${screenshot.captureMode} screenshot (${screenshot.evidenceId})`,
                payload: { evidenceId: screenshot.evidenceId, url: screenshot.url, captureMode: screenshot.captureMode },
              });
              evidenceRefs.add(screenshot.filePath);
            }
          }

          activeStateFingerprint = undefined;
          emitEvent({
            type: "interaction.completed",
            level: "info",
            category: "interaction",
            message: `Completed human-input ${describeAction(item.action)} on "${item.node.name || item.node.role}" (${gatedOutcome})`,
            payload: {
              actionId,
              elementKey: item.node.key,
              elementName: item.node.name,
              url: item.node.context,
            },
          });
          const completedInputAction: ActionContext = { ...actionContext, dispatchState: "dispatched", dispatchedAt: clock.isoNow() };
          actionContexts[actionContexts.length - 1] = completedInputAction;
          await evidenceStore.writeActionContext(completedInputAction);
          continue;
        }

        const safety = evaluateSafety({
          target: options.target,
          node: item.node,
          action: item.action,
          capabilities: activeSession.adapterInfo.capabilities,
          ...(options.activeProcessIdentity !== undefined
            ? { activeProcessIdentity: options.activeProcessIdentity }
            : {}),
        });

        if (!safety.allowed) {
          const obs = emptyObservation(safety.reason);
          const rec: ElementOutcomeRecord = {
            elementKey: item.node.key,
            name: item.node.name,
            role: item.node.role,
            context: item.node.context,
            identityConfidence: item.node.identityConfidence,
            action: item.action,
            outcome: "BLOCKED",
            reason: safety.reason,
            observation: obs,
          };
          outcomes.push(rec);
          coverage.recordOutcome(rec);
          continue;
        }

        // Create action context for correlation
        const actionId = `action_${interactionsUsed}_${idCounter++}`;
        const actionContext: ActionContext = {
          runId,
          actionId,
          targetId: options.target.id,
          elementId: item.node.key,
          actionType: item.action.type,
          actionParams: { ...item.action },
          startedAt: clock.isoNow(),
          urlBefore: item.node.context,
          dispatchState: "not-dispatched",
        };
        actionContexts.push(actionContext);

        // Write action to evidence store
        await evidenceStore.writeActionContext(actionContext);

        // Capture before-action screenshot
        if (hasEnhancedScreenshots && !inputValuesSubmitted && options.target.evidence?.screenshotConfig?.beforeAction !== false) {
          const screenshot = await activeSession.captureScreenshotEvidence!({
            actionId,
            targetId: options.target.id,
            captureMode: "before-action",
            url: item.node.context,
          });
          if (screenshot) {
            await evidenceStore.recordScreenshot(screenshot);
            emitEvent({
              type: "screenshot.captured",
              level: "info",
              category: "screenshot",
              message: `Captured ${screenshot.captureMode} screenshot (${screenshot.evidenceId})`,
              payload: { evidenceId: screenshot.evidenceId, url: screenshot.url, captureMode: screenshot.captureMode },
            });
            evidenceRefs.add(screenshot.filePath);
          }
        }

        interactionsUsed += 1;

        // Handle form filling: if action is fillForm, execute multi-step form fill + submit
        if (item.action.type === "fillForm") {
          const dispatchingFormAction: ActionContext = { ...actionContext, dispatchState: "uncertain", dispatchedAt: clock.isoNow() };
          actionContexts[actionContexts.length - 1] = dispatchingFormAction;
          await evidenceStore.writeActionContext(dispatchingFormAction);
          // Navigate to the form's page URL before re-discovering (may have navigated away since enqueued)
          const formPageUrl = item.node.context.split('#')[0] ?? item.node.context; // Remove fragment (e.g., "#form")
          const baseUrl = options.target.entryPoint;
          const fullFormUrl = new URL(formPageUrl, baseUrl).toString();

          await activeSession.navigate?.(fullFormUrl);

          // Re-discover to get current page's form fields
          const currentSnapshot = await activeSession.discover();
          (activeSession as any).lastSnapshot = currentSnapshot;

          // Find the form element in the current snapshot to get fresh form metadata
          const formNode = currentSnapshot.nodes.find(n => n.key === item.node.key) ?? item.node;
          const formMetadata = formNode.formMetadata;
          const fieldValues = item.action.fieldValues;

          if (!formMetadata) {
            // No form metadata, record as error
            const obs = emptyObservation("Form metadata not available");
            const rec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: "FAIL",
              reason: "Form metadata not available",
              observation: obs,
            };
            outcomes.push(rec);
            coverage.recordOutcome(rec);
            continue;
          }

          // Fill each field in the form
          let formFillSuccess = true;
          for (const field of formMetadata.fields) {
            const value = fieldValues[field.name];
            if (value === undefined) continue;

            // Find the field node in the current discovery
            // Try multiple matching strategies
            let fieldNode = (activeSession as any).lastSnapshot?.nodes?.find(
              (n: UniversalNode) => {
                // Exact match on accessible name
                if (n.name === field.name) return true;
                // Match on HTML name attribute
                if (n.htmlName && n.htmlName === field.name) return true;
                // Match on HTML id
                if (n.elementId && n.elementId === field.name) return true;
                // Case-insensitive match on accessible name
                if (n.name.toLowerCase().trim() === field.name.toLowerCase().trim()) return true;
                // Match on placeholder (only if placeholder is non-empty)
                const fieldPlaceholder = field.placeholder?.trim();
                if (fieldPlaceholder && n.ref?.driverRef?.includes?.(fieldPlaceholder)) return true;
                // Match by role/autocomplete (for fields without unique names)
                if (n.role === field.type) return true;
                if (field.autocomplete && n.ref?.driverRef?.includes?.(field.autocomplete)) return true;
                return false;
              }
            );

            // Fallback: find any setValue-capable field in the same context as the form
            if (!fieldNode) {
              const formContext = formNode.context;
              fieldNode = (activeSession as any).lastSnapshot?.nodes?.find(
                (n: UniversalNode) =>
                  n.context === formContext &&
                  n.supportedActions.includes("setValue")
              );
            }

            if (fieldNode && fieldNode.supportedActions.includes("setValue")) {
              const setValueAction: UIAction = { type: "setValue", value };
              const fieldRetryResult = await executeWithRetry({
                session: activeSession,
                node: fieldNode,
                action: setValueAction,
                maxRetries: options.limits.maxElementRetries,
              });

              if (!fieldRetryResult.execution.succeeded) {
                formFillSuccess = false;
                break;
              }

              // Small delay between field fills
              await new Promise(r => setTimeout(r, 100));
            } else {
              formFillSuccess = false;
              break;
            }
          }

          // Click submit button if form fill succeeded
          let submitOutcome: Outcome = "FAIL";
          let submitObservation = emptyObservation("Form fill failed");
          let submitEvidenceRef: string | undefined;

          if (formFillSuccess && formMetadata.submitButtonKey) {
            // Find submit button node
            const submitNode = (activeSession as any).lastSnapshot?.nodes?.find(
              (n: UniversalNode) => n.key === formMetadata.submitButtonKey
            );

            if (submitNode) {
              const submitRetryResult = await executeWithRetry({
                session: activeSession,
                node: submitNode,
                action: { type: "invoke" },
                maxRetries: options.limits.maxElementRetries,
              });

              submitObservation = correlateSignals(submitNode.key, submitRetryResult.execution);
              submitOutcome = classifyOutcome(submitObservation, true).outcome;
              submitEvidenceRef = submitRetryResult.execution.evidenceRef;
            }
          } else if (formFillSuccess && !formMetadata.submitButtonKey) {
            // Filling fields is observable, but no submission was attempted.
            submitOutcome = "NOT_TESTED";
            submitObservation = {
              interactionAttempted: true,
              interactionSucceeded: true,
              interactionDetected: true,
              changeDetected: true,
              changeCorrelated: true,
              expectedBehaviourVerified: false,
              attributedErrors: [],
              attributionConfidence: "MEDIUM",
              signals: [],
              reason: "Form fields filled; no submit button was found",
            };
          }

          const verifiedForm = await verifyExpectedResult(item.node, submitObservation, submitOutcome);
          submitObservation = verifiedForm.observation;
          const formReason = submitOutcome === "NOT_TESTED" && !formMetadata.submitButtonKey
            ? "Form fields filled; submission was not attempted because no submit button was found"
            : submitOutcome !== "PASS" ? "Form submission did not succeed" : undefined;

          // Record form fill outcome
          const rec: ElementOutcomeRecord = {
            elementKey: item.node.key,
            name: item.node.name,
            role: item.node.role,
            context: item.node.context,
            identityConfidence: item.node.identityConfidence,
            action: item.action,
            outcome: submitOutcome,
            ...(formReason !== undefined ? { reason: formReason } : {}),
            observation: submitObservation,
            ...(submitEvidenceRef !== undefined ? { evidenceRef: submitEvidenceRef } : {}),
          };
          outcomes.push(rec);
          coverage.recordOutcome(rec);

          // Re-discover after form submission (SPA navigation)
          if (submitOutcome === "PASS") {
            const nextSnapshot = verifiedForm.snapshot ?? await activeSession.discover();
            const revealedNewQueueItems = enqueueSnapshot(
              nextSnapshot.nodes,
              nextSnapshot.location,
              item.depth + 1,
              [...item.path, `form:${item.node.name}`],
              true,
            );
          }

          const maybeFinding = buildFindingFromOutcome({
            targetId: options.target.id,
            node: item.node,
            action: item.action,
            path: item.path,
            outcome: submitOutcome,
            reason: formReason,
            observation: submitObservation,
            confirmed: false,
            evidenceRef: submitEvidenceRef,
            limitations,
          });
          if (maybeFinding !== null) {
            findings.push(maybeFinding);
          }

          // Continue to next iteration
          const completedFormAction: ActionContext = { ...actionContext, dispatchState: "dispatched", dispatchedAt: clock.isoNow() };
          actionContexts[actionContexts.length - 1] = completedFormAction;
          await evidenceStore.writeActionContext(completedFormAction);
          continue;
        }

        // If we had normal non-gated action
        // Persist intent before calling the adapter. A crash during the call
        // leaves an uncertain action that must never be replayed blindly.
        const dispatchingActionContext: ActionContext = {
          ...actionContext,
          dispatchState: "uncertain",
          dispatchedAt: clock.isoNow(),
        };
        const dispatchingIndex = actionContexts.findIndex((a) => a.actionId === actionId);
        if (dispatchingIndex >= 0) actionContexts[dispatchingIndex] = dispatchingActionContext;
        await evidenceStore.writeActionContext(dispatchingActionContext);
        const retryResult = await executeWithRetry({
          session: activeSession,
          node: item.node,
          action: item.action,
          maxRetries: options.limits.maxElementRetries,
        });

        // Update action context - create new object with updated fields
        const updatedActionContext: ActionContext = {
          ...actionContext,
          dispatchedAt: clock.isoNow(),
          dispatchState: "dispatched",
        };
        // Replace in array
        const idx = actionContexts.findIndex((a) => a.actionId === actionId);
        if (idx >= 0) actionContexts[idx] = updatedActionContext;
        await evidenceStore.writeActionContext(updatedActionContext);

        let observation = correlateSignals(item.node.key, retryResult.execution);
        await recordActionSignals(actionId, observation);
        for (const err of observation.attributedErrors) {
          allErrors.push(redactErrorRecord(err));
        }

        let classified = classifyOutcome(observation, true);
        let evidenceRef = retryResult.execution.evidenceRef;

        if (
          (classified.outcome === "FAIL" || classified.outcome === "OBSCURED") &&
          evidenceRef === undefined &&
          activeSession.adapterInfo.capabilities.screenshots && !inputValuesSubmitted
        ) {
          // Use enhanced screenshot on error if available
          if (hasEnhancedScreenshots && options.target.evidence?.screenshotConfig?.onError !== false) {
            const screenshot = await activeSession.captureScreenshotEvidence!({
              actionId,
              targetId: options.target.id,
              captureMode: "error-context",
              url: item.node.context,
            });
            if (screenshot) {
              await evidenceStore.recordScreenshot(screenshot);
              emitEvent({
                type: "screenshot.captured",
                level: "info",
                category: "screenshot",
                message: `Captured ${screenshot.captureMode} screenshot (${screenshot.evidenceId})`,
                payload: { evidenceId: screenshot.evidenceId, url: screenshot.url, captureMode: screenshot.captureMode },
              });
              evidenceRefs.add(screenshot.filePath);
              evidenceRef = screenshot.filePath;
            }
          } else {
            // Fallback to basic screenshot
            const captured = await activeSession.captureScreenshot(item.node.key);
            if (captured !== null) {
              evidenceRef = captured;
            }
          }
        }
        if (evidenceRef !== undefined) {
          evidenceRefs.add(evidenceRef);
        }

        let confirmed = false;
        if (
          options.confirmationMode === "failures" &&
          (classified.outcome === "FAIL" || classified.outcome === "DEAD")
        ) {
          const confirmOutcome = await confirmInFreshSession({
            adapter: options.adapter,
            target: options.target,
            node: item.node,
            action: item.action,
            maxRetries: options.limits.maxElementRetries,
            ...(options.activeProcessIdentity !== undefined
              ? { activeProcessIdentity: options.activeProcessIdentity }
              : {}),
          });
          if (confirmOutcome !== null) {
            confirmed = true;
            const merged = mergeAttemptOutcomes(classified.outcome, confirmOutcome);
            if (merged !== classified.outcome) {
              classified = {
                outcome: merged,
                reason: `Initial outcome ${classified.outcome}, confirmation returned ${confirmOutcome}`,
              };
            }
          }
        }

        const expectedResult = await verifyExpectedResult(item.node, observation, classified.outcome);
        observation = expectedResult.observation;

        const rec: ElementOutcomeRecord = {
          elementKey: item.node.key,
          name: item.node.name,
          role: item.node.role,
          context: item.node.context,
          identityConfidence: item.node.identityConfidence,
          action: item.action,
          outcome: classified.outcome,
          ...(classified.reason !== undefined ? { reason: classified.reason } : {}),
          observation,
          ...(evidenceRef !== undefined ? { evidenceRef } : {}),
        };
        outcomes.push(rec);
        coverage.recordOutcome(rec);
        if (classified.outcome === "PASS" || classified.outcome === "FAIL") {
          testedOrFailedKeys.add(item.node.key);
        }

        const maybeFinding = buildFindingFromOutcome({
          targetId: options.target.id,
          node: item.node,
          action: item.action,
          path: item.path,
          outcome: classified.outcome,
          reason: classified.reason,
          observation,
          confirmed,
          evidenceRef,
          limitations,
        });
        if (maybeFinding !== null) {
          findings.push(maybeFinding);
        }

        // Capture after-action screenshot
        if (hasEnhancedScreenshots && !inputValuesSubmitted && options.target.evidence?.screenshotConfig?.afterAction !== false) {
          const screenshot = await activeSession.captureScreenshotEvidence!({
            actionId,
            targetId: options.target.id,
            captureMode: "after-action",
            url: item.node.context,
          });
          if (screenshot) {
            await evidenceStore.recordScreenshot(screenshot);
            emitEvent({
              type: "screenshot.captured",
              level: "info",
              category: "screenshot",
              message: `Captured ${screenshot.captureMode} screenshot (${screenshot.evidenceId})`,
              payload: { evidenceId: screenshot.evidenceId, url: screenshot.url, captureMode: screenshot.captureMode },
            });
            evidenceRefs.add(screenshot.filePath);
          }
        }

        // Rediscover if meaningful state/navigation reaction occurred
        let revealedNewQueueItems = false;
        if (observation.changeDetected && item.depth < options.limits.maxDepth) {
          const nextSnapshot = expectedResult.snapshot ?? await activeSession.discover();
          if (nextSnapshot.scrollLimitReached === true) {
            coverage.markScrollLimitReached();
            limitations.push("Exploration incomplete: scroll limit reached during rediscovery");
          }
          const rediscovered = enqueueSnapshot(
            nextSnapshot.nodes,
            nextSnapshot.location,
            item.depth + 1,
            [...item.path, `${item.node.role}:${item.node.name}`],
            true,
          );
          activeStateFingerprint = rediscovered.fingerprint;
          revealedNewQueueItems = rediscovered.enqueuedAny;
          if (revealedNewQueueItems) {
            queue.prioritizeState(rediscovered.fingerprint);
          }
          const edgeKey = `${item.stateFingerprint}|${rediscovered.fingerprint}|${item.node.key}`;
          if (!graphEdgeKeys.has(edgeKey)) {
            graphEdgeKeys.add(edgeKey);
            graphEdges.push({
              id: `edge_${graphEdges.length + 1}`,
              from: item.stateFingerprint,
              to: rediscovered.fingerprint,
              actionLabel: describeAction(item.action),
              elementKey: item.node.key,
              outcome: classified.outcome,
              observed: true,
            });
            emitEvent({
              type: "graph.updated",
              level: "debug",
              category: "navigation",
              message: `Graph edge ${item.stateFingerprint} -> ${rediscovered.fingerprint}`,
              payload: { nodes: [...graphNodes.values()], edges: graphEdges },
            });
          }
        }

        if (observation.changeDetected && item.depth >= options.limits.maxDepth) {
          const nextSnapshot = expectedResult.snapshot ?? await activeSession.discover();
          const flat = flattenNodes(nextSnapshot.nodes);
          const reason = `Exploration incomplete: maxDepth limit (${options.limits.maxDepth}) reached`;
          const prunedCount = markUnexploredControls(flat, reason);
          coverage.recordDiscovered(flat.map((node) => node.key), item.depth + 1, true);
          if (nextSnapshot.scrollLimitReached === true) {
            coverage.markScrollLimitReached();
            limitations.push("Exploration incomplete: scroll limit reached during depth-limited discovery");
          }
          if (prunedCount > 0) {
            limitations.push(reason);
            completionStatus = "LIMIT_REACHED";
            completionReason ??= reason;
          }
          activeStateFingerprint = undefined;
        }

        // Restore state between interactions only when not immediately exploring newly revealed child items
        if (
          observation.changeDetected &&
          !revealedNewQueueItems &&
          activeSession.adapterInfo.capabilities.stateRestore
        ) {
          const restored = await safeRestoreState(activeSession);
          activeStateFingerprint = undefined;
          if (!restored.ok) {
            const restoreObs = emptyObservation(restored.reason ?? "State restore failed");
            const restoreRec: ElementOutcomeRecord = {
              elementKey: item.node.key,
              name: item.node.name,
              role: item.node.role,
              context: item.node.context,
              identityConfidence: item.node.identityConfidence,
              action: item.action,
              outcome: "RESTORE_FAILED",
              reason: restored.reason ?? "State restore failed",
              observation: restoreObs,
            };
            outcomes.push(restoreRec);
            coverage.recordOutcome(restoreRec);
            const restoreFinding = buildFindingFromOutcome({
              targetId: options.target.id,
              node: item.node,
              action: item.action,
              path: item.path,
              outcome: "RESTORE_FAILED",
              reason: restoreRec.reason,
              observation: restoreObs,
              confirmed: false,
              evidenceRef: undefined,
              limitations,
            });
            if (restoreFinding !== null) {
              findings.push(restoreFinding);
            }
          }
        }

        // Update action context completion - create new object with updated fields
        const completedActionContext: ActionContext = {
          ...actionContext,
          completedAt: clock.isoNow(),
          urlAfter: item.node.context,
        };
        // Replace in array
        const completeIdx = actionContexts.findIndex((a) => a.actionId === actionId);
        if (completeIdx >= 0) actionContexts[completeIdx] = completedActionContext;
        await evidenceStore.writeActionContext(completedActionContext);

        const cov = coverage.buildReport();
        emitEvent({
          type: "interaction.completed",
          level: "info",
          category: "interaction",
          message: `Completed ${describeAction(item.action)} on "${item.node.name || item.node.role}"`,
          payload: {
            actionId,
            elementKey: item.node.key,
            elementName: item.node.name,
            url: item.node.context,
          },
        });
        emitEvent({
          type: "crawl.progress",
          level: "debug",
          category: "lifecycle",
          message: `Progress: ${cov.tested} tested, ${findings.length} findings`,
          payload: {
            discovered: cov.discovered,
            tested: cov.tested,
            blocked: cov.blocked,
            findingsCount: findings.length,
            currentUrl: item.node.context,
            currentStep: `${describeAction(item.action)} ${item.node.name || item.node.role}`,
          },
        });
      }

      // Never silently discard remaining queued elements when a limit stops exploration
      for (const remaining of queue.drainRemaining()) {
        const reason = completionReason ?? "Exploration limit reached";
        const notTestedRec: ElementOutcomeRecord = {
          elementKey: remaining.node.key,
          name: remaining.node.name,
          role: remaining.node.role,
          context: remaining.node.context,
          identityConfidence: remaining.node.identityConfidence,
          action: remaining.action,
          outcome: "NOT_TESTED",
          reason,
          observation: emptyObservation(reason),
        };
        outcomes.push(notTestedRec);
        coverage.recordOutcome(notTestedRec);
      }
    }

    for (const criterion of options.target.successCriteria ?? []) {
      const evaluated = outcomes.some(
        (record) => record.elementKey === criterion.actionKey &&
          record.observation.expectedOutcome !== undefined,
      );
      if (!evaluated) {
        limitations.push(
          `Expected outcome for action ${criterion.actionKey} was not evaluated because the action was not completed`,
        );
      }
    }

    unsubscribeLiveFrames?.();

    const hasFailures = outcomes.some((o) => o.outcome === "FAIL" || o.outcome === "RESTORE_FAILED");
    const diagnostics =
      typeof activeSession.collectDiagnostics === "function"
        ? await activeSession.collectDiagnostics({ hasFailures }).catch(() => null)
        : null;
    if (diagnostics?.tracePath !== undefined) {
      evidenceRefs.add(diagnostics.tracePath);
    }

    // Collect and write diagnostics to evidence store
    if (diagnostics) {
      const hasBlockedRequests = diagnostics.network.some((n) => n.blockedBySafetyGuard);
      // Convert console logs to ConsoleMessageEvidence
      for (const entry of diagnostics.console) {
        const isSafetyBlockNoise =
          entry.message.includes("WebSocket connection blocked by DP Crawler safety policy") ||
          entry.message.includes("ERR_BLOCKED_BY_CLIENT") ||
          (hasBlockedRequests &&
            (entry.message.includes("ERR_FAILED") ||
              entry.message.includes("Failed to load resource") ||
              entry.message.includes("Failed to fetch")));
        if (isSafetyBlockNoise) {
          continue;
        }
        const msg: ConsoleMessageEvidence = {
          messageId: nextId("console"),
          runId,
          targetId: options.target.id,
          type: entry.level === "pageerror" ? "error" : entry.level,
          text: entry.message,
          timestamp: clock.isoNow(),
          monotonicTimestamp: clock.nowMs(),
        };
        consoleMessages.push(msg);
        await evidenceStore.writeConsoleMessage(msg);
        const event: NormalizedEvent = { diagnosticId: msg.messageId, runId, targetId: options.target.id,
          timestamp: msg.timestamp, monotonicTimestamp: msg.monotonicTimestamp, category: "console",
          severity: msg.type === "error" ? "error" : msg.type === "warning" ? "warning" : "info",
          source: "application", summary: msg.text, rawEvidenceId: msg.messageId };
        normalizedEvents.push(event);
        await evidenceStore.writeNormalizedEvent(event);
      }

      // Convert network logs to NetworkRequestEvidence
      for (const entry of diagnostics.network) {
        if (entry.status === 404 && entry.url.endsWith("/favicon.ico")) {
          continue;
        }
        const net: any = {
          requestId: nextId("net"),
          runId,
          targetId: options.target.id,
          request: {
            url: entry.url,
            method: entry.method,
            resourceType: entry.resourceType,
            headers: {},
            timestamp: clock.isoNow(),
            monotonicTimestamp: clock.nowMs(),
          },
        };
        if (entry.status !== undefined) {
          net.response = {
            status: entry.status,
            statusText: "",
            mimeType: "",
            headers: {},
            encodedDataLength: 0,
            fromCache: false,
            fromServiceWorker: false,
            timestamp: clock.isoNow(),
            monotonicTimestamp: clock.nowMs(),
          };
        }
        if (entry.blockedBySafetyGuard || (!entry.ok && entry.failedReason)) {
          net.failure = {
            errorText: entry.failedReason ?? "Blocked by crawler safety policy",
            classification: entry.blockedBySafetyGuard ? "blocked-by-policy" : "unknown",
            canceled: false,
          };
        }
        networkRequests.push(net);
        await evidenceStore.writeNetworkRequest(net);
        const event: NormalizedEvent = { diagnosticId: net.requestId, runId, targetId: options.target.id,
          timestamp: net.request.timestamp, monotonicTimestamp: net.request.monotonicTimestamp,
          category: "network", severity: entry.blockedBySafetyGuard || !entry.ok ? "error" : "info",
          source: entry.blockedBySafetyGuard ? "safety-policy-blocked" : "application",
          summary: `${entry.method} ${entry.url}: ${entry.blockedBySafetyGuard ? "blocked by safety policy" : entry.status ?? entry.failedReason ?? "recorded"}`,
          rawEvidenceId: net.requestId };
        normalizedEvents.push(event);
        await evidenceStore.writeNormalizedEvent(event);
      }

      // Note: Exceptions would need to be collected from signals during crawl
      // For now, they're captured in console logs as pageerror
    }

    const finishedMs = clock.nowMs();
    const finishedAt = clock.isoNow();

    if (activeSession.drainProtocolEvents) {
      const protocol = activeSession.drainProtocolEvents();
      if (protocol.truncated) limitations.push("Raw CDP metadata reached the 5000-event capture limit");
      for (const entry of protocol.events) {
        await evidenceStore.writeRawCdpEvent({ eventId: nextId("cdp"), runId, targetId: options.target.id,
          receivedAt: entry.receivedAt, monotonicTimestamp: clock.nowMs(),
          domain: entry.method.split(".")[0] ?? "unknown", method: entry.method, params: entry.params });
      }
    } else if (options.adapter.info.kind === "cdp") {
      limitations.push("Raw CDP metadata is unavailable for this adapter session");
    }

    // Finalize evidence store
    const manifest = await evidenceStore.finalize(
      options.target,
      options.configHash,
      limitations,
      REPORT_SCHEMA_VERSION,
      TOOL_VERSION
    );

    // Run Level 1 analysis if enabled
    let analysisFindings: import("./analysis/level1/types.js").AnalysisFinding[] = [];
    if (options.target.evidence?.analysis?.level1?.enabled !== false) {
      try {
        // Convert collected data to normalized events for analysis
        const analysisNormalizedEvents: NormalizedEvent[] = [];

        // Add console messages as normalized events
        for (const msg of consoleMessages) {
          analysisNormalizedEvents.push({
            diagnosticId: msg.messageId,
            runId: msg.runId,
            targetId: msg.targetId,
            timestamp: msg.timestamp,
            monotonicTimestamp: msg.monotonicTimestamp,
            category: "console",
            severity: msg.type === "error" ? "error" : msg.type === "warning" ? "warning" : "info",
            source: "application",
            summary: msg.text,
            rawEvidenceId: msg.messageId,
          });
        }

        // Add network requests as normalized events
        for (const net of networkRequests) {
          analysisNormalizedEvents.push({
            diagnosticId: net.requestId,
            runId: net.runId,
            targetId: net.targetId,
            timestamp: net.request.timestamp,
            monotonicTimestamp: net.request.monotonicTimestamp,
            category: "network",
            severity: net.failure ? "error" : net.response && net.response.status >= 400 ? "error" : "info",
            source: "application",
            summary: `${net.request.method} ${net.request.url} ${net.response?.status ?? "failed"}`,
            rawEvidenceId: net.requestId,
            detail: net,
          });
        }

        const analysisResult = await runLevel1Analysis(
          analysisNormalizedEvents,
          actionContexts,
          consoleMessages,
          exceptions,
          networkRequests,
          {
            runId,
            targetId: options.target.id,
            configHash: options.configHash,
            profile: options.profile,
            startedAt,
            finishedAt,
          },
          options.analysisConfig
        );
        analysisFindings = analysisResult.findings;
      } catch (err) {
        limitations.push(`Level 1 analysis failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Convert analysis findings with stable signatures shared by live and reconstructed reports.
    for (const af of analysisFindings) {
      findings.push(analysisFindingToFinding(af, options.target.id, options.target.entryPoint));
    }

    const baselineComparison = compareWithBaseline({
      findings: consolidateFindings(findings),
      baseline: options.baseline,
      completionStatus,
      testedOrFailedElementKeys: testedOrFailedKeys,
    });

    const behaviorGraph: BehaviorGraph = {
      nodes: [...graphNodes.values()].map((node) => {
        const matchingFindings = baselineComparison.findings.filter(
          (f) => f.signature?.pageContext && node.location.includes(f.signature.pageContext),
        );
        const severities = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
        const maxSeverity = severities.find((s) => matchingFindings.some((f) => f.severity === s));
        return {
          ...node,
          findingsCount: matchingFindings.length,
          ...(maxSeverity !== undefined ? { maxSeverity } : {}),
        };
      }),
      edges: graphEdges,
    };

    const report: CrawlReport = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      toolVersion: TOOL_VERSION,
      adapter: adapterInfo,
      platform: options.target.platform,
      ...(options.target.buildId !== undefined ? { applicationBuildId: options.target.buildId } : {}),
      configHash: options.configHash,
      profile: options.profile,
      targetId: options.target.id,
      targetEntryPoint: options.target.entryPoint,
      verificationLevel: options.target.safety.verificationLevel,
      safetyCoverage,
      completionStatus,
      ...(completionReason !== undefined ? { completionReason } : {}),
      coverage: coverage.buildReport(),
      elementOutcomes: outcomes,
      findings: baselineComparison.findings,
      attributedErrors: allErrors,
      evidenceReferences: [...evidenceRefs],
      ...(diagnostics !== null ? { diagnostics } : {}),
      behaviorGraph,
      limitations: [...new Set(limitations)],
      operational: {
        runId,
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedMs - startedMs),
      },
    };

    return redactEvidenceValue(redactCrawlReport(report), [...knownSecrets]) as CrawlReport;
  } finally {
    if (session !== null) {
      await session.dispose();
    }
  }
}
