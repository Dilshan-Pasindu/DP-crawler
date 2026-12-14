import { z } from "zod";

export const PlatformKindSchema = z.enum(["web", "electron", "tauri", "windows", "macos", "java"]);
export const AdapterKindSchema = z.enum([
  "cdp",
  "electron-cdp",
  "tauri-webview",
  "windows-uia",
  "macos-ax",
  "java-access-bridge",
]);

export const EnvironmentSchema = z.enum(["local", "staging", "test", "other"]);

export const CrawlTargetSchema = z.object({
  platform: PlatformKindSchema,
  adapter: AdapterKindSchema,
  entryPoint: z.string().min(1, "Entry point (URL, path, or identifier) is required"),
  workingDirectory: z.string().optional(),
  cdpEndpoint: z.string().optional(),
  processIdentity: z.preprocess(
    (value) => typeof value === "string" && !value.trim() ? undefined : value,
    z.string().trim().min(1).optional(),
  ),
});

export const FeatureScopeSchema = z.object({
  includePaths: z.array(z.string().min(1)).default([]),
  excludePaths: z.array(z.string().min(1)).default([]),
  featureLabel: z.string().max(120).optional(),
});

export const CrawlScopeSchema = z.object({
  maxDepth: z.number().int().min(0).max(20).default(3),
  maxPages: z.number().int().min(1).max(1000).default(50),
  maxInteractions: z.number().int().min(1).max(10000).default(100),
  navigationTimeoutMs: z.number().int().min(1000).max(120000).default(15000),
  actionTimeoutMs: z.number().int().min(500).max(60000).default(10000),
  maxRunMinutes: z.number().positive().max(240).default(10),
  maxElementRetries: z.number().int().min(0).max(5).default(1),
  maxRediscoveryPerState: z.number().int().min(1).max(20).default(3),
  featureScope: FeatureScopeSchema.optional(),
});

export const CrawlCaptureSchema = z.object({
  screenshots: z.boolean().default(true),
  screenshotQuality: z.number().int().min(10).max(100).default(85),
  screenshotFormat: z.enum(["png", "jpeg"]).default("png"),
  visualBaselinePath: z.string().min(1).optional(),
  fullPageScreenshots: z.boolean().default(false),
  domInspection: z.boolean().default(true),
  accessibilityInspection: z.boolean().default(true),
  networkMonitoring: z.boolean().default(true),
  consoleMonitoring: z.boolean().default(true),
  runtimeDiagnostics: z.boolean().default(true),
  websocketMonitoring: z.boolean().default(true),
  level1Analysis: z.boolean().default(true),
  level2Analysis: z.boolean().default(false),
  level2Provider: z.enum(["openai-compatible", "openrouter-free", "deterministic"]).default("openai-compatible"),
  level2Model: z.string().trim().min(1).max(120).optional(),
  level2Endpoint: z.string().url().optional(),
  level2ApiKeyEnvVar: z.string().regex(/^[A-Z_][A-Z0-9_]*$/).optional(),
  level2MaxEvidenceBytes: z.number().int().min(512).max(1_000_000).default(200_000),
  level2TimeoutSeconds: z.number().int().min(1).max(120).default(60),
  enableInteractiveInput: z.boolean().default(true),
  showLiveBrowser: z.boolean().default(true),
}).transform((capture) => ({ ...capture,
  level2Model: capture.level2Model ?? (capture.level2Provider === "openrouter-free" ? "openrouter/free" : "gpt-4o-mini"),
})).superRefine((capture, ctx) => {
  if (capture.level2Provider !== "openrouter-free") return;
  if (capture.level2Model !== "openrouter/free" && !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+:free$/.test(capture.level2Model)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["level2Model"], message: "Choose openrouter/free or a model ID ending in :free" });
  }
  if (capture.level2Endpoint && capture.level2Endpoint !== "https://openrouter.ai/api/v1/chat/completions") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["level2Endpoint"], message: "OpenRouter free uses the official OpenRouter endpoint" });
  }
  if (capture.level2ApiKeyEnvVar && capture.level2ApiKeyEnvVar !== "OPENROUTER_API_KEY") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["level2ApiKeyEnvVar"], message: "OpenRouter free requires OPENROUTER_API_KEY" });
  }
});

