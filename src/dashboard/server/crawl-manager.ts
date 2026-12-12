import { createHash, randomUUID } from "node:crypto";
import { access, constants, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDefaultRegistry, type AdapterRegistry } from "../../adapters/registry.js";
import { buildContextOptions, loadSessionStorageFile } from "../../adapters/web/auth.js";
import { evaluateHttpRequestSafety } from "../../adapters/web/network-guard.js";
import { runCrawl } from "../../brain/crawler.js";
import { renderHtmlReport } from "../../brain/report/html.js";
import { renderJsonReport } from "../../brain/report/json.js";
import { renderMarkdownReport } from "../../brain/report/markdown.js";
import { ProfileConfigSchema, profileToTargetDescriptor } from "../../config.js";
import { runConfiguredEnrichment } from "../../enrichment/orchestrator.js";
import type { CrawlReport, Platform, TargetDescriptor } from "../../model/index.js";
import type {
  CrawlPresetConfig,
  CrawlSessionKpis,
  CrawlSessionRecord,
  DashboardEventEnvelope,
  DashboardEventType,
  FindingSeverity,
  InputRequest,
  InputResponse,
  ProjectRecord,
  SafetyPosture,
} from "../shared/types.js";
import type { InputProvider } from "../../model/session.js";
import type { DashboardEventManager } from "./event-manager.js";
import type { DashboardStorage } from "./storage.js";
import { InputRequestManager } from "./input-request-manager.js";

function computeSafetyPosture(safety: CrawlPresetConfig["safety"]): SafetyPosture {
  if (safety.allowDestructive && (safety.allowExternalNavigation || safety.httpMutationPolicy === "allow")) {
    return "unrestricted";
  }
  if (
    safety.allowDestructive ||
    safety.allowFormSubmission ||
    safety.allowExternalNavigation ||
    safety.httpMutationPolicy !== "block" ||
    safety.websocketPolicy === "allow"
  ) {
    return "elevated";
  }
  return "safe";
}

function emptyKpis(): CrawlSessionKpis {
  return {
    pagesDiscovered: 0,
    elementsInspected: 0,
    actionsExecuted: 0,
    screenshotsCaptured: 0,
    findingsCount: 0,
    severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 },
    networkRequests: 0,
    failedRequests: 0,
    consoleErrors: 0,
  };
}

