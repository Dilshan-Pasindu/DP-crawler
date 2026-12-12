import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { AdapterKind, Platform, TargetDescriptor } from "./model/index.js";

const PlatformSchema = z.enum(["web", "windows", "macos", "java-windows", "java-macos"]);
const AdapterKindSchema = z.enum([
  "cdp",
  "electron-cdp",
  "tauri-webview",
  "windows-uia",
  "macos-ax",
  "java-access-bridge",
  "mock",
]);

const ExceptionRuleSchema = z.object({
  locatorKey: z.string().min(1),
  action: z.enum(["invoke", "setValue", "toggle", "select", "expand", "collapse", "focus", "scroll"]),
  reason: z.string().min(3),
});

const SuccessCriterionSchema = z.object({
  actionKey: z.string().min(1),
  expectedPath: z.string().startsWith("/").optional(),
  expectedVisibleTestId: z.string().min(1).optional(),
  expectedState: z.object({
    testId: z.string().min(1),
    marker: z.enum(["selected:true", "selected:false", "expanded:true", "expanded:false",
      "checked:true", "checked:false", "pressed:true", "pressed:false"]),
  }).optional(),
}).refine(
  (criterion) => criterion.expectedPath !== undefined || criterion.expectedVisibleTestId !== undefined || criterion.expectedState !== undefined,
  "A success criterion requires an expected path, visible test ID, or state marker.",
);

const TargetSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  platform: PlatformSchema,
  adapter: AdapterKindSchema.optional(),
  startUrl: z.string().url().optional(),
  entryPoint: z.string().min(1).optional(),
  allowedOrigins: z.array(z.string().min(1)).default([]),
  processIdentity: z.string().min(1).optional(),
  buildId: z.string().min(1).optional(),
  cdpEndpoint: z.string().url().optional(),
  startCommand: z.string().min(1).optional(),
  uiaBackend: z.enum(["uia3", "uia2"]).default("uia3"),
  helperCommand: z.string().min(1).optional(),
  helperArgs: z.array(z.string()).optional(),
  operationTimeoutMs: z.number().int().positive().max(60_000).optional(),
  bundleId: z.string().min(1).optional(),
  includeMenuBar: z.boolean().optional(),
  toolkit: z.enum(["swing", "javafx"]).optional(),
  javaHome: z.string().min(1).optional(),
  modulePath: z.string().min(1).optional(),
  mainClass: z.string().min(1).optional(),
});

const LimitsSchema = z
  .object({
    maxDepth: z.number().int().min(0).max(20).default(3),
    maxPages: z.number().int().min(1).max(1000).default(50),
    maxInteractions: z.number().int().min(1).max(10_000).default(200),
    maxRunMinutes: z.number().positive().max(240).default(30),
    maxElementRetries: z.number().int().min(0).max(5).default(1),
    maxRediscoveryPerState: z.number().int().min(1).max(20).default(3),
  })
  .default({});

const SafetySchema = z
  .object({
    allowFormSubmission: z.boolean().optional(),
    allowExternalNavigation: z.boolean().optional(),
    confirmRemote: z.boolean().default(false),
    testDataConfirmed: z.boolean().default(false),
    verificationLevel: z.enum(["HIGH", "MEDIUM", "LOW", "NONE"]).default("NONE"),
    allowMutationsOnVerifiedEnv: z.boolean().default(false),
    globalDenyTerms: z.array(z.string()).default([]),
    targetDenyTerms: z.array(z.string()).default([]),
    profileDenyTerms: z.array(z.string()).default([]),
    exceptions: z.array(ExceptionRuleSchema).default([]),
    allowHttpMutations: z
      .array(z.object({ method: z.string().min(1), endpoint: z.string().min(1), reason: z.string().min(1), match: z.enum(["exact", "contains"]).optional() }))
      .default([]),
    denyEndpoints: z
      .array(z.object({ endpoint: z.string().min(1), reason: z.string().min(1) }))
      .default([]),
    allowWebSocketConnections: z
      .array(z.object({ endpoint: z.string().min(1), reason: z.string().min(1) }))
      .default([]),
  })
  .default({});

const AuthSchema = z
  .object({
    mode: z.enum(["none", "replay", "api-token", "interactive"]).default("none"),
    storageStatePath: z.string().min(1).optional(),
    sessionStoragePath: z.string().min(1).optional(),
    tokenEnvVar: z.string().min(1).optional(),
    loginUrl: z.string().url().optional(),
    expectedAuthenticatedSelector: z.string().min(1).optional(),
  })
  .default({});

