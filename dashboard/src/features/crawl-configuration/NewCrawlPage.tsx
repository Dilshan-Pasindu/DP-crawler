import { SafetyPolicyFields } from "./SafetyPolicyFields";
import { AuthenticationFields } from "./AuthenticationFields";
import { ExpectedOutcomeFields } from "./ExpectedOutcomeFields";
import { PageHeader } from "@/components/common/PageHeader";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { AlertTriangle, CheckCircle2, Download, GitBranch, Play, ShieldCheck, ShieldAlert, Upload, ChevronRight, Sparkles, Zap, Settings, Search, X, HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { CapabilityBadge } from "@/components/common/Badges";
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog";
import { MetricTile } from "@/components/common/States";
import { dashboardApi } from "@/services/api/client";
import { CrawlPresetInputSchema } from "@shared/schemas";
import type { AdapterKind, CrawlPresetConfig, GitImpactAnalysisResult, PlatformKind } from "@shared/types";

type WizardForm = Omit<CrawlPresetConfig, "id" | "updatedAt"> & { id?: string };

const STEPS = [
  { id: 0, title: "Target", desc: "Project, platform & entry point" },
  { id: 1, title: "Scope", desc: "Depth, limits & timeouts" },
  { id: 2, title: "Capture", desc: "Screenshots, network & analysis" },
  { id: 3, title: "Safety", desc: "Origins, policies & confirmation" },
  { id: 4, title: "Review & Launch", desc: "Pre-flight & confirmation" },
];

const PLATFORM_CARDS: Array<{ platform: PlatformKind; adapter: AdapterKind; label: string; desc: string }> = [
  { platform: "web", adapter: "cdp", label: "Web (Raw CDP)", desc: "Chromium / Chrome DevTools Protocol" },
  { platform: "electron", adapter: "electron-cdp", label: "Electron", desc: "External Electron CDP endpoint" },
  { platform: "tauri", adapter: "tauri-webview", label: "Tauri", desc: "WKWebView shell / WebView2" },
  { platform: "macos", adapter: "macos-ax", label: "macOS Native", desc: "AppKit AXUIElement" },
  { platform: "windows", adapter: "windows-uia", label: "Windows Native", desc: "UI Automation helper" },
  { platform: "java", adapter: "java-access-bridge", label: "Java Desktop", desc: "Swing / JavaFX" },
];

const DRAFT_KEY = "dp-crawler-new-crawl-draft";

function changedScreenFiles(files: GitImpactAnalysisResult["changedFiles"]): Array<{ name: string; path: string }> {
  return files.flatMap((file) => {
    const match = file.path.match(/(?:^|\/)screens\/(?:[^/]+\/)*([^/]+)Screen\.[tj]sx?$/);
    if (!match) return [];
    return [{
      name: match[1]!.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " "),
      path: file.path,
    }];
  });
}

