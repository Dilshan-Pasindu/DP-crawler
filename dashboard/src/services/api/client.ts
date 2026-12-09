import type {
  AdapterCapabilityMatrixEntry,
  ApiResponse,
  BaselineRecord,
  BehaviorGraphData,
  ComparisonRecord,
  CrawlPresetConfig,
  CrawlSessionRecord,
  DashboardEventEnvelope,
  DashboardFindingRecord,
  EvidenceItemMetadata,
  FindingTriageStatus,
  GitImpactAnalysisResult,
  InputRequest,
  NetworkRequestRecord,
  NotificationRecord,
  ProjectRecord,
  ReportRecord,
  WorkerJobRecord,
  WorkerRecord,
} from "@shared/types";

export class ApiClientError extends Error {
  readonly code: string;
  readonly correlationId: string;
  readonly status: number;

  constructor(message: string, code: string, correlationId: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.correlationId = correlationId;
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const defaultHeaders: Record<string, string> =
    init?.body !== undefined ? { "Content-Type": "application/json" } : {};
  const res = await fetch(url, {
    ...init,
    headers: {
      ...defaultHeaders,
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  if (!text) {
    throw new ApiClientError(
      `Backend API is unreachable (HTTP ${res.status}). Start it with: npm run api:dev`,
      "BACKEND_UNREACHABLE",
      "client",
      res.status
    );
  }
  let body: ApiResponse<T>;
  try {
    body = JSON.parse(text) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(
      `Invalid response from backend (HTTP ${res.status}). Ensure npm run api:dev is running.`,
      "INVALID_RESPONSE",
      "client",
      res.status
    );
  }
  if (!res.ok || !body.success) {
    const err = body.success
      ? { code: "HTTP_ERROR", message: `HTTP ${res.status}`, correlationId: "unknown" }
      : body.error;
    throw new ApiClientError(err.message, err.code, err.correlationId, res.status);
  }
  return body.data;
}

export const dashboardApi = {
  getHealth: () => requestJson<{ status: string; version: string; uptimeMs: number }>("/api/health"),
  getSystemStatus: () =>
    requestJson<{
      version: string;
      nodeVersion: string;
      platform: string;
      arch: string;
      uptimeMs: number;
      runningSessions: number;
      totalSessions: number;
      totalProjects: number;
    }>("/api/system/status"),
  getCapabilities: () => requestJson<{ adapters: AdapterCapabilityMatrixEntry[] }>("/api/capabilities"),

  listProjects: (params?: { q?: string; platform?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.platform) qs.set("platform", params.platform);
    return requestJson<{ items: ProjectRecord[]; total: number }>(`/api/projects?${qs.toString()}`);
  },
  getProject: (id: string) => requestJson<ProjectRecord>(`/api/projects/${encodeURIComponent(id)}`),
  createProject: (payload: {
    name: string;
    description?: string;
    platform: string;
    adapter: string;
    entryPoint: string;
    environment?: string;
  }) => requestJson<ProjectRecord>("/api/projects", { method: "POST", body: JSON.stringify(payload) }),
  updateProject: (id: string, payload: Record<string, unknown>) =>
    requestJson<ProjectRecord>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    requestJson<{ deleted: boolean; id: string }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listCrawls: (params?: { projectId?: string; state?: string }) => {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.state) qs.set("state", params.state);
    return requestJson<{ items: CrawlSessionRecord[]; total: number }>(`/api/crawls?${qs.toString()}`);
  },
  getCrawl: (id: string) => requestJson<CrawlSessionRecord>(`/api/crawls/${encodeURIComponent(id)}`),
  launchCrawl: (payload: { projectId: string; config: Omit<CrawlPresetConfig, "id" | "updatedAt"> & { id?: string }; confirmedElevated?: boolean }) =>
    requestJson<CrawlSessionRecord>("/api/crawls", { method: "POST", body: JSON.stringify(payload) }),
  cancelCrawl: (id: string) =>
    requestJson<CrawlSessionRecord>(`/api/crawls/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  getCrawlEvents: (id: string, since = 0) =>
    requestJson<{ events: DashboardEventEnvelope[] }>(`/api/crawls/${encodeURIComponent(id)}/events?since=${since}`),
  getCrawlGraph: (id: string) =>
    requestJson<BehaviorGraphData>(`/api/crawls/${encodeURIComponent(id)}/graph`),
  preflightCrawl: (config: Record<string, unknown>) =>
    requestJson<{ ok: boolean; checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail"; message: string }> }>(
      "/api/crawls/preflight",
      { method: "POST", body: JSON.stringify({ config }) }
    ),
  evaluateUrlSafety: (payload: {
    url: string;
    allowedOrigins: string[];
    blockedUrlPatterns: string[];
    allowExternalNavigation: boolean;
    httpMutationPolicy: "block" | "read-only-get" | "allow";
    method: string;
  }) =>
    requestJson<{ allowed: boolean; reason: string }>("/api/safety/evaluate-url", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listSessionEvidence: (sessionId: string, type?: string) => {
    const qs = type ? `?type=${encodeURIComponent(type)}` : "";
    return requestJson<{ items: EvidenceItemMetadata[]; total: number }>(
      `/api/crawls/${encodeURIComponent(sessionId)}/evidence${qs}`
    );
  },
  listFindings: (params?: { severity?: string; status?: string; projectId?: string; sessionId?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.severity) qs.set("severity", params.severity);
    if (params?.status) qs.set("status", params.status);
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.sessionId) qs.set("sessionId", params.sessionId);
    if (params?.q) qs.set("q", params.q);
    return requestJson<{ items: DashboardFindingRecord[]; total: number }>(`/api/findings?${qs.toString()}`);
  },
  patchFindingStatus: (id: string, triageStatus: FindingTriageStatus) =>
    requestJson<{ id: string; triageStatus: FindingTriageStatus }>(`/api/findings/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ triageStatus }),
    }),