export function buildTargetDescriptor(
  projectId: string,
  config: CrawlPresetConfig,
  outputDir: string,
  runId: string,
  host: NodeJS.Platform = process.platform
): TargetDescriptor {
  let derivedOrigins = [...config.safety.allowedOrigins];
  if (derivedOrigins.length === 0 && config.target.platform === "web") {
    try {
      derivedOrigins = [new URL(config.target.entryPoint).origin];
    } catch {
      derivedOrigins = [];
    }
  }

  const expectedAdapter = {
    web: "cdp", electron: "electron-cdp", tauri: "tauri-webview",
    windows: "windows-uia", macos: "macos-ax", java: "java-access-bridge",
  }[config.target.platform];
  if (config.target.adapter !== expectedAdapter) {
    throw new Error(`Platform ${config.target.platform} requires adapter ${expectedAdapter}.`);
  }
  if ((config.target.platform === "java" || config.target.platform === "tauri") && host !== "darwin" && host !== "win32") {
    throw new Error(`${config.target.platform} crawling is not supported on host ${host}. Use a supported Windows or macOS host.`);
  }
  if (config.target.platform !== "web" && config.auth && config.auth.mode !== "none") {
    throw new Error("Saved authentication and API token configuration are supported by the web adapter only.");
  }
  const targetPlatform: Platform = config.target.platform === "java"
    ? (host === "darwin" ? "java-macos" : "java-windows")
    : config.target.platform === "electron" || config.target.platform === "tauri"
      ? (host === "win32" ? "windows" : host === "darwin" ? "macos" : "web")
      : config.target.platform;

  const profileConfig = ProfileConfigSchema.parse({
    target: {
      id: projectId,
      name: config.name,
      platform: targetPlatform,
      adapter: config.target.adapter,
      entryPoint: config.target.entryPoint,
      allowedOrigins: derivedOrigins,
      ...(config.target.cdpEndpoint ? { cdpEndpoint: config.target.cdpEndpoint } : {}),
      ...(config.target.processIdentity ? { processIdentity: config.target.processIdentity } : {}),
    },
    limits: {
      maxDepth: config.scope.maxDepth,
      maxPages: config.scope.maxPages,
      maxInteractions: config.scope.maxInteractions,
      maxRunMinutes: config.scope.maxRunMinutes,
      maxElementRetries: config.scope.maxElementRetries,
      maxRediscoveryPerState: config.scope.maxRediscoveryPerState,
    },
    safety: {
      confirmRemote: config.safety.confirmRemote,
      testDataConfirmed: config.safety.testEnvironmentConfirmed,
      verificationLevel: config.safety.verificationLevel ?? "NONE",
      allowMutationsOnVerifiedEnv: config.safety.httpMutationPolicy === "allow" || config.safety.allowDestructive,
      allowFormSubmission: config.safety.allowFormSubmission,
      allowExternalNavigation: config.safety.allowExternalNavigation,
      denyEndpoints: config.safety.blockedUrlPatterns.map(endpoint => ({ endpoint, reason: "Blocked URL pattern" })),
      allowHttpMutations: config.safety.httpMutationPolicy === "allow"
        ? (config.safety.allowHttpMutations ?? []).map(rule => ({ ...rule, match: "exact" })) : [],
      allowWebSocketConnections: config.safety.websocketPolicy === "allow" ? config.safety.allowWebSocketConnections ?? [] : [],
    },
    auth: config.auth ?? { mode: "none" },
    successCriteria: config.successCriteria ?? [],
    evidence: {
      outputDir,
      screenshots: {
        enabled: config.capture.screenshots,
        quality: config.capture.screenshotQuality,
        format: config.capture.screenshotFormat,
        fullPage: config.capture.fullPageScreenshots,
      },
      ...(config.capture.visualBaselinePath !== undefined
        ? { visualBaselinePath: config.capture.visualBaselinePath }
        : {}),
      diagnostics: {
        console: config.capture.consoleMonitoring,
        exceptions: config.capture.runtimeDiagnostics,
        network: config.capture.networkMonitoring,
        websocketMetadata: config.capture.websocketMonitoring,
      },
      analysis: {
        level1: { enabled: config.capture.level1Analysis },
        level2: {
          enabled: config.capture.level2Analysis,
          provider: config.capture.level2Provider,
          model: config.capture.level2Model,
          ...(config.capture.level2Endpoint ? { endpoint: config.capture.level2Endpoint } : {}),
          ...(config.capture.level2ApiKeyEnvVar ? { apiKeyEnvVar: config.capture.level2ApiKeyEnvVar } : {}),
          maxEvidenceBytes: config.capture.level2MaxEvidenceBytes,
          timeoutSeconds: config.capture.level2TimeoutSeconds,
        },
      },
    },
    confirmation: "off",
  });

  const baseTarget = profileToTargetDescriptor(projectId, profileConfig);
  return {
    ...baseTarget,
    ...(config.target.platform === "web"
      ? {
          headless: !(config.capture.showLiveBrowser ?? true),
          liveStream: config.capture.screenshots,
        }
      : {}),
    evidence: {
      ...baseTarget.evidence,
      outputDir,
      runId,
      screenshots: config.capture.screenshots,
      screenshotMasks: [],
      trace: "off",
    },
  };
}

export class CrawlJobManager {
  private sessionUpdates: Promise<void> = Promise.resolve();
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly registry: AdapterRegistry;
  private readonly inputRequestManager: InputRequestManager;

  constructor(
    private readonly storage: DashboardStorage,
    private readonly eventManager: DashboardEventManager,
    registry?: AdapterRegistry
  ) {
    this.registry = registry ?? createDefaultRegistry();
    this.inputRequestManager = new InputRequestManager(storage, eventManager);
  }

  /**
   * Creates an InputProvider that uses the InputRequestManager.
   * This is passed to the crawl engine to enable human-in-the-loop input.
   */
  private createInputProvider(sessionId: string): InputProvider {
    const manager = this.inputRequestManager;
    return {
      async requestInput(request: InputRequest): Promise<InputResponse> {
        return manager.requestInput({ ...request, sessionId, status: "pending" });
      },
      async cancelInput(requestId: string): Promise<void> {
        return manager.cancelRequest(requestId);
      },
    };
  }