const ScreenshotSchema = z
  .object({
    enabled: z.boolean().default(true),
    initial: z.boolean().default(true),
    beforeAction: z.boolean().default(true),
    afterAction: z.boolean().default(true),
    onError: z.boolean().default(true),
    fullPage: z.boolean().default(false),
    elementRegion: z.boolean().default(true),
    redactSensitiveRegions: z.boolean().default(true),
    quality: z.number().int().min(1).max(100).default(85),
    format: z.enum(["png", "jpeg"]).default("png"),
  })
  .default({});

const DiagnosticsSchema = z
  .object({
    console: z.boolean().default(true),
    exceptions: z.boolean().default(true),
    network: z.boolean().default(true),
    navigation: z.boolean().default(true),
    websocketMetadata: z.boolean().default(true),
    captureRequestBodies: z.boolean().default(false),
    captureResponseBodies: z.boolean().default(false),
    maxBodyBytes: z.number().int().nonnegative().default(1024 * 1024),
  })
  .default({});

const AnalysisSchema = z
  .object({
    level1: z
      .object({
        enabled: z.boolean().default(true),
        minConfidence: z.enum(["low", "medium", "high"]).default("low"),
        enabledRules: z.array(z.string()).default([]),
        disabledRules: z.array(z.string()).default([]),
      })
      .default({}),
    level2: z
      .object({
        enabled: z.boolean().default(false),
        provider: z.enum(["openai-compatible", "openrouter-free", "deterministic"]).default("openai-compatible"),
        model: z.string().trim().min(1).max(120).optional(),
        endpoint: z.string().url().optional(),
        apiKeyEnvVar: z.string().regex(/^[A-Z_][A-Z0-9_]*$/).optional(),
        sendScreenshots: z.boolean().default(false),
        sendDomSnapshots: z.boolean().default(false),
        sendNetworkBodies: z.boolean().default(false),
        maxEvidenceBytes: z.number().int().min(512).max(1_000_000).default(200000),
        timeoutSeconds: z.number().int().min(1).max(120).default(60),
      }).transform((level2) => ({ ...level2,
        model: level2.model ?? (level2.provider === "openrouter-free" ? "openrouter/free" : "gpt-4o"),
      })).superRefine((level2, ctx) => {
        if (level2.provider !== "openrouter-free") return;
        if (level2.model !== "openrouter/free" && !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+:free$/.test(level2.model)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["model"], message: "Choose openrouter/free or a model ID ending in :free" });
        }
        if (level2.endpoint && level2.endpoint !== "https://openrouter.ai/api/v1/chat/completions") {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endpoint"], message: "OpenRouter free uses the official OpenRouter endpoint" });
        }
        if (level2.apiKeyEnvVar && level2.apiKeyEnvVar !== "OPENROUTER_API_KEY") {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["apiKeyEnvVar"], message: "OpenRouter free requires OPENROUTER_API_KEY" });
        }
      })
      .default({}),
  })
  .default({});

const EvidenceSchema = z
  .object({
    trace: z.enum(["off", "on-failure", "on"]).default("off"),
    screenshots: ScreenshotSchema,
    screenshotMasks: z.array(z.string()).default([]),
    visualBaselinePath: z.string().min(1).optional(),
    outputDir: z.string().min(1).default("reports"),
    diagnostics: DiagnosticsSchema,
    analysis: AnalysisSchema,
  })
  .default({});

export const ProfileConfigSchema = z
  .object({
    target: TargetSchema,
    limits: LimitsSchema,
    safety: SafetySchema,
    auth: AuthSchema,
    successCriteria: z.array(SuccessCriterionSchema).default([]),
    evidence: EvidenceSchema,
    confirmation: z.enum(["off", "failures"]).default("failures"),
    baselinePath: z.string().min(1).optional(),
    ignoredElements: z.array(z.string()).default([]),
    ignoredErrors: z.array(z.string()).default([]),
  })
  .superRefine((profile, ctx) => {
    const seenActionKeys = new Set<string>();
    for (const [index, criterion] of profile.successCriteria.entries()) {
      if (seenActionKeys.has(criterion.actionKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["successCriteria", index, "actionKey"],
          message: "Each action may have only one success criterion.",
        });
      }
      seenActionKeys.add(criterion.actionKey);
    }
    if (profile.target.startUrl === undefined && profile.target.entryPoint === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["target"],
        message: "Target must specify either startUrl or entryPoint.",
      });
    }
  });

export const ConfigSchema = z.object({
  profiles: z.record(z.string().min(1), ProfileConfigSchema),
});

export type ProfileConfig = z.infer<typeof ProfileConfigSchema>;
export type CrawlerConfig = z.infer<typeof ConfigSchema>;

function defaultAdapterForPlatform(platform: Platform): AdapterKind {
  switch (platform) {
    case "web":
      return "cdp";
    case "windows":
      return "windows-uia";
    case "macos":
      return "macos-ax";
    case "java-windows":
    case "java-macos":
      return "java-access-bridge";
  }
}