const VerificationLevelSchema = z.enum(["NONE", "LOW", "MEDIUM", "HIGH"]);
const HttpExceptionSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  endpoint: z.string().trim().regex(/^\/(?!\/)[^?#*\s]+$/, "Use an exact path such as /api/auth/login, without query strings or wildcards"),
  reason: z.string().trim().min(3).max(300),
});
export const DashboardAuthSchema = z.object({
  mode: z.enum(["none", "replay", "api-token"]).default("none"),
  storageStatePath: z.string().trim().min(1).optional(),
  sessionStoragePath: z.string().trim().min(1).optional(),
  tokenEnvVar: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
  loginUrl: z.string().url().optional(),
  expectedAuthenticatedSelector: z.string().trim().min(1).optional(),
}).superRefine((auth, ctx) => {
  if (auth.mode === "replay" && !auth.storageStatePath) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["storageStatePath"], message: "Saved authentication state path is required" });
  if (auth.mode === "api-token" && !auth.tokenEnvVar) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tokenEnvVar"], message: "Token environment variable name is required" });
});

export const CrawlSafetySchema = z.object({
  verificationLevel: VerificationLevelSchema.default("NONE"),
  allowHttpMutations: z.array(HttpExceptionSchema).default([]),
  allowWebSocketConnections: z.array(z.object({ endpoint: z.string().url(), reason: z.string().trim().min(3) })).default([]),
  allowedOrigins: z.array(z.string().min(1)).default([]),
  blockedUrlPatterns: z.array(z.string().min(1)).default([]),
  allowDestructive: z.boolean().default(false),
  allowFormSubmission: z.boolean().default(false),
  allowExternalNavigation: z.boolean().default(false),
  httpMutationPolicy: z.enum(["block", "read-only-get", "allow"]).default("block"),
  websocketPolicy: z.enum(["block-unapproved", "observe", "allow"]).default("block-unapproved"),
  confirmRemote: z.boolean().default(false),
  testEnvironmentConfirmed: z.boolean().refine((v) => v === true, {
    message: "You must explicitly confirm this is a safe test environment before launching.",
  }),
});

export const SuccessCriterionInputSchema = z.object({
  actionKey: z.string().trim().min(1),
  expectedPath: z.string().trim().startsWith("/").optional(),
  expectedVisibleTestId: z.string().trim().min(1).optional(),
  expectedState: z.object({
    testId: z.string().trim().min(1),
    marker: z.enum(["selected:true", "selected:false", "expanded:true", "expanded:false",
      "checked:true", "checked:false", "pressed:true", "pressed:false"]),
  }).optional(),
}).refine(
  (criterion) => criterion.expectedPath !== undefined || criterion.expectedVisibleTestId !== undefined || criterion.expectedState !== undefined,
  "Enter an expected path, visible test ID, or state marker.",
);

export const CrawlPresetInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1, "Configuration name is required").max(120),
  description: z.string().max(500).optional(),
  target: CrawlTargetSchema,
  auth: DashboardAuthSchema.optional(),
  successCriteria: z.array(SuccessCriterionInputSchema).default([]),
  scope: CrawlScopeSchema,
  capture: CrawlCaptureSchema,
  safety: CrawlSafetySchema,
}).superRefine((config, ctx) => {
  const keys = new Set<string>();
  for (const [index, criterion] of config.successCriteria.entries()) {
    if (keys.has(criterion.actionKey)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["successCriteria", index, "actionKey"],
        message: "Each action may have only one expected outcome.",
      });
    }
    keys.add(criterion.actionKey);
  }
});

export const CreateProjectSchema = z.object({
  name: z.string().min(1, "Project name is required").max(120),
  description: z.string().max(500).default(""),
  platform: PlatformKindSchema,
  adapter: AdapterKindSchema,
  entryPoint: z.string().min(1, "Target URL, path, or identifier is required"),
  environment: EnvironmentSchema.default("local"),
});

export const UpdateProjectSchema = CreateProjectSchema.partial().extend({
  presets: z.array(CrawlPresetInputSchema).optional(),
});

export const LaunchCrawlSchema = z.object({
  projectId: z.string().min(1, "Project ID is required"),
  config: CrawlPresetInputSchema,
  confirmedElevated: z.boolean().optional(),
});

export const PreflightCheckSchema = z.object({
  projectId: z.string().optional(),
  config: CrawlPresetInputSchema,
});