  async runPreflight(config: CrawlPresetConfig): Promise<{
    ok: boolean;
    checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail"; message: string }>;
  }> {
    const checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail"; message: string }> = [];
    const adapter = this.registry.get(config.target.adapter);
    const mutationsEnabled = config.safety.httpMutationPolicy === "allow" || config.safety.allowDestructive;
    const verified = config.safety.verificationLevel === "MEDIUM" || config.safety.verificationLevel === "HIGH";
    checks.push({
      id: "mutation-policy", label: "HTTP mutation policy", status: mutationsEnabled && !verified ? "warn" : "pass",
      message: mutationsEnabled && !verified
        ? "HTTP mutations remain blocked: select a verified test environment level before permitting endpoint exceptions."
        : config.safety.httpMutationPolicy === "allow"
          ? `Only ${(config.safety.allowHttpMutations ?? []).length} exact method/path exception(s) can pass; origin and deny rules still apply.`
          : "HTTP mutations are blocked. Login POST requests require an explicit endpoint exception and verified environment.",
    });
    if (config.safety.allowFormSubmission) checks.push({
      id: "form-policy", label: "Form submission", status: "warn",
      message: "Form permission does not override denied actions or HTTP policy. Human input requests authorize only the requested controls.",
    });

    if (!adapter) {
      checks.push({
        id: "adapter-registered",
        label: "Adapter registration",
        status: "fail",
        message: `Adapter "${config.target.adapter}" is not registered.`,
      });
    } else {
      try {
        const probe = buildTargetDescriptor("preflight", config, this.storage.runsOutputDir, "preflight");
        const avail = await adapter.checkAvailability(probe);
        checks.push({
          id: "adapter-availability",
          label: "Adapter host availability",
          status: avail.available ? "pass" : "fail",
          message: avail.details.join(" ") || (avail.available ? "Adapter ready." : "Adapter unavailable."),
        });
      } catch (err) {
        checks.push({
          id: "adapter-availability",
          label: "Adapter host availability",
          status: "fail",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (config.target.platform === "web" && config.auth && config.auth.mode !== "none") {
      try {
        const target = buildTargetDescriptor("preflight", config, this.storage.runsOutputDir, "preflight");
        buildContextOptions(target);
        if (config.auth.sessionStoragePath) loadSessionStorageFile(config.auth.sessionStoragePath);
        checks.push({ id: "authentication", label: "Authentication configuration", status: "pass",
          message: "Authentication references are available. Session validity is checked when the target opens." });
      } catch (err) {
        checks.push({ id: "authentication", label: "Authentication configuration", status: "fail",
          message: err instanceof Error ? err.message : "Authentication configuration is unavailable." });
      }
    }

    if (config.target.platform === "web") {
      try {
        const url = new URL(config.target.entryPoint);
        const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
        if (!isLocal && !config.safety.confirmRemote) {
          checks.push({
            id: "remote-safety",
            label: "Remote target safety",
            status: "warn",
            message: `Target "${url.origin}" is non-local and confirmRemote is false.`,
          });
        } else {
          checks.push({
            id: "target-url",
            label: "Target URL syntax",
            status: "pass",
            message: `Valid origin ${url.origin}.`,
          });
        }

        if (config.safety.allowedOrigins.length > 0 && !config.safety.allowedOrigins.includes(url.origin)) {
          checks.push({
            id: "origin-consistency",
            label: "Allowed origins consistency",
            status: "warn",
            message: `Entry origin ${url.origin} is not listed in allowedOrigins.`,
          });
        } else {
          checks.push({
            id: "origin-consistency",
            label: "Allowed origins consistency",
            status: "pass",
            message: "Allowed origins match target entry origin.",
          });
        }
      } catch {
        checks.push({
          id: "target-url",
          label: "Target URL syntax",
          status: "fail",
          message: `Invalid web URL: "${config.target.entryPoint}".`,
        });
      }
    }

    try {
      await mkdir(this.storage.runsOutputDir, { recursive: true });
      await access(this.storage.runsOutputDir, constants.W_OK);
      checks.push({
        id: "output-writable",
        label: "Evidence storage writable",
        status: "pass",
        message: "Dashboard run storage directory is writable.",
      });
    } catch (err) {
      checks.push({
        id: "output-writable",
        label: "Evidence storage writable",
        status: "fail",
        message: err instanceof Error ? err.message : String(err),
      });
    }

    const ok = !checks.some((c) => c.status === "fail");
    return { ok, checks };
  }

  evaluateUrl(params: {
    url: string;
    allowedOrigins: readonly string[];
    blockedUrlPatterns: readonly string[];
    allowExternalNavigation: boolean;
    httpMutationPolicy: "block" | "read-only-get" | "allow";
    method: string;
    entryPoint?: string;
    verificationLevel?: "NONE" | "LOW" | "MEDIUM" | "HIGH";
    allowHttpMutations?: CrawlPresetConfig["safety"]["allowHttpMutations"];
  }) {
    const target: TargetDescriptor = {
      id: "safety-eval",
      name: "safety-eval",
      platform: "web",
      adapter: "cdp",
      entryPoint: params.entryPoint ?? params.allowedOrigins[0] ?? params.url,
      allowedOrigins: params.allowedOrigins.length > 0 ? [...params.allowedOrigins] : [new URL(params.entryPoint ?? params.url).origin],
      isRemote: false,
      safety: {
        confirmRemote: false,
        testDataConfirmed: true,
        verificationLevel: params.verificationLevel ?? "NONE",
        allowMutationsOnVerifiedEnv: params.httpMutationPolicy === "allow",
        globalDenyTerms: [],
        targetDenyTerms: [],
        profileDenyTerms: [],
        exceptions: [],
        network: {
          denyEndpoints: params.blockedUrlPatterns.map((pattern) => ({
            endpoint: pattern,
            reason: "Blocked URL pattern",
          })),
          allowHttpMutations: params.httpMutationPolicy === "allow"
            ? (params.allowHttpMutations ?? []).map(rule => ({ ...rule, match: "exact" })) : [],
          allowWebSocketConnections: [],
        },
      },
    };

    return evaluateHttpRequestSafety(params.url, params.method, target);
  }

  async launchCrawl(params: {
    project: ProjectRecord;
    config: CrawlPresetConfig;
    confirmedElevated?: boolean;
    deferExecution?: boolean;
  }): Promise<CrawlSessionRecord> {
    const posture = computeSafetyPosture(params.config.safety);
    if (posture !== "safe" && !params.confirmedElevated) {
      throw new Error(
        `Safety posture "${posture}" requires explicit elevated confirmation before starting the crawl.`
      );
    }

    const sessionId = `sess_${randomUUID().slice(0, 10)}`;
    const runId = `run_${Date.now().toString(36)}_${sessionId.slice(5, 9)}`;
    const outputDir = path.join(this.storage.runsOutputDir, sessionId);
    await mkdir(outputDir, { recursive: true });

    const session: CrawlSessionRecord = {
      id: sessionId,
      runId,
      projectId: params.project.id,
      projectName: params.project.name,
      targetEntryPoint: params.config.target.entryPoint,
      platform: params.config.target.platform,
      adapter: params.config.target.adapter,
      state: "queued",
      safetyPosture: posture,
      createdAt: new Date().toISOString(),
      outputDir,
      config: params.config,
      kpis: emptyKpis(),
      limitations: [],
      supportsPauseResume: false,
      supportsCancel: true,
    };

    const insert = this.sessionUpdates.then(async () => {
      const sessions = await this.storage.listSessions();
      await this.storage.saveSessions([session, ...sessions]);
    });
    this.sessionUpdates = insert.catch(() => {});
    await insert;

    // Remote jobs keep the queued record but execute only on the assigned worker.
    if (!params.deferExecution) void this.executeJob(session, params.project);

    return session;
  }

  async startRemoteCrawl(sessionId: string): Promise<void> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (!session || session.state !== "queued") throw new Error("Remote crawl is not queued.");
    await this.updateSession(sessionId, {
      state: "running", startedAt: new Date().toISOString(), currentStep: "Worker started crawl",
    });
  }

  async recordRemoteEvent(sessionId: string, event: {
    type: DashboardEventType;
    level: "debug" | "info" | "warn" | "error";
    category: DashboardEventEnvelope["category"];
    message: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (!session || !["running", "cancelling"].includes(session.state)) return;
    if (event.type === "page.discovered" || event.type === "interaction.started" || event.type === "crawl.progress") {
      await this.updateSession(sessionId, {
        currentStep: event.message,
        ...(typeof event.payload.location === "string" ? { currentUrl: event.payload.location } : {}),
        ...(typeof event.payload.url === "string" ? { currentUrl: event.payload.url } : {}),
      });
    }
    await this.eventManager.publish({ sessionId, ...event });
  }

  async requestRemoteInput(sessionId: string, request: InputRequest): Promise<InputResponse> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (!session || !["running", "cancelling"].includes(session.state) || !session.config.capture.enableInteractiveInput) {
      throw new Error("Interactive input is unavailable for this worker session.");
    }
    return this.inputRequestManager.requestInput({ ...request, sessionId, status: "pending" });
  }

  async cancelRemoteInput(sessionId: string, requestId: string): Promise<void> {
    const pending = this.inputRequestManager.getPendingRequest(requestId);
    if (pending?.sessionId === sessionId) await this.inputRequestManager.cancelRequest(requestId);
  }

  async cleanupRemoteInputs(sessionId: string): Promise<void> {
    await this.inputRequestManager.cleanupSession(sessionId);
  }

  async completeRemoteCrawl(sessionId: string, report: CrawlReport, screenshotCount: number): Promise<void> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (!session || !["running", "cancelling"].includes(session.state)) throw new Error("Remote crawl is not active.");
    if (report.targetId !== session.projectId || report.targetEntryPoint !== session.targetEntryPoint) {
      throw new Error("Worker report does not match the assigned target.");
    }
    if (report.completionStatus !== "COMPLETED") {
      throw new Error(report.completionReason ?? `Worker crawl ended with ${report.completionStatus}.`);
    }
    await Promise.all([
      writeFile(path.join(session.outputDir, "report.html"), renderHtmlReport(report), "utf8"),
      writeFile(path.join(session.outputDir, "bugs.md"), renderMarkdownReport(report), "utf8"),
    ]);
    const severityCounts: Record<FindingSeverity, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
    for (const finding of report.findings) severityCounts[finding.severity]++;
    const events = await this.storage.loadSessionEvents(sessionId);
    const finishedAt = new Date().toISOString();
    await this.updateSession(sessionId, {
      state: "completed", finishedAt, durationMs: report.operational.durationMs,
      kpis: {
        pagesDiscovered: report.behaviorGraph?.nodes.length ?? events.filter((item) => item.type === "page.discovered").length,
        elementsInspected: report.coverage.discovered,
        actionsExecuted: report.coverage.tested,
        screenshotsCaptured: screenshotCount,
        findingsCount: report.findings.length,
        severityCounts,
        networkRequests: report.diagnostics?.network?.length ?? 0,
        failedRequests: report.diagnostics?.network?.filter((item) => !item.ok).length ?? 0,
        consoleErrors: report.diagnostics?.console?.length ?? 0,
      },
      limitations: [...report.limitations],
      currentStep: "Worker crawl completed",
    });
    await this.updateProjectLastRun(session.projectId, finishedAt, "completed");
    await this.eventManager.publish({ sessionId, type: "crawl.completed", level: "info", category: "lifecycle",
      message: `Worker crawl completed (${report.findings.length} findings, ${report.coverage.tested} tested)`,
      payload: { state: "completed", findingsCount: report.findings.length } });
  }

  async failRemoteCrawl(sessionId: string, state: "failed" | "cancelled", reason: string): Promise<void> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (!session || !["queued", "running", "cancelling"].includes(session.state)) return;
    const finishedAt = new Date().toISOString();
    await this.updateSession(sessionId, { state, finishedAt, failureReason: reason, currentStep: reason });
    await this.updateProjectLastRun(session.projectId, finishedAt, state);
    await this.eventManager.publish({ sessionId, type: state === "cancelled" ? "crawl.cancelled" : "crawl.failed",
      level: state === "cancelled" ? "warn" : "error", category: "lifecycle", message: reason,
      payload: { state, failureReason: reason } });
  }

  async requestRemoteCancellation(sessionId: string): Promise<void> {
    const session = (await this.storage.listSessions()).find((item) => item.id === sessionId);
    if (session?.state === "running") {
      await this.updateSession(sessionId, { state: "cancelling", currentStep: "Waiting for worker to stop" });
    } else if (session?.state === "queued") {
      await this.failRemoteCrawl(sessionId, "cancelled", "Cancelled before worker execution.");
    }
  }

  async cancelCrawl(sessionId: string): Promise<CrawlSessionRecord | null> {
    const sessions = await this.storage.listSessions();
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return null;

    const controller = this.activeControllers.get(sessionId);
    if (controller) {
      await this.updateSession(sessionId, { state: "cancelling" });
      controller.abort();
    } else if (session.state === "queued" || session.state === "starting" || session.state === "running") {
      await this.updateSession(sessionId, {
        state: "cancelled",
        finishedAt: new Date().toISOString(),
        failureReason: "Cancelled before execution started.",
      });
    }

    // Clean up any pending input requests
    await this.inputRequestManager.cleanupSession(sessionId);

    const updated = (await this.storage.listSessions()).find((s) => s.id === sessionId);
    return updated ?? null;
  }

  private updateSession(sessionId: string, patch: Partial<CrawlSessionRecord>): Promise<void> {
    const update = this.sessionUpdates.then(async () => {
      const sessions = await this.storage.listSessions();
      const idx = sessions.findIndex((s) => s.id === sessionId);
      if (idx < 0) return;
      sessions[idx] = { ...sessions[idx]!, ...patch };
      await this.storage.saveSessions(sessions);
    });
    this.sessionUpdates = update.catch(() => {});
    return update;
  }

  private async executeJob(session: CrawlSessionRecord, project: ProjectRecord): Promise<void> {
    const controller = new AbortController();
    this.activeControllers.set(session.id, controller);
    const startedAt = new Date().toISOString();
    let kpis = emptyKpis();
    let currentUrl = session.targetEntryPoint;
    let currentStep = "Initializing adapter";
    let latestScreenshotId: string | undefined;
    let lastSuccessfulStep: string | undefined;

    await this.updateSession(session.id, { state: "starting", startedAt, currentUrl, currentStep });

    try {
      const adapter = this.registry.require(session.adapter);
      const target = buildTargetDescriptor(project.id, session.config, session.outputDir, session.runId);
      const configHash = createHash("sha256").update(JSON.stringify(session.config)).digest("hex").slice(0, 12);

      // Keep adapter prototype methods and their receiver intact. Open a fresh
      // session on every call, including recovery after a failed interaction.
      const inputProvider = this.createInputProvider(session.id);
      const dashboardAdapter = new Proxy(adapter, {
        get(original, property) {
          if (property === "openSession") {
            return async (descriptor: TargetDescriptor) => {
              const opened = await original.openSession(descriptor);
              return new Proxy(opened, {
                get(base, key) {
                  if (key === "inputProvider" && session.config.capture.enableInteractiveInput) return inputProvider;
                  const value = Reflect.get(base, key, base);
                  return typeof value === "function" ? value.bind(base) : value;
                },
              });
            };
          }
          const value = Reflect.get(original, property, original);
          return typeof value === "function" ? value.bind(original) : value;
        },
      });

      await this.updateSession(session.id, { state: "running" });

      const report = await runCrawl({
        adapter: dashboardAdapter,
        target,
        profile: project.name,
        configHash,
        limits: {
          maxDepth: session.config.scope.maxDepth,
          maxPages: session.config.scope.maxPages,
          maxInteractions: session.config.scope.maxInteractions,
          maxRunMinutes: session.config.scope.maxRunMinutes,
          maxElementRetries: session.config.scope.maxElementRetries,
          maxRediscoveryPerState: session.config.scope.maxRediscoveryPerState,
        },
        confirmationMode: "off",
        ...(session.config.scope.featureScope
          ? { featureScope: session.config.scope.featureScope }
          : {}),
        abortSignal: controller.signal,
        onDashboardEvent: (evt) => {
          if (evt.type === "browser.frame") {
            void this.eventManager.publish({
              sessionId: session.id,
              type: "browser.frame",
              level: "debug",
              category: "screenshot",
              message: evt.message,
              payload: evt.payload,
              volatile: true,
            });
            return;
          }

          if (
            evt.type === "input.requested" ||
            evt.type === "input.responded" ||
            evt.type === "input.skipped" ||
            evt.type === "input.timeout"
          ) {
            if (evt.type === "input.requested") {
              currentStep = evt.message;
              void this.updateSession(session.id, { currentStep });
            }
            // InputRequestManager already persists and publishes the authoritative input.* events
            return;
          }

          if (evt.type === "page.discovered") {
            kpis = { ...kpis, pagesDiscovered: kpis.pagesDiscovered + 1 };
            if (typeof evt.payload.location === "string") currentUrl = evt.payload.location;
            currentStep = evt.message;
            void this.updateSession(session.id, { kpis, currentUrl, currentStep });
          } else if (evt.type === "screenshot.captured") {
            kpis = { ...kpis, screenshotsCaptured: kpis.screenshotsCaptured + 1 };
            if (typeof evt.payload.evidenceId === "string") {
              latestScreenshotId = evt.payload.evidenceId;
            }
            void this.updateSession(session.id, {
              kpis,
              ...(latestScreenshotId ? { latestScreenshotId } : {}),
            });
          } else if (evt.type === "interaction.started") {
            currentStep = evt.message;
            if (typeof evt.payload.url === "string") currentUrl = evt.payload.url;
            void this.updateSession(session.id, { currentUrl, currentStep });
          } else if (evt.type === "interaction.completed") {
            lastSuccessfulStep = evt.message;
          } else if (evt.type === "crawl.progress") {
            if (typeof evt.payload.discovered === "number") {
              kpis = { ...kpis, elementsInspected: evt.payload.discovered };
            }
            if (typeof evt.payload.tested === "number") {
              kpis = { ...kpis, actionsExecuted: evt.payload.tested };
            }
            if (typeof evt.payload.findingsCount === "number") {
              kpis = { ...kpis, findingsCount: evt.payload.findingsCount };
            }
            if (typeof evt.payload.currentUrl === "string") currentUrl = evt.payload.currentUrl;
            if (typeof evt.payload.currentStep === "string") currentStep = evt.payload.currentStep;
            void this.updateSession(session.id, {
              kpis,
              currentUrl,
              currentStep,
              ...(latestScreenshotId ? { latestScreenshotId } : {}),
              ...(lastSuccessfulStep ? { lastSuccessfulStep } : {}),
            });
          }

          void this.eventManager.publish({
            sessionId: session.id,
            type: evt.type,
            level: evt.level ?? "info",
            category: evt.category ?? "lifecycle",
            message: evt.message,
            payload: evt.payload,
          });
        },
      });

      // Persist standard CLI-compatible report outputs
      await Promise.all([
        writeFile(path.join(session.outputDir, "report.json"), renderJsonReport(report), "utf8"),
        writeFile(path.join(session.outputDir, "report.html"), renderHtmlReport(report), "utf8"),
        writeFile(path.join(session.outputDir, "bugs.md"), renderMarkdownReport(report), "utf8"),
      ]);

      const level2 = target.evidence?.analysis?.level2;
      const enrichment = level2?.enabled && report.completionStatus !== "RUN_BLOCKED"
        ? await runConfiguredEnrichment({ report, outputDir: session.outputDir, config: level2 })
        : undefined;
      if (enrichment) {
        await this.eventManager.publish({
          sessionId: session.id,
          type: "analysis.completed",
          level: enrichment.status === "failed" ? "warn" : "info",
          category: "analysis",
          message: `Level 2 ${enrichment.status}: ${enrichment.message}`,
          payload: { status: enrichment.status, advisoryOnly: true, enrichedCount: enrichment.enrichedCount },
        });
      }

      if (report.completionStatus === "RUN_BLOCKED") {
        throw new Error(report.completionReason ?? "Crawl blocked by safety or adapter availability");
      }

      const severityCounts: Record<FindingSeverity, number> = {
        CRITICAL: 0,
        HIGH: 0,
        MEDIUM: 0,
        LOW: 0,
        INFO: 0,
      };
      for (const f of report.findings) {
        severityCounts[f.severity] = (severityCounts[f.severity] ?? 0) + 1;
      }

      const finalKpis: CrawlSessionKpis = {
        pagesDiscovered: Math.max(kpis.pagesDiscovered, 1),
        elementsInspected: report.coverage.discovered,
        actionsExecuted: report.coverage.tested,
        screenshotsCaptured: kpis.screenshotsCaptured,
        findingsCount: report.findings.length,
        severityCounts,
        networkRequests: report.diagnostics?.network?.length ?? 0,
        failedRequests: report.diagnostics?.network?.filter((n) => !n.ok).length ?? 0,
        consoleErrors: report.diagnostics?.console?.length ?? 0,
      };

      const finishedAt = new Date().toISOString();
      const wasCancelled = controller.signal.aborted;
      const finalState = wasCancelled ? "cancelled" : "completed";

      await this.updateSession(session.id, {
        state: finalState,
        finishedAt,
        durationMs: report.operational.durationMs,
        kpis: finalKpis,
        limitations: [...report.limitations, ...(enrichment?.status === "failed" ? [`Level 2 enrichment failed: ${enrichment.message}`] : []), ...(enrichment?.limitations ?? [])],
        ...(latestScreenshotId ? { latestScreenshotId } : {}),
        ...(lastSuccessfulStep ? { lastSuccessfulStep } : {}),
      });

      await this.updateProjectLastRun(project.id, finishedAt, finalState);

      await this.eventManager.publish({
        sessionId: session.id,
        type: wasCancelled ? "crawl.cancelled" : "crawl.completed",
        level: wasCancelled ? "warn" : "info",
        category: "lifecycle",
        message: wasCancelled
          ? `Crawl cancelled (${report.findings.length} findings captured)`
          : `Crawl completed (${report.findings.length} findings, ${report.coverage.tested} tested)`,
        payload: { state: finalState, findingsCount: report.findings.length },
      });

      await this.storage.addNotification({
        id: `notif_${randomUUID().slice(0, 10)}`,
        title: wasCancelled ? "Crawl cancelled" : "Crawl completed",
        message: `${project.name}: ${report.findings.length} findings across ${report.coverage.tested} actions.`,
        severity: report.findings.some((f) => f.severity === "CRITICAL") ? "warning" : "success",
        sessionId: session.id,
        createdAt: finishedAt,
        read: false,
      });
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const failureReason = err instanceof Error ? err.message : String(err);

      await this.updateSession(session.id, {
        state: "failed",
        finishedAt,
        durationMs: Math.max(0, Date.now() - Date.parse(startedAt)),
        failureReason,
        ...(lastSuccessfulStep ? { lastSuccessfulStep } : {}),
      });

      await this.updateProjectLastRun(project.id, finishedAt, "failed");

      await this.eventManager.publish({
        sessionId: session.id,
        type: "crawl.failed",
        level: "error",
        category: "lifecycle",
        message: `Crawl failed: ${failureReason}`,
        payload: { failureReason, lastSuccessfulStep },
      });

      await this.storage.addNotification({
        id: `notif_${randomUUID().slice(0, 10)}`,
        title: "Crawl failed",
        message: `${project.name}: ${failureReason}`,
        severity: "error",
        sessionId: session.id,
        createdAt: finishedAt,
        read: false,
      });
    } finally {
      this.activeControllers.delete(session.id);
      // Clean up any pending input requests
      await this.inputRequestManager.cleanupSession(session.id);
    }
  }

  private async updateProjectLastRun(
    projectId: string,
    lastRunAt: string,
    lastRunStatus: CrawlSessionRecord["state"]
  ): Promise<void> {
    const projects = await this.storage.listProjects();
    const idx = projects.findIndex((p) => p.id === projectId);
    if (idx < 0) return;
    projects[idx] = { ...projects[idx]!, lastRunAt, lastRunStatus };
    await this.storage.saveProjects(projects);
  }
}