export function NewCrawlPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialProjectId = searchParams.get("projectId") ?? "";

  const [step, setStep] = useState(0);
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [singlePageMode, setSinglePageMode] = useState(false);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [testUrl, setTestUrl] = useState("http://localhost:5173/checkout");
  const [testMethod, setTestMethod] = useState("GET");
  const [urlEvalResult, setUrlEvalResult] = useState<{ allowed: boolean; reason: string } | null>(null);
  const [gitRepoPath, setGitRepoPath] = useState("");
  const [gitBaseRef, setGitBaseRef] = useState("");
  const [gitHeadRef, setGitHeadRef] = useState("");
  const [gitPullRequestNumber, setGitPullRequestNumber] = useState("");
  const [gitImpactResult, setGitImpactResult] = useState<GitImpactAnalysisResult | null>(null);
  const [gitImpactError, setGitImpactError] = useState<string | null>(null);
  const [preflightResult, setPreflightResult] = useState<{
    ok: boolean;
    checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail"; message: string }>;
  } | null>(null);

  const projectsQ = useQuery({ queryKey: ["projects"], queryFn: () => dashboardApi.listProjects() });
  const capsQ = useQuery({ queryKey: ["capabilities"], queryFn: dashboardApi.getCapabilities });

  const gitImpactMutation = useMutation({
    mutationFn: () =>
      dashboardApi.analyzeGitImpact({
        repoPath: gitRepoPath.trim() || undefined,
        baseRef: gitBaseRef.trim() || undefined,
        headRef: gitHeadRef.trim() || undefined,
        pullRequestNumber: gitPullRequestNumber.trim() ? Number(gitPullRequestNumber) : undefined,
      }),
    onSuccess: (res) => {
      setGitImpactResult(res);
      setGitImpactError(null);
      if (res.changedFiles.length === 0) {
        toast.info("No Git changes found for the selected scope.");
      } else if (res.suggestedFeatureScope.includePaths.length === 0) {
        toast.info(changedScreenFiles(res.changedFiles).length > 0
          ? "Changed screens found, but no browser paths were inferred. Review the screen files."
          : "Changed code found, but no browser paths were inferred. Review the affected code areas.");
      } else {
        toast.success(`Analyzed ${res.changedFiles.length} changed file(s) from ${res.pullRequestNumber ? `PR #${res.pullRequestNumber}` : res.headRef ?? res.branch}`);
      }
    },
    onError: (err: any) => {
      const message = err?.message ?? "Failed to analyze Git impact";
      setGitImpactResult(null);
      setGitImpactError(message);
      toast.error(message);
    },
  });

  const form = useForm<WizardForm>({
    resolver: async (data) => {
      const res = CrawlPresetInputSchema.safeParse(data);
      if (res.success) {
        return { values: res.data as WizardForm, errors: {} };
      }
      const errors: Record<string, { type: string; message: string }> = {};
      for (const issue of res.error.issues) {
        const key = issue.path.join(".");
        if (key) errors[key] = { type: "validation", message: issue.message };
      }
      return { values: {}, errors: errors as any };
    },
    defaultValues: {
      name: "Safe Smoke Inspection",
      description: "Conservative read-only crawl with screenshots and Level 1 diagnostics",
      successCriteria: [],
      target: {
        platform: "web",
        adapter: "cdp",
        entryPoint: "http://localhost:5173",
      },
      scope: {
        maxDepth: 2,
        maxPages: 25,
        maxInteractions: 40,
        navigationTimeoutMs: 15000,
        actionTimeoutMs: 10000,
        maxRunMinutes: 5,
        maxElementRetries: 1,
        maxRediscoveryPerState: 3,
      },
      capture: {
        screenshots: true,
        screenshotQuality: 85,
        screenshotFormat: "png",
        fullPageScreenshots: false,
        domInspection: true,
        accessibilityInspection: true,
        networkMonitoring: true,
        consoleMonitoring: true,
        runtimeDiagnostics: true,
        websocketMonitoring: true,
        level1Analysis: true,
        level2Analysis: false,
        level2Provider: "openai-compatible",
        level2Model: "gpt-4o-mini",
        level2MaxEvidenceBytes: 200000,
        level2TimeoutSeconds: 60,
        enableInteractiveInput: true,
        showLiveBrowser: true,
      },
      safety: {
        allowedOrigins: ["http://localhost:5173"],
        blockedUrlPatterns: [],
        allowDestructive: false,
        allowFormSubmission: false,
        allowExternalNavigation: false,
        httpMutationPolicy: "block",
        websocketPolicy: "block-unapproved",
        confirmRemote: false,
        testEnvironmentConfirmed: false,
      },
    },
  });

  const values = form.watch();
  const currentValidation = validationAttempted ? CrawlPresetInputSchema.safeParse(values) : null;
  const validationIssues = currentValidation && !currentValidation.success
    ? currentValidation.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    : [];
  const safetyConfirmationIssue = validationIssues.find((issue) => issue.startsWith("safety.testEnvironmentConfirmed:"));
  const projects = projectsQ.data?.items ?? [];
  const adapters = capsQ.data?.adapters ?? [];
  const selectedAdapterCaps = adapters.find((a) => a.adapter === values.target.adapter);

  // Sync project selection when projectId changes
  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0]!.id);
    }
  }, [projectId, projects]);

  useEffect(() => {
    const p = projects.find((item) => item.id === projectId);
    if (p) {
      form.setValue("target.platform", p.platform);
      form.setValue("target.adapter", p.adapter);
      form.setValue("target.entryPoint", p.entryPoint);
      if (p.platform === "web") {
        try {
          form.setValue("safety.allowedOrigins", [new URL(p.entryPoint).origin]);
        } catch { }
      }
    }
  }, [projectId, projects, form]);

  // Draft autosave (no secrets stored)
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ projectId, values }));
    } catch { }
  }, [projectId, values]);

  const safety = values.safety;
  const safetyPosture = safety.allowDestructive && (safety.allowExternalNavigation || safety.httpMutationPolicy === "allow")
    ? "unrestricted"
    : safety.allowDestructive || safety.allowFormSubmission || safety.allowExternalNavigation ||
      safety.httpMutationPolicy !== "block" || safety.websocketPolicy === "allow"
      ? "elevated"
      : "safe";

  const launchMut = useMutation({
    mutationFn: () =>
      dashboardApi.launchCrawl({
        projectId,
        config: values,
        confirmedElevated: safetyPosture !== "safe" ? true : undefined,
      }),
    onSuccess: (session) => {
      toast.success(`Crawl launched (${session.id})`);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch { }
      navigate(`/crawls/${session.id}`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to launch crawl"),
  });

  const runPreflight = async () => {
    setValidationAttempted(true);
    try {
      const res = await dashboardApi.preflightCrawl(values as unknown as Record<string, unknown>);
      setPreflightResult(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Pre-flight failed");
    }
  };

  const runUrlEval = async () => {
    try {
      const res = await dashboardApi.evaluateUrlSafety({
        url: testUrl,
        entryPoint: values.target.entryPoint,
        verificationLevel: values.safety.verificationLevel ?? "NONE",
        allowHttpMutations: [...(values.safety.allowHttpMutations ?? [])],
        allowedOrigins: [...values.safety.allowedOrigins],
        blockedUrlPatterns: [...values.safety.blockedUrlPatterns],
        allowExternalNavigation: values.safety.allowExternalNavigation,
        httpMutationPolicy: values.safety.httpMutationPolicy,
        method: testMethod,
      });
      setUrlEvalResult(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "URL check failed");
    }
  };

  const applyPreset = (kind: "smoke" | "deep") => {
    if (kind === "smoke") {
      form.setValue("name", "Safe Smoke Inspection");
      form.setValue("scope.maxDepth", 2);
      form.setValue("scope.maxInteractions", 30);
      form.setValue("capture.screenshots", true);
    } else {
      form.setValue("name", "Deep Read-Only Inspection");
      form.setValue("scope.maxDepth", 5);
      form.setValue("scope.maxInteractions", 150);
      form.setValue("capture.fullPageScreenshots", true);
    }
    toast.info(`Applied "${kind === "smoke" ? "Safe Smoke" : "Deep Read-Only"}" template`);
  };

  const exportConfig = () => {
    const blob = new Blob([JSON.stringify(values, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dpcrawl-wizard-config.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const importConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const validated = CrawlPresetInputSchema.parse(parsed);
      form.reset(validated);
      setValidationAttempted(false);
      toast.success("Configuration imported");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid configuration JSON");
    }
  };

  const showSection = (idx: number) => singlePageMode || step === idx;
  const detectedScreens = gitImpactResult ? changedScreenFiles(gitImpactResult.changedFiles) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> New Crawl </>} description={<> Configure target, scope, inspection capabilities, and safety gates before launch. </>} />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => applyPreset("smoke")}
            className="rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface"
          >
            Preset: Safe Smoke
          </button>
          <button
            type="button"
            onClick={() => applyPreset("deep")}
            className="rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface"
          >
            Preset: Deep Read-Only
          </button>
          <button
            type="button"
            onClick={exportConfig}
            className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface">
            <Upload className="h-3.5 w-3.5" />
            Import
            <input type="file" accept=".json" className="hidden" onChange={importConfig} />
          </label>
          <button
            type="button"
            onClick={() => setSinglePageMode((v) => !v)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-secondary hover:text-text-primary"
          >
            {singlePageMode ? "Wizard View" : "Single Page"}
          </button>
        </div>
      </div>

      {/* Persistent Safety Posture Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-card border px-4 py-2.5 text-xs ${safetyPosture === "safe"
            ? "border-status-success-border bg-status-success-bg text-status-success-fg"
            : safetyPosture === "elevated"
              ? "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
              : "border-status-danger-border bg-status-danger-bg text-status-danger-fg"
          }`}
      >
        <div className="flex items-center gap-2 font-semibold">
          {safetyPosture === "safe" ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
          <span>
            Safety Posture:{" "}
            {safetyPosture === "safe"
              ? "Safe (Read-Only)"
              : safetyPosture === "elevated"
                ? "Elevated (Loosened Restrictions)"
                : "Unrestricted"}
          </span>
        </div>
        <span className="text-[11px] opacity-90">
          {values.safety.allowDestructive ? "Destructive clicks allowed" : "Destructive clicks blocked"} ·{" "}
          {values.safety.httpMutationPolicy === "block" ? "HTTP mutations blocked" : `HTTP: ${values.safety.httpMutationPolicy}`}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[180px_minmax(0,1fr)_240px]">
        {/* Left Stepper */}
        {!singlePageMode ? (
          <nav aria-label="Wizard steps" className="flex flex-wrap gap-2 xl:block xl:space-y-2">
            {STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`flex-1 min-w-28 xl:w-full rounded-control border px-3 py-2.5 text-left text-xs transition-colors ${step === s.id
                    ? "border-accent bg-surface-raised text-text-primary"
                    : "border-border-subtle bg-surface text-text-secondary hover:bg-surface-raised/60"
                  }`}
              >
                <div className="font-semibold">
                  {s.id + 1}. {s.title}
                </div>
                <div className="mt-0.5 text-[11px] text-text-muted">{s.desc}</div>
              </button>
            ))}
          </nav>
        ) : (
          <div className="hidden lg:block text-xs text-text-muted">Single-page expert mode active.</div>
        )}

        {/* Center Form */}
        <form
          className="space-y-6 rounded-card border border-border-subtle bg-surface p-5 text-xs"
          onSubmit={(e) => e.preventDefault()}
        >
          {showSection(0) ? (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-text-primary">1. Target Selection</h2>
              <div>
                <label className="block font-medium text-text-secondary">Project</label>
                {projects.length === 0 ? (
                  <p className="mt-1 text-status-warning-fg">
                    No projects found. Create one on the Projects page first.
                  </p>
                ) : (
                  <select aria-label="Project"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.platform} — {p.entryPoint})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {PLATFORM_CARDS.map((card) => {
                  const adapterInfo = adapters.find((a) => a.adapter === card.adapter);
                  const selected = values.target.platform === card.platform;
                  return (
                    <button
                      key={card.platform}
                      type="button"
                      onClick={() => {
                        form.setValue("target.platform", card.platform);
                        form.setValue("target.adapter", card.adapter);
                        if (card.platform !== "web") form.setValue("auth", { mode: "none" });
                      }}
                      className={`rounded-control border p-3 text-left ${selected
                          ? "border-accent bg-surface-raised"
                          : "border-border-subtle bg-sunken hover:border-border"
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-text-primary">{card.label}</span>
                        <CapabilityBadge
                          state={adapterInfo?.availableOnHost ? "supported" : "not_verified"}
                          reason={adapterInfo?.availabilityDetails.join(" ") ?? "Checking host availability"}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-text-muted">{card.desc}</p>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block font-medium text-text-secondary">Entry Point (URL, path, or ID)</label>
                <input
                  aria-label="Entry point" {...form.register("target.entryPoint")}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary"
                />
                {form.formState.errors.target?.entryPoint ? (
                  <p className="mt-1 text-status-danger-fg">{form.formState.errors.target.entryPoint.message}</p>
                ) : null}
              </div>
              {values.target.platform === "electron" || values.target.platform === "tauri" ? (
                <div className="space-y-3">
                  <label className="block space-y-1 font-medium text-text-secondary">CDP endpoint (optional)
                    <input aria-label="CDP endpoint" {...form.register("target.cdpEndpoint")}
                      placeholder="http://127.0.0.1:9222"
                      className="w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary" />
                    <span className="block text-xs font-normal text-text-muted">With an endpoint, the crawler inspects the renderer through CDP.</span>
                  </label>
                  <label className="block space-y-1 font-medium text-text-secondary">Native fallback process identity (optional)
                    <input aria-label="Native fallback process identity" {...form.register("target.processIdentity")}
                      placeholder="App bundle ID on macOS, executable name on Windows"
                      className="w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary" />
                    <span className="block text-xs font-normal text-text-muted">With no CDP endpoint, Electron and Windows Tauri require a matching local app and process identity. Native inspection cannot see renderer DOM or intercept network or IPC. macOS Tauri can use its verified app bundle identity.</span>
                  </label>
                </div>
              ) : null}
            </section>
          ) : null}

          {showSection(0) && values.target.platform === "web" ? (
            <AuthenticationFields value={values.auth} onChange={auth => form.setValue("auth", auth)} />
          ) : null}

          {showSection(1) ? (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-text-primary">2. Crawl Scope & Limits</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ["scope.maxDepth", "Max Depth"],
                  ["scope.maxPages", "Max Pages"],
                  ["scope.maxInteractions", "Max Interactions"],
                  ["scope.maxRunMinutes", "Max Run Minutes"],
                  ["scope.navigationTimeoutMs", "Navigation Timeout (ms)"],
                  ["scope.actionTimeoutMs", "Action Timeout (ms)"],
                ].map(([field, label]) => (
                  <div key={field}>
                    <label className="block font-medium text-text-secondary">{label}</label>
                    <input
                      type="number"
                      {...form.register(field as any, { valueAsNumber: true })}
                      className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 tabular-nums text-text-primary"
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-3 rounded-control border border-border-subtle bg-sunken p-3">
                <div>
                  <div className="font-semibold text-text-primary">Feature Scope (Functionwise Testing)</div>
                  <p className="mt-0.5 text-[11px] text-text-muted">
                    Restrict the crawl to specific routes or exclude unrelated sections instead of testing the entire app.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block font-medium text-text-secondary">Feature Label</label>
                    <input
                      placeholder="e.g. Checkout Flow"
                      {...form.register("scope.featureScope.featureLabel")}
                      className="mt-1 w-full rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-text-secondary">Include Paths (comma-separated)</label>
                    <input
                      placeholder="/cart, /checkout"
                      value={(values.scope.featureScope?.includePaths ?? []).join(", ")}
                      onChange={(e) =>
                        form.setValue(
                          "scope.featureScope.includePaths",
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      className="mt-1 w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-text-primary"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-text-secondary">Exclude Paths (comma-separated)</label>
                    <input
                      placeholder="/admin, /settings"
                      value={(values.scope.featureScope?.excludePaths ?? []).join(", ")}
                      onChange={(e) =>
                        form.setValue(
                          "scope.featureScope.excludePaths",
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      className="mt-1 w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-text-primary"
                    />
                  </div>
                </div>

                <div className="border-t border-border-subtle pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-medium text-text-secondary">
                      <GitBranch className="h-3.5 w-3.5 text-brand" />
                      <span>Suggest from Git Changes</span>
                    </div>
                    <button
                      type="button"
                      disabled={gitImpactMutation.isPending}
                      onClick={() => gitImpactMutation.mutate()}
                      className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-hover disabled:opacity-50"
                    >
                      <GitBranch className="h-3 w-3" />
                      {gitImpactMutation.isPending ? "Analyzing..." : "Analyze Git Impact"}
                    </button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input
                      aria-label="Local repository path or public GitHub URL"
                      placeholder="Local path or https://github.com/owner/repo"
                      value={gitRepoPath}
                      onChange={(e) => { setGitRepoPath(e.target.value); setGitImpactResult(null); setGitImpactError(null); }}
                      className="w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-text-primary"
                    />
                    <input
                      aria-label="Git comparison base ref"
                      placeholder="Base ref (optional; branch, tag, or SHA)"
                      disabled={Boolean(gitPullRequestNumber)}
                      value={gitBaseRef}
                      onChange={(e) => { setGitBaseRef(e.target.value); setGitImpactResult(null); setGitImpactError(null); }}
                      className="w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-text-primary"
                    />
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input
                      aria-label="Git comparison head ref or commit SHA"
                      placeholder="Head ref or commit SHA (optional)"
                      disabled={Boolean(gitPullRequestNumber)}
                      value={gitHeadRef}
                      onChange={(e) => { setGitHeadRef(e.target.value); setGitImpactResult(null); setGitImpactError(null); }}
                      className="w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-text-primary disabled:opacity-50"
                    />
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label="GitHub pull request number"
                      placeholder="PR number (optional)"
                      disabled={Boolean(gitBaseRef || gitHeadRef)}
                      value={gitPullRequestNumber}
                      onChange={(e) => { setGitPullRequestNumber(e.target.value); setGitImpactResult(null); setGitImpactError(null); }}
                      className="w-full rounded-control border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-text-primary disabled:opacity-50"
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-text-muted">
                    Enter a commit SHA in Head to inspect that commit, or a PR number to inspect the whole pull request. PR numbers require a public GitHub URL. With neither selected, GitHub uses its latest commit and a local path uses working-tree changes on the API machine. Check suggested routes against a separately running crawl target.
                  </p>
                  {gitImpactError ? <p role="alert" className="mt-2 text-[11px] text-status-danger-fg">{gitImpactError}</p> : null}
                  {gitImpactResult ? (
                    <div className="mt-2 space-y-2 rounded-control border border-border bg-surface p-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-text-secondary">
                          Branch <span className="font-mono font-semibold text-text-primary">{gitImpactResult.branch}</span>{" "}
                          · <span className="font-semibold text-text-primary">{gitImpactResult.changedFiles.length}</span> changed file(s)
                        </div>
                        <button
                          type="button"
                          disabled={gitImpactResult.suggestedFeatureScope.includePaths.length === 0}
                          onClick={() => {
                            form.setValue("scope.featureScope.featureLabel", gitImpactResult.suggestedFeatureScope.featureLabel);
                            form.setValue("scope.featureScope.includePaths", [...gitImpactResult.suggestedFeatureScope.includePaths]);
                            toast.success("Applied suggested feature scope");
                          }}
                          className="rounded-control bg-accent px-2.5 py-1 font-medium text-[var(--on-accent)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Apply Suggested Scope
                        </button>
                      </div>
                      <p className="break-all font-mono text-[10px] text-text-muted">
                        Source: {gitImpactResult.repoRoot}
                        {gitImpactResult.pullRequestNumber ? ` · PR #${gitImpactResult.pullRequestNumber}` : ""}
                        {gitImpactResult.baseRef ? ` · Base: ${gitImpactResult.baseRef}` : ""}
                        {gitImpactResult.headRef ? ` · Head: ${gitImpactResult.headRef}` : ""}
                      </p>
                      {gitImpactResult.impactedAreas.length > 0 ? (
                        <div>
                          <p className="mb-1 text-text-secondary">Affected code areas</p>
                          <div className="flex flex-wrap gap-1.5">
                            {gitImpactResult.impactedAreas.map((area) => (
                              <span
                                key={area.area}
                                className="rounded bg-sunken px-2 py-0.5 font-mono text-[10px] text-text-secondary"
                              >
                                {area.area} ({area.files.length})
                                {area.suggestedPaths.length > 0 ? ` → ${area.suggestedPaths.join(", ")}` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {detectedScreens.length > 0 ? (
                        <div>
                          <p className="mb-1 text-text-secondary">Changed screen files (not verified URL routes)</p>
                          <div className="flex flex-wrap gap-1.5">
                            {detectedScreens.map((screen) => (
                              <span key={screen.path} title={screen.path} className="rounded bg-sunken px-2 py-0.5 text-[10px] text-text-secondary">
                                {screen.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {gitImpactResult.notes.map((note, idx) => (
                        <p key={idx} className="text-[10px] text-text-muted">
                          {note}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          {showSection(2) ? (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-text-primary">3. Capture & Inspection</h2>
              <div className="space-y-2">
                {(
                  [
                    ["capture.screenshots", "Capture Screenshots", "screenshots"],
                    ["capture.domInspection", "DOM Inspection", "domInspection"],
                    ["capture.accessibilityInspection", "Accessibility Inspection", "accessibility"],
                    ["capture.networkMonitoring", "Network Monitoring", "networkMonitoring"],
                    ["capture.consoleMonitoring", "Console Monitoring", "consoleDiagnostics"],
                    ["capture.runtimeDiagnostics", "Runtime Exception Diagnostics", "runtimeExceptions"],
                    ["capture.websocketMonitoring", "WebSocket Monitoring", "websocketInspection"],
                    ["capture.level1Analysis", "Level 1 Deterministic Analysis", "level1Analysis"],
                    ["capture.level2Analysis", "Level 2 AI / Cluster Enrichment", "level2Analysis"],
                    ["capture.enableInteractiveInput", "Enable Interactive Input (Human-in-the-loop Popups)", "interactiveInput"],
                    ["capture.showLiveBrowser", "Show Live Browser Window (Visible GUI)", "screenshots"],
                  ] as const
                ).map(([field, label, capKey]) => {
                  const cap = selectedAdapterCaps?.capabilities[capKey];
                  const unsupported = cap?.state === "unsupported";
                  return (
                    <label
                      key={field}
                      title={cap?.reason ?? undefined}
                      className={`flex items-center justify-between rounded-control border border-border-subtle bg-sunken px-3 py-2 ${unsupported ? "opacity-50" : ""
                        }`}
                    >
                      <div className="flex items-center gap-2">
                        <input type="checkbox" disabled={unsupported} {...form.register(field as any)} />
                        <span className="text-text-primary">{label}</span>
                      </div>
                      {cap ? <CapabilityBadge state={cap.state} reason={cap.reason} /> : null}
                    </label>
                  );
                })}
              </div>
              {values.capture.level2Analysis ? (
                <div className="space-y-3 rounded-control border border-border-subtle bg-sunken p-3">
                  <p className="text-xs text-text-secondary">Supported means Level 2 can run. Provider access and the API key are checked on the machine running the crawl; check the run status for the result.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="level2-provider" className="block text-xs font-medium text-text-secondary">Level 2 provider</label>
                    <select id="level2-provider" {...form.register("capture.level2Provider", {
                      onChange: (event) => {
                        if (event.target.value === "openrouter-free") {
                          form.setValue("capture.level2Model", "openrouter/free", { shouldValidate: true });
                          form.setValue("capture.level2ApiKeyEnvVar", "OPENROUTER_API_KEY", { shouldValidate: true });
                          form.setValue("capture.level2Endpoint", undefined, { shouldValidate: true });
                        } else if (event.target.value === "openai-compatible") {
                          form.setValue("capture.level2Model", "gpt-4o-mini", { shouldValidate: true });
                          form.setValue("capture.level2ApiKeyEnvVar", undefined, { shouldValidate: true });
                        }
                      }
                    })}
                      className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 text-text-primary">
                      <option value="openai-compatible">OpenAI compatible</option>
                      <option value="openrouter-free">OpenRouter free</option>
                      <option value="deterministic">Deterministic advisory</option>
                    </select>
                  </div>
                  {values.capture.level2Provider !== "deterministic" ? (
                    <>
                      <div>
                        <label htmlFor="level2-model" className="block text-xs font-medium text-text-secondary">Model</label>
                        <input id="level2-model" {...form.register("capture.level2Model")}
                          className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 text-text-primary" />
                        {values.capture.level2Provider === "openrouter-free" && <p className="mt-1 text-xs text-text-muted">Use openrouter/free or a model ID ending in :free. Free access is rate limited.</p>}
                      </div>
                      {values.capture.level2Provider === "openrouter-free" ? (
                        <p className="sm:col-span-2 text-xs text-text-secondary">Set <code>OPENROUTER_API_KEY</code> on the machine running the crawl. The key stays out of this form and saved presets.</p>
                      ) : <div className="sm:col-span-2">
                        <label htmlFor="level2-key-env" className="block text-xs font-medium text-text-secondary">API key environment variable (optional)</label>
                        <input id="level2-key-env" {...form.register("capture.level2ApiKeyEnvVar", {
                          setValueAs: (value: string) => value.trim() || undefined,
                        })} placeholder="OPENAI_API_KEY"
                          className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 font-mono text-text-primary" />
                        <p className="mt-1 text-xs text-text-muted">Set the variable on the machine running the crawl. Keys are never entered into this form.</p>
                      </div>}
                      {values.capture.level2Provider === "openai-compatible" && <div className="sm:col-span-2">
                        <label htmlFor="level2-endpoint" className="block text-xs font-medium text-text-secondary">Provider endpoint (optional)</label>
                        <input id="level2-endpoint" type="url" {...form.register("capture.level2Endpoint", {
                          setValueAs: (value: string) => value.trim() || undefined,
                        })} placeholder="https://api.openai.com/v1/chat/completions"
                          className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 font-mono text-text-primary" />
                        <p className="mt-1 text-xs text-text-muted">HTTPS is required for remote endpoints. Local loopback HTTP is supported for testing.</p>
                      </div>}
                      <div>
                        <label htmlFor="level2-budget" className="block text-xs font-medium text-text-secondary">Evidence package limit (bytes)</label>
                        <input id="level2-budget" type="number" min={512} max={1000000}
                          {...form.register("capture.level2MaxEvidenceBytes", { valueAsNumber: true })}
                          className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 text-text-primary" />
                      </div>
                      <div>
                        <label htmlFor="level2-timeout" className="block text-xs font-medium text-text-secondary">Provider timeout (seconds)</label>
                        <input id="level2-timeout" type="number" min={1} max={120}
                          {...form.register("capture.level2TimeoutSeconds", { valueAsNumber: true })}
                          className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-1.5 text-text-primary" />
                      </div>
                    </>
                  ) : null}
                  </div>
                </div>
              ) : null}
              <div>
                <label htmlFor="visual-baseline" className="block font-medium text-text-secondary">Initial page visual baseline (optional PNG path)</label>
                <input id="visual-baseline" type="text" {...form.register("capture.visualBaselinePath", {
                  setValueAs: (value: string) => value.trim() || undefined,
                })} placeholder="/path/on/crawler-host/baseline.png"
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary" />
                <p className="mt-1 text-xs text-text-muted">Use a screenshot of the same initial page and viewport. The file must exist on the machine running the crawl.</p>
              </div>
            </section>
          ) : null}

          {showSection(3) ? (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-text-primary">4. Safety Boundaries</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-text-secondary">Allowed Origins (comma-separated)</label>
                  <input
                    aria-label="Allowed origins" value={values.safety.allowedOrigins.join(", ")}
                    onChange={(e) =>
                      form.setValue(
                        "safety.allowedOrigins",
                        e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean)
                      )
                    }
                    className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-secondary">Blocked URL Patterns (comma-separated)</label>
                  <input
                    aria-label="Blocked URL patterns" value={values.safety.blockedUrlPatterns.join(", ")}
                    onChange={(e) =>
                      form.setValue(
                        "safety.blockedUrlPatterns",
                        e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean)
                      )
                    }
                    className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary"
                  />
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-control border border-border-subtle bg-sunken p-2.5">
                  <input type="checkbox" {...form.register("safety.allowDestructive")} />
                  <span>Allow destructive actions (not recommended)</span>
                </label>
                <label className="flex items-center gap-2 rounded-control border border-border-subtle bg-sunken p-2.5">
                  <input type="checkbox" {...form.register("safety.allowFormSubmission")} />
                  <span>Allow form submissions</span>
                </label>
                <label className="flex items-center gap-2 rounded-control border border-border-subtle bg-sunken p-2.5">
                  <input type="checkbox" {...form.register("safety.allowExternalNavigation")} />
                  <span>Allow external navigation</span>
                </label>
                <label className="flex items-center gap-2 rounded-control border border-border-subtle bg-sunken p-2.5">
                  <input type="checkbox" {...form.register("safety.confirmRemote")} />
                  <span>Confirm remote non-localhost target</span>
                </label>
              </div>

              <SafetyPolicyFields value={values.safety} onChange={safety => form.setValue("safety", safety)} />

              {/* Test a URL against real backend safety engine */}
              <div className="rounded-control border border-border bg-sunken p-3">
                <div className="font-semibold text-text-primary">Test a URL against these rules</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <select
                    aria-label="Test request method" value={testMethod}
                    onChange={(e) => setTestMethod(e.target.value)}
                    className="rounded-control border border-border bg-surface px-2 py-1 font-mono"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                  <input
                    aria-label="Test request URL" value={testUrl}
                    onChange={(e) => setTestUrl(e.target.value)}
                    className="flex-1 rounded-control border border-border bg-surface px-2.5 py-1 font-mono text-text-primary"
                  />
                  <button
                    type="button"
                    onClick={runUrlEval}
                    className="rounded-control border border-border bg-surface-raised px-3 py-1 font-medium text-text-primary hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    Evaluate
                  </button>
                </div>
                {urlEvalResult ? (
                  <p className={`mt-2 ${urlEvalResult.allowed ? "text-status-success-fg" : "text-status-danger-fg"}`}>
                    {urlEvalResult.allowed ? "ALLOWED" : "BLOCKED"}: {urlEvalResult.reason}
                  </p>
                ) : null}
              </div>

              <label className="flex items-start gap-2 rounded-control border border-accent/40 bg-surface-raised p-3">
                <input type="checkbox" {...form.register("safety.testEnvironmentConfirmed")} className="mt-0.5" />
                <span>
                  I confirm this target is a safe local/staging/test environment and authorized for automated inspection.
                </span>
              </label>
              {safetyConfirmationIssue ? (
                <p className="text-status-danger-fg">{safetyConfirmationIssue}</p>
              ) : null}
            </section>
          ) : null}

          {showSection(4) ? (
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-text-primary">5. Review & Pre-flight Launch</h2>
              <ExpectedOutcomeFields
                value={values.successCriteria}
                onChange={(criteria) => form.setValue("successCriteria", [...criteria], { shouldValidate: true })}
              />
              {validationIssues.length > 0 ? <div role="alert" className="rounded-control border border-status-danger-border bg-status-danger-bg p-3 text-xs text-status-danger-fg">
                <p className="font-semibold">Resolve these configuration errors before launch:</p>
                <ul className="mt-1 list-inside list-disc">{validationIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
              </div> : null}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={runPreflight}
                  className="rounded-control border border-border bg-surface-raised px-3 py-1.5 font-medium text-text-primary hover:bg-surface"
                >
                  Run Pre-flight Checks
                </button>
                <button
                  type="button"
                  disabled={!projectId || launchMut.isPending}
                  onClick={async () => {
                    setValidationAttempted(true);
                    const valid = await form.trigger();
                    if (!valid) {
                      toast.error("Fix validation errors before launching (check Safety confirmation).");
                      return;
                    }
                    setConfirmOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-control bg-accent px-4 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  Launch Crawl
                </button>
              </div>

              {preflightResult ? (
                <div className="space-y-1.5 rounded-control border border-border bg-sunken p-3">
                  {preflightResult.checks.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2">
                      <span className="font-medium text-text-primary">{c.label}</span>
                      <span
                        className={
                          c.status === "pass"
                            ? "text-status-success-fg"
                            : c.status === "warn"
                              ? "text-status-warning-fg"
                              : "text-status-danger-fg"
                        }
                      >
                        {c.status.toUpperCase()} — {c.message}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {!singlePageMode ? (
            <div className="flex justify-between border-t border-border-subtle pt-4">
              <button
                type="button"
                disabled={step === 0}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="rounded-control border border-border px-3 py-1.5 text-text-secondary disabled:opacity-40"
              >
                Previous
              </button>
              {step < 4 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(4, s + 1))}
                  className="rounded-control bg-surface-raised px-3 py-1.5 font-medium text-text-primary hover:bg-accent hover:text-[var(--on-accent)]"
                >
                  Next Step
                </button>
              ) : null}
            </div>
          ) : null}
        </form>

        {/* Right Summary Panel */}
        <aside className="space-y-3 rounded-card border border-border-subtle bg-surface p-4 text-xs h-fit">
          <h3 className="font-semibold text-text-primary">Configuration Summary</h3>
          <dl className="space-y-2">
            <div>
              <dt className="text-text-muted">Platform / Adapter</dt>
              <dd className="font-mono text-text-primary">
                {values.target.platform} ({values.target.adapter})
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Entry Point</dt>
              <dd className="break-all font-mono text-text-primary">{values.target.entryPoint}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Limits</dt>
              <dd className="tabular-nums text-text-secondary">
                Depth {values.scope.maxDepth} · {values.scope.maxInteractions} interactions · {values.scope.maxRunMinutes}m
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Safety Confirmation</dt>
              <dd className="flex items-center gap-1">
                {values.safety.testEnvironmentConfirmed ? (
                  <span className="inline-flex items-center gap-1 text-status-success-fg">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Confirmed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-status-warning-fg">
                    <AlertTriangle className="h-3.5 w-3.5" /> Required in Step 4
                  </span>
                )}
              </dd>
            </div>
          </dl>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Crawl Launch"
        description={`Launch ${values.target.platform} crawl against ${values.target.entryPoint} with posture "${safetyPosture}" (max ${values.scope.maxInteractions} interactions)?`}
        confirmLabel="Start Crawl"
        destructive={safetyPosture !== "safe"}
        requiredTypedText={safetyPosture !== "safe" ? "LAUNCH" : undefined}
        loading={launchMut.isPending}
        onConfirm={async () => {
          await launchMut.mutateAsync();
        }}
      />
    </div>
  );
}