export const EvaluateUrlSafetySchema = z.object({
  entryPoint: z.string().url().optional(),
  verificationLevel: VerificationLevelSchema.default("NONE"),
  allowHttpMutations: z.array(HttpExceptionSchema).default([]),
  url: z.string().url("Valid URL is required"),
  allowedOrigins: z.array(z.string()).default([]),
  blockedUrlPatterns: z.array(z.string()).default([]),
  allowExternalNavigation: z.boolean().default(false),
  httpMutationPolicy: z.enum(["block", "read-only-get", "allow"]).default("block"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
});

export const PatchFindingSchema = z.object({
  triageStatus: z.enum(["open", "acknowledged", "resolved", "false_positive", "wont_fix"]),
});

export const CreateReportSchema = z.object({
  sessionId: z.string().min(1),
  format: z.enum(["html", "json", "markdown", "pdf"]).default("html"),
  reportType: z.enum(["summary", "technical", "level1", "level2", "comparison"]).default("technical"),
  title: z.string().min(1).max(160).optional(),
});

export const CreateBaselineSchema = z.object({
  projectId: z.string().min(1),
  sessionId: z.string().min(1),
  name: z.string().min(1).max(120),
  notes: z.string().max(500).default(""),
});

export const CreateComparisonSchema = z.object({
  baselineSessionId: z.string().min(1),
  currentSessionId: z.string().min(1),
});

export const RegisterWorkerSchema = z.object({
  name: z.string().min(1).max(120),
  os: z.enum(["darwin", "win32", "linux"]),
  osVersion: z.string().min(1).max(80),
  arch: z.string().min(1).max(40),
  workerVersion: z.string().min(1).max(40),
  adapters: z.array(AdapterKindSchema).min(1),
  capabilities: z
    .record(
      z.object({
        status: z.enum(["supported", "unsupported", "not_verified"]),
        verifiedAt: z.string().optional(),
        reason: z.string().nullable().optional(),
      })
    )
    .default({}),
});

export const WorkerHeartbeatSchema = z.object({
  state: z.enum(["online", "idle", "busy", "degraded"]).default("idle"),
  activeJobId: z.string().optional(),
  capabilities: z
    .record(
      z.object({
        status: z.enum(["supported", "unsupported", "not_verified"]),
        verifiedAt: z.string().optional(),
        reason: z.string().nullable().optional(),
      })
    )
    .optional(),
});

export const EnqueueWorkerJobSchema = z.object({
  projectId: z.string().min(1),
  presetId: z.string().min(1),
  confirmedElevated: z.boolean().default(false),
  requiredOs: z.enum(["darwin", "win32", "linux"]).optional(),
  requiredAdapter: AdapterKindSchema,
  requiredCapabilities: z.array(z.string().min(1)).default([]),
});

export const CompleteWorkerJobSchema = z.object({
  state: z.enum(["completed", "failed", "cancelled"]),
  reason: z.string().max(1000).optional(),
});

// --- Input Request Schemas ---
export const InputFieldSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(["text", "password", "email", "tel", "select", "checkbox", "hidden"]),
  required: z.boolean(),
  placeholder: z.string().optional(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  sensitive: z.boolean(),
  autocomplete: z.string().optional(),
});

export const InputRequestSchema = z.object({
  requestId: z.string().min(1),
  sessionId: z.string().min(1),
  elementKey: z.string().min(1),
  gateType: z.enum(["login", "otp", "captcha", "consent", "payment", "custom"]),
  prompt: z.string().min(1),
  fields: z.array(InputFieldSchema),
  timeoutMs: z.number().int().positive().default(300000),
  allowSkip: z.boolean().default(true),
  createdAt: z.string().datetime(),
  status: z.enum(["pending", "submitted", "skipped", "timeout", "cancelled"]).default("pending"),
  respondedAt: z.string().datetime().optional(),
  values: z.record(z.string()).optional(),
});

export const RespondInputRequestSchema = z.object({
  values: z.record(z.string()),
});

export const SkipInputRequestSchema = z.object({});

// --- Git Intelligence & Change Impact Schemas ---
const SAFE_GIT_REF_REGEX = /^(?!-)[a-zA-Z0-9._/~^@{}]+$/;

export const GitImpactRequestSchema = z.object({
  repoPath: z.string().min(1).max(500).optional(),
  baseRef: z
    .string()
    .min(1)
    .max(120)
    .regex(SAFE_GIT_REF_REGEX, "Invalid git baseRef")
    .optional(),
  headRef: z
    .string()
    .min(1)
    .max(120)
    .regex(SAFE_GIT_REF_REGEX, "Invalid git headRef")
    .optional(),
  pullRequestNumber: z.number().int().positive().max(1_000_000_000).optional(),
  includeUncommitted: z.boolean().optional(),
});