function isRemoteEntry(entryPoint: string): boolean {
  try {
    const url = new URL(entryPoint);
    return url.hostname !== "localhost" && url.hostname !== "127.0.0.1" && url.hostname !== "::1";
  } catch {
    return false;
  }
}

/**
 * Parses and validates raw JSON configuration using Zod, throwing detailed startup errors.
 */
export function parseConfig(raw: unknown): CrawlerConfig {
  return ConfigSchema.parse(raw);
}

/**
 * Loads and validates a DP Crawler JSON configuration file from disk.
 */
export async function loadConfigFile(filePath: string): Promise<CrawlerConfig> {
  const content = await readFile(filePath, "utf8");
  const parsed: unknown = JSON.parse(content);
  return parseConfig(parsed);
}

/**
 * Selects a named profile from a validated configuration.
 */
export function getProfile(config: CrawlerConfig, profileName: string): ProfileConfig {
  const profile = config.profiles[profileName];
  if (profile === undefined) {
    throw new Error(`Profile "${profileName}" not found in configuration.`);
  }
  return profile;
}

/**
 * Converts a validated ProfileConfig into a brain-ready TargetDescriptor.
 */
export function profileToTargetDescriptor(profileName: string, profile: ProfileConfig): TargetDescriptor {
  const entryPoint = profile.target.startUrl ?? profile.target.entryPoint ?? "";
  return {
    id: profile.target.id ?? profileName,
    name: profile.target.name ?? profileName,
    platform: profile.target.platform,
    adapter: profile.target.adapter ?? defaultAdapterForPlatform(profile.target.platform),
    entryPoint,
    allowedOrigins: profile.target.allowedOrigins,
    ...(profile.target.processIdentity !== undefined
      ? { processIdentity: profile.target.processIdentity }
      : {}),
    ...(profile.target.buildId !== undefined ? { buildId: profile.target.buildId } : {}),
    ...(profile.target.cdpEndpoint !== undefined ? { cdpEndpoint: profile.target.cdpEndpoint } : {}),
    isRemote: isRemoteEntry(entryPoint),
    successCriteria: profile.successCriteria,
    auth: {
      mode: profile.auth.mode,
      ...(profile.auth.storageStatePath !== undefined ? { storageStatePath: profile.auth.storageStatePath } : {}),
      ...(profile.auth.sessionStoragePath !== undefined
        ? { sessionStoragePath: profile.auth.sessionStoragePath }
        : {}),
      ...(profile.auth.tokenEnvVar !== undefined ? { tokenEnvVar: profile.auth.tokenEnvVar } : {}),
      ...(profile.auth.loginUrl !== undefined ? { loginUrl: profile.auth.loginUrl } : {}),
      ...(profile.auth.expectedAuthenticatedSelector !== undefined
        ? { expectedAuthenticatedSelector: profile.auth.expectedAuthenticatedSelector }
        : {}),
    },
    evidence: {
      outputDir: profile.evidence.outputDir,
      screenshots: profile.evidence.screenshots.enabled,
      screenshotMasks: profile.evidence.screenshotMasks,
      ...(profile.evidence.visualBaselinePath !== undefined
        ? { visualBaselinePath: profile.evidence.visualBaselinePath }
        : {}),
      trace: profile.evidence.trace,
      screenshotConfig: {
        initial: profile.evidence.screenshots.initial,
        beforeAction: profile.evidence.screenshots.beforeAction,
        afterAction: profile.evidence.screenshots.afterAction,
        onError: profile.evidence.screenshots.onError,
        fullPage: profile.evidence.screenshots.fullPage,
        elementRegion: profile.evidence.screenshots.elementRegion,
        redactSensitiveRegions: profile.evidence.screenshots.redactSensitiveRegions,
        quality: profile.evidence.screenshots.quality,
        format: profile.evidence.screenshots.format,
      },
      diagnostics: {
        console: profile.evidence.diagnostics.console,
        exceptions: profile.evidence.diagnostics.exceptions,
        network: profile.evidence.diagnostics.network,
        navigation: profile.evidence.diagnostics.navigation,
        websocketMetadata: profile.evidence.diagnostics.websocketMetadata,
        captureRequestBodies: profile.evidence.diagnostics.captureRequestBodies,
        captureResponseBodies: profile.evidence.diagnostics.captureResponseBodies,
        maxBodyBytes: profile.evidence.diagnostics.maxBodyBytes,
      },
      analysis: {
        level1: {
          enabled: profile.evidence.analysis.level1.enabled,
          minConfidence: profile.evidence.analysis.level1.minConfidence,
          enabledRules: profile.evidence.analysis.level1.enabledRules,
          disabledRules: profile.evidence.analysis.level1.disabledRules,
        },
        level2: {
          enabled: profile.evidence.analysis.level2.enabled,
          provider: profile.evidence.analysis.level2.provider,
          model: profile.evidence.analysis.level2.model,
          ...(profile.evidence.analysis.level2.endpoint ? { endpoint: profile.evidence.analysis.level2.endpoint } : {}),
          ...(profile.evidence.analysis.level2.apiKeyEnvVar ? { apiKeyEnvVar: profile.evidence.analysis.level2.apiKeyEnvVar } : {}),
          sendScreenshots: profile.evidence.analysis.level2.sendScreenshots,
          sendDomSnapshots: profile.evidence.analysis.level2.sendDomSnapshots,
          sendNetworkBodies: profile.evidence.analysis.level2.sendNetworkBodies,
          maxEvidenceBytes: profile.evidence.analysis.level2.maxEvidenceBytes,
          timeoutSeconds: profile.evidence.analysis.level2.timeoutSeconds,
        },
      },
    },
    ...(profile.target.platform === "windows"
      ? {
          windows: {
            uiaBackend: profile.target.uiaBackend,
            ...(profile.target.helperCommand !== undefined
              ? { helperCommand: profile.target.helperCommand }
              : {}),
            ...(profile.target.helperArgs !== undefined
              ? { helperArgs: profile.target.helperArgs }
              : {}),
            ...(profile.target.operationTimeoutMs !== undefined
              ? { operationTimeoutMs: profile.target.operationTimeoutMs }
              : {}),
            ...(profile.target.startCommand !== undefined
              ? { startCommand: profile.target.startCommand }
              : {}),
          },
        }
      : {}),
    ...(profile.target.platform === "macos"
      ? {
          macos: {
            ...(profile.target.helperCommand !== undefined
              ? { helperCommand: profile.target.helperCommand }
              : {}),
            ...(profile.target.helperArgs !== undefined
              ? { helperArgs: profile.target.helperArgs }
              : {}),
            ...(profile.target.operationTimeoutMs !== undefined
              ? { operationTimeoutMs: profile.target.operationTimeoutMs }
              : {}),
            ...(profile.target.startCommand !== undefined
              ? { startCommand: profile.target.startCommand }
              : {}),
            ...(profile.target.bundleId !== undefined ? { bundleId: profile.target.bundleId } : {}),
            ...(profile.target.includeMenuBar !== undefined
              ? { includeMenuBar: profile.target.includeMenuBar }
              : {}),
          },
        }
      : {}),
    ...(profile.target.platform === "java-windows" || profile.target.platform === "java-macos"
      ? {
          java: {
            ...(profile.target.toolkit !== undefined ? { toolkit: profile.target.toolkit } : {}),
            ...(profile.target.helperCommand !== undefined
              ? { helperCommand: profile.target.helperCommand }
              : {}),
            ...(profile.target.helperArgs !== undefined
              ? { helperArgs: profile.target.helperArgs }
              : {}),
            ...(profile.target.operationTimeoutMs !== undefined
              ? { operationTimeoutMs: profile.target.operationTimeoutMs }
              : {}),
            ...(profile.target.startCommand !== undefined
              ? { startCommand: profile.target.startCommand }
              : {}),
            ...(profile.target.javaHome !== undefined ? { javaHome: profile.target.javaHome } : {}),
            ...(profile.target.modulePath !== undefined ? { modulePath: profile.target.modulePath } : {}),
            ...(profile.target.mainClass !== undefined ? { mainClass: profile.target.mainClass } : {}),
            ...(profile.target.bundleId !== undefined ? { bundleId: profile.target.bundleId } : {}),
            ...(profile.target.includeMenuBar !== undefined
              ? { includeMenuBar: profile.target.includeMenuBar }
              : {}),
          },
        }
      : {}),
    safety: {
      allowFormSubmission: profile.safety.allowFormSubmission,
      allowExternalNavigation: profile.safety.allowExternalNavigation,
      confirmRemote: profile.safety.confirmRemote,
      testDataConfirmed: profile.safety.testDataConfirmed,
      verificationLevel: profile.safety.verificationLevel,
      allowMutationsOnVerifiedEnv: profile.safety.allowMutationsOnVerifiedEnv,
      globalDenyTerms: profile.safety.globalDenyTerms,
      targetDenyTerms: profile.safety.targetDenyTerms,
      profileDenyTerms: profile.safety.profileDenyTerms,
      exceptions: profile.safety.exceptions,
      network: {
        allowHttpMutations: profile.safety.allowHttpMutations,
        denyEndpoints: profile.safety.denyEndpoints,
        allowWebSocketConnections: profile.safety.allowWebSocketConnections,
      },
    },
  };
}

/**
 * Computes a deterministic SHA-256 hash for a validated profile configuration.
 */
export function hashConfig(profile: ProfileConfig): string {
  return createHash("sha256").update(JSON.stringify(profile)).digest("hex").slice(0, 16);
}