  listSessionNetwork: (sessionId: string, failedOnly = false) =>
    requestJson<{ items: NetworkRequestRecord[]; total: number }>(
      `/api/crawls/${encodeURIComponent(sessionId)}/network?failedOnly=${failedOnly ? "true" : "false"}`
    ),

  listReports: () => requestJson<{ items: ReportRecord[]; total: number }>("/api/reports"),
  createReport: (payload: { sessionId: string; format: "html" | "json" | "markdown" | "pdf"; reportType: string; title?: string }) =>
    requestJson<ReportRecord>("/api/reports", { method: "POST", body: JSON.stringify(payload) }),

  listBaselines: () => requestJson<{ items: BaselineRecord[]; total: number }>("/api/baselines"),
  createBaseline: (payload: { projectId: string; sessionId: string; name: string; notes?: string }) =>
    requestJson<BaselineRecord>("/api/baselines", { method: "POST", body: JSON.stringify(payload) }),
  listComparisons: () => requestJson<{ items: ComparisonRecord[]; total: number }>("/api/comparisons"),
  createComparison: (payload: { baselineSessionId: string; currentSessionId: string }) =>
    requestJson<ComparisonRecord>("/api/comparisons", { method: "POST", body: JSON.stringify(payload) }),

  search: (q: string) =>
    requestJson<{
      projects: ProjectRecord[];
      crawls: CrawlSessionRecord[];
      findings: DashboardFindingRecord[];
      reports: ReportRecord[];
    }>(`/api/search?q=${encodeURIComponent(q)}`),

  listNotifications: () => requestJson<{ items: NotificationRecord[] }>("/api/notifications"),
  markNotificationRead: (id: string) =>
    requestJson<{ id: string; read: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
    }),

  listInputRequests: (sessionId: string) =>
    requestJson<{ items: InputRequest[]; total: number }>(`/api/crawls/${encodeURIComponent(sessionId)}/input-requests`),
  respondInputRequest: (sessionId: string, requestId: string, payload: { values: Record<string, string> }) =>
    requestJson<{ success: boolean }>(`/api/crawls/${encodeURIComponent(sessionId)}/input-requests/${encodeURIComponent(requestId)}/respond`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  skipInputRequest: (sessionId: string, requestId: string) =>
    requestJson<{ success: boolean }>(`/api/crawls/${encodeURIComponent(sessionId)}/input-requests/${encodeURIComponent(requestId)}/skip`, {
      method: "POST",
    }),

  listWorkers: () => requestJson<{ items: WorkerRecord[]; total: number }>("/api/workers"),
  revokeWorker: (id: string) =>
    requestJson<WorkerRecord>(`/api/workers/${encodeURIComponent(id)}/revoke`, { method: "POST" }),
  listWorkerJobs: () => requestJson<{ items: WorkerJobRecord[]; total: number }>("/api/worker-jobs"),
  enqueueWorkerJob: (payload: {
    projectId: string;
    requiredOs?: "darwin" | "win32" | "linux";
    requiredAdapter: string;
    requiredCapabilities?: string[];
  }) => requestJson<WorkerJobRecord>("/api/worker-jobs", { method: "POST", body: JSON.stringify(payload) }),

  analyzeGitImpact: (payload: {
    repoPath?: string;
    baseRef?: string;
    headRef?: string;
    includeUncommitted?: boolean;
  }) => requestJson<GitImpactAnalysisResult>("/api/git/impact", { method: "POST", body: JSON.stringify(payload) }),
};
