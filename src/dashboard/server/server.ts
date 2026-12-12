import type { DashboardEventEnvelope } from "../shared/types.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { runCompareCommand } from "../../commands/compare.js";
import { TOOL_VERSION } from "../../brain/crawler.js";
import { redactText } from "../../brain/redact.js";
import {
  CompleteWorkerJobSchema,
  CreateBaselineSchema,
  CreateComparisonSchema,
  CreateProjectSchema,
  CreateReportSchema,
  EnqueueWorkerJobSchema,
  EvaluateUrlSafetySchema,
  GitImpactRequestSchema,
  InputRequestSchema,
  LaunchCrawlSchema,
  PatchFindingSchema,
  PreflightCheckSchema,
  RegisterWorkerSchema,
  RespondInputRequestSchema,
  SkipInputRequestSchema,
  UpdateProjectSchema,
  WorkerHeartbeatSchema,
} from "../shared/schemas.js";
import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  BaselineRecord,
  ComparisonRecord,
  CrawlPresetConfig,
  FindingSeverity,
  InputRequest,
  ProjectRecord,
} from "../shared/types.js";
import { buildCapabilityMatrix } from "./capability-registry.js";
import { CrawlJobManager } from "./crawl-manager.js";
import { DashboardEventManager } from "./event-manager.js";
import { analyzeGitImpact, GitImpactError } from "./git-impact.js";
import { EvidenceAccessService } from "./evidence-service.js";
import { ReportAccessService } from "./report-service.js";
import { recoverInterruptedSessions } from "./recovery.js";
import { DashboardStorage } from "./storage.js";
import { WorkerManager } from "./worker-manager.js";
import { saveWorkerArtifact, verifyWorkerArtifacts } from "./worker-artifacts.js";

function ok<T>(data: T): ApiSuccessResponse<T> {
  return {
    success: true,
    data,
    error: null,
    timestamp: new Date().toISOString(),
  };
}

function fail(code: string, message: string, details?: unknown): ApiErrorResponse {
  return {
    success: false,
    data: null,
    error: {
      code,
      message,
      correlationId: `err_${randomUUID().slice(0, 10)}`,
      ...(details !== undefined ? { details } : {}),
    },
    timestamp: new Date().toISOString(),
  };
}

function paginate<T>(items: readonly T[], page = 1, pageSize = 50): {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
} {
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1);
  const safeSize = Math.min(200, Math.max(1, Number.isFinite(pageSize) ? pageSize : 50));
  const start = (safePage - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    total: items.length,
    page: safePage,
    pageSize: safeSize,
  };
}

export async function createDashboardServer(options?: {
  readonly dataDir?: string;
  readonly staticDistDir?: string;
  readonly workerHeartbeatTimeoutMs?: number;
}): Promise<{
  app: FastifyInstance;
  storage: DashboardStorage;
  eventManager: DashboardEventManager;
  crawlManager: CrawlJobManager;
  workerManager: WorkerManager;
}> {
  const app = Fastify({ logger: false });
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 64 * 1024 * 1024 }, (_req, body, done) => {
    done(null, body);
  });
  const storage = new DashboardStorage(options?.dataDir);
  await storage.init();
  await recoverInterruptedSessions(storage);

  const eventManager = new DashboardEventManager(storage);
  const crawlManager = new CrawlJobManager(storage, eventManager);
  const workerManager = new WorkerManager(storage, {
    onSessionInterrupted: (sessionId) => crawlManager.cleanupRemoteInputs(sessionId),
    ...(options?.workerHeartbeatTimeoutMs !== undefined
      ? { heartbeatTimeoutMs: options.workerHeartbeatTimeoutMs }
      : {}),
  });
  await workerManager.recoverInterruptedJobs();
  const evidenceService = new EvidenceAccessService(storage);
  const reportService = new ReportAccessService(storage);
  const serverStartedAt = Date.now();

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'", "ws://127.0.0.1:*", "ws://localhost:*"],
        frameSrc: ["'self'"],
      },
    },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, true);
        return;
      }
      try {
        const url = new URL(origin);
        const allowed = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        cb(null, allowed);
      } catch {
        cb(null, false);
      }
    },
    credentials: true,
  });

  await app.register(rateLimit, {
    global: false,
  });

  await app.register(websocket);

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send(fail("VALIDATION_ERROR", "Request validation failed", error.issues));
    }
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    const message = error instanceof Error ? redactText(error.message) : "Internal server error";
    return reply.status(statusCode).send(fail("INTERNAL_ERROR", message));
  });

  // --- Health & System ---
  app.get("/api/health", async () => {
    return ok({
      status: "ok",
      version: TOOL_VERSION,
      uptimeMs: Date.now() - serverStartedAt,
    });
  });

  app.get("/api/system/status", async () => {
    const [sessions, projects, capabilities] = await Promise.all([
      storage.listSessions(),
      storage.listProjects(),
      buildCapabilityMatrix(),
    ]);
    const runningCount = sessions.filter((s) =>
      ["queued", "starting", "running", "cancelling"].includes(s.state)
    ).length;

    return ok({
      version: TOOL_VERSION,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeMs: Date.now() - serverStartedAt,
      runningSessions: runningCount,
      totalSessions: sessions.length,
      totalProjects: projects.length,
      capabilitiesSummary: {
        totalAdapters: capabilities.length,
        availableAdapters: capabilities.filter((c) => c.availableOnHost).length,
      },
    });
  });

  app.get("/api/capabilities", async () => {
    const matrix = await buildCapabilityMatrix();
    return ok({ adapters: matrix });
  });

  // --- Projects ---
  app.get("/api/projects", async (req) => {
    const query = req.query as { page?: string; pageSize?: string; q?: string; platform?: string };
    let projects = await storage.listProjects();
    if (query.q) {
      const term = query.q.toLowerCase();
      projects = projects.filter(
        (p) =>
          p.name.toLowerCase().includes(term) ||
          p.description.toLowerCase().includes(term) ||
          p.entryPoint.toLowerCase().includes(term)
      );
    }
    if (query.platform) {
      projects = projects.filter((p) => p.platform === query.platform);
    }
    return ok(paginate(projects, Number(query.page ?? 1), Number(query.pageSize ?? 50)));
  });

  app.post("/api/projects", async (req, reply) => {
    const parsed = CreateProjectSchema.parse(req.body);
    const now = new Date().toISOString();
    const project: ProjectRecord = {
      id: `proj_${randomUUID().slice(0, 10)}`,
      name: parsed.name,
      description: parsed.description,
      platform: parsed.platform,
      adapter: parsed.adapter,
      entryPoint: parsed.entryPoint,
      environment: parsed.environment,
      createdAt: now,
      updatedAt: now,
      presets: [],
    };
    const existing = await storage.listProjects();
    await storage.saveProjects([project, ...existing]);
    return reply.status(201).send(ok(project));
  });

  app.get("/api/projects/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = (await storage.listProjects()).find((p) => p.id === id);
    if (!project) return reply.status(404).send(fail("NOT_FOUND", `Project "${id}" not found.`));
    return ok(project);
  });

  app.patch("/api/projects/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateProjectSchema.parse(req.body);
    const projects = await storage.listProjects();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx < 0) return reply.status(404).send(fail("NOT_FOUND", `Project "${id}" not found.`));

    const prev = projects[idx]!;
    const presets: CrawlPresetConfig[] = parsed.presets
      ? parsed.presets.map((pr) => ({
          ...pr,
          id: pr.id ?? `preset_${randomUUID().slice(0, 8)}`,
          updatedAt: new Date().toISOString(),
        }))
      : [...prev.presets];

    const updated: ProjectRecord = {
      ...prev,
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.description !== undefined ? { description: parsed.description } : {}),
      ...(parsed.platform !== undefined ? { platform: parsed.platform } : {}),
      ...(parsed.adapter !== undefined ? { adapter: parsed.adapter } : {}),
      ...(parsed.entryPoint !== undefined ? { entryPoint: parsed.entryPoint } : {}),
      ...(parsed.environment !== undefined ? { environment: parsed.environment } : {}),
      presets,
      updatedAt: new Date().toISOString(),
    };
    projects[idx] = updated;
    await storage.saveProjects(projects);
    return ok(updated);
  });

  app.delete("/api/projects/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const projects = await storage.listProjects();
    const next = projects.filter((p) => p.id !== id);
    if (next.length === projects.length) {
      return reply.status(404).send(fail("NOT_FOUND", `Project "${id}" not found.`));
    }
    await storage.saveProjects(next);
    return ok({ deleted: true, id });
  });

  // --- Crawls ---
  app.get("/api/crawls", async (req) => {
    const query = req.query as { page?: string; pageSize?: string; projectId?: string; state?: string };
    let sessions = await storage.listSessions();
    if (query.projectId) sessions = sessions.filter((s) => s.projectId === query.projectId);
    if (query.state) sessions = sessions.filter((s) => s.state === query.state);
    return ok(paginate(sessions, Number(query.page ?? 1), Number(query.pageSize ?? 50)));
  });

  app.post(
    "/api/crawls",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = LaunchCrawlSchema.parse(req.body);
      const project = (await storage.listProjects()).find((p) => p.id === parsed.projectId);
      if (!project) {
        return reply.status(404).send(fail("NOT_FOUND", `Project "${parsed.projectId}" not found.`));
      }
      const config: CrawlPresetConfig = {
        ...parsed.config,
        id: parsed.config.id ?? `cfg_${randomUUID().slice(0, 8)}`,
        updatedAt: new Date().toISOString(),
      };
      const session = await crawlManager.launchCrawl({
        project,
        config,
        confirmedElevated: parsed.confirmedElevated,
      });
      return reply.status(201).send(ok(session));
    }
  );

  app.get("/api/crawls/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    return ok(session);
  });

  app.post("/api/crawls/:id/cancel", async (req, reply) => {
    const { id } = req.params as { id: string };
    const remoteJob = (await storage.listWorkerJobs()).find((item) => item.sessionId === id &&
      ["queued", "assigned", "running", "cancelling"].includes(item.state));
    if (remoteJob) {
      await workerManager.requestCancellation(remoteJob.id);
      await crawlManager.requestRemoteCancellation(id);
      const session = (await storage.listSessions()).find((item) => item.id === id);
      return ok(session);
    }
    const updated = await crawlManager.cancelCrawl(id);
    if (!updated) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    return ok(updated);
  });

  app.post("/api/crawls/:id/pause", async (_req, reply) => {
    return reply
      .status(501)
      .send(fail("UNSUPPORTED_OPERATION", "Pause is not supported by the underlying crawl engine."));
  });

  app.post("/api/crawls/:id/resume", async (_req, reply) => {
    return reply
      .status(501)
      .send(fail("UNSUPPORTED_OPERATION", "Resume is not supported by the underlying crawl engine."));
  });

  app.get("/api/crawls/:id/events", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { since, limit } = req.query as { since?: string; limit?: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const events = await eventManager.getEventsSince(id, Number(since ?? 0), Number(limit ?? 500));
    return ok({ events });
  });

  app.post("/api/crawls/preflight", async (req) => {
    const parsed = PreflightCheckSchema.parse(req.body);
    const config: CrawlPresetConfig = {
      ...parsed.config,
      id: parsed.config.id ?? "preflight",
      updatedAt: new Date().toISOString(),
    };
    const result = await crawlManager.runPreflight(config);
    return ok(result);
  });

  app.get("/api/crawls/:id/graph", async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));

    try {
      const rawReport = await readFile(path.join(session.outputDir, "report.json"), "utf8");
      const parsed = JSON.parse(rawReport) as { behaviorGraph?: { nodes: unknown[]; edges: unknown[] } };
      if (parsed.behaviorGraph) {
        return ok(parsed.behaviorGraph);
      }
    } catch {
      // Fall back to live graph events while session is running
    }

    const events = await eventManager.getEventsSince(id, 0, 5000);
    const graphEvents = events.filter((e) => e.type === "graph.updated");
    const latest = graphEvents[graphEvents.length - 1];
    if (latest) {
      return ok({
        nodes: Array.isArray(latest.payload.nodes) ? latest.payload.nodes : [],
        edges: Array.isArray(latest.payload.edges) ? latest.payload.edges : [],
      });
    }

    return ok({ nodes: [], edges: [] });
  });

  app.post("/api/safety/evaluate-url", async (req) => {
    const parsed = EvaluateUrlSafetySchema.parse(req.body);
    const check = crawlManager.evaluateUrl(parsed);
    return ok(check);
  });

  // --- Input Requests ---
  app.get("/api/crawls/:id/input-requests", async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const requests = await storage.loadInputRequests(id);
    return ok({ items: requests, total: requests.length });
  });

  app.get("/api/crawls/:id/input-requests/:requestId", async (req, reply) => {
    const { id, requestId } = req.params as { id: string; requestId: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const requests = await storage.loadInputRequests(id);
    const request = requests.find((r) => r.requestId === requestId);
    if (!request) return reply.status(404).send(fail("NOT_FOUND", `Input request "${requestId}" not found.`));
    return ok(request);
  });

  app.post("/api/crawls/:id/input-requests/:requestId/respond", async (req, reply) => {
    const { id, requestId } = req.params as { id: string; requestId: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const parsed = RespondInputRequestSchema.parse(req.body);
    try {
      await crawlManager["inputRequestManager"].respondToRequest(requestId, parsed.values);
      return ok({ requestId, submitted: true });
    } catch (err) {
      return reply.status(404).send(fail("NOT_FOUND", err instanceof Error ? err.message : "Request not found"));
    }
  });

  app.post("/api/crawls/:id/input-requests/:requestId/skip", async (req, reply) => {
    const { id, requestId } = req.params as { id: string; requestId: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    try {
      await crawlManager["inputRequestManager"].skipRequest(requestId);
      return ok({ requestId, skipped: true });
    } catch (err) {
      return reply.status(404).send(fail("NOT_FOUND", err instanceof Error ? err.message : "Request not found"));
    }
  });

  app.delete("/api/crawls/:id/input-requests/:requestId", async (req, reply) => {
    const { id, requestId } = req.params as { id: string; requestId: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    try {
      await crawlManager["inputRequestManager"].cancelRequest(requestId);
      return ok({ requestId, cancelled: true });
    } catch (err) {
      return reply.status(404).send(fail("NOT_FOUND", err instanceof Error ? err.message : "Request not found"));
    }
  });

  // --- Evidence ---
  app.get("/api/crawls/:id/evidence", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { type, page, pageSize } = req.query as { type?: string; page?: string; pageSize?: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    let items = await evidenceService.listSessionEvidence(session);
    if (type) items = items.filter((i) => i.type === type);
    return ok(paginate(items, Number(page ?? 1), Number(pageSize ?? 100)));
  });

  app.get("/api/evidence/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const sessions = await storage.listSessions();
    for (const s of sessions) {
      const items = await evidenceService.listSessionEvidence(s);
      const found = items.find((i) => i.evidenceId === id);
      if (found) return ok(found);
    }
    return reply.status(404).send(fail("NOT_FOUND", `Evidence "${id}" not found.`));
  });

  app.get("/api/evidence/:id/content", async (req, reply) => {
    const { id } = req.params as { id: string };
    const sessions = await storage.listSessions();
    for (const s of sessions) {
      try {
        const res = await evidenceService.getScreenshotBuffer(s, id);
        if (res) {
          return reply
            .header("Content-Type", res.mimeType)
            .header("Cache-Control", "private, max-age=300")
            .send(res.buffer);
        }
      } catch {
        // Check next session
      }
    }
    return reply.status(404).send(fail("NOT_FOUND", `Evidence content "${id}" not found.`));
  });

  // --- Findings ---
  app.get("/api/crawls/:id/findings", async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const findings = await evidenceService.listSessionFindings(session);
    return ok(paginate(findings, 1, 200));
  });

  app.get("/api/findings", async (req) => {
    const query = req.query as {
      severity?: string;
      status?: string;
      projectId?: string;
      sessionId?: string;
      q?: string;
      page?: string;
      pageSize?: string;
    };
    const sessions = await storage.listSessions();
    const all = (await Promise.all(sessions.map((s) => evidenceService.listSessionFindings(s)))).flat();
    let filtered = all;
    if (query.severity) filtered = filtered.filter((f) => f.severity === query.severity);
    if (query.status) filtered = filtered.filter((f) => f.triageStatus === query.status);
    if (query.projectId) filtered = filtered.filter((f) => f.projectId === query.projectId);
    if (query.sessionId) filtered = filtered.filter((f) => f.sessionId === query.sessionId);
    if (query.q) {
      const term = query.q.toLowerCase();
      filtered = filtered.filter(
        (f) => f.title.toLowerCase().includes(term) || f.summary.toLowerCase().includes(term)
      );
    }
    return ok(paginate(filtered, Number(query.page ?? 1), Number(query.pageSize ?? 50)));
  });

  app.get("/api/findings/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const sessions = await storage.listSessions();
    for (const s of sessions) {
      const items = await evidenceService.listSessionFindings(s);
      const found = items.find((f) => f.id === id);
      if (found) return ok(found);
    }
    return reply.status(404).send(fail("NOT_FOUND", `Finding "${id}" not found.`));
  });

  app.patch("/api/findings/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PatchFindingSchema.parse(req.body);
    await storage.setFindingTriage(id, parsed.triageStatus);
    return ok({ id, triageStatus: parsed.triageStatus });
  });

  // --- Network ---
  app.get("/api/crawls/:id/network", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { page, pageSize, failedOnly, method } = req.query as {
      page?: string;
      pageSize?: string;
      failedOnly?: string;
      method?: string;
    };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    let requests = await evidenceService.listNetworkRequests(session);
    if (failedOnly === "true") requests = requests.filter((r) => r.failed);
    if (method) requests = requests.filter((r) => r.method.toUpperCase() === method.toUpperCase());
    return ok(paginate(requests, Number(page ?? 1), Number(pageSize ?? 100)));
  });

  app.get("/api/crawls/:id/network/:requestId", async (req, reply) => {
    const { id, requestId } = req.params as { id: string; requestId: string };
    const session = (await storage.listSessions()).find((s) => s.id === id);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Crawl session "${id}" not found.`));
    const requests = await evidenceService.listNetworkRequests(session);
    const found = requests.find((r) => r.requestId === requestId);
    if (!found) return reply.status(404).send(fail("NOT_FOUND", `Network request "${requestId}" not found.`));
    return ok(found);
  });

  // --- Reports ---
  app.get("/api/reports", async (req) => {
    const { page, pageSize } = req.query as { page?: string; pageSize?: string };
    const reports = await storage.listReports();
    return ok(paginate(reports, Number(page ?? 1), Number(pageSize ?? 50)));
  });

  app.post(
    "/api/reports",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = CreateReportSchema.parse(req.body);
      if (parsed.format === "pdf") {
        return reply
          .status(501)
          .send(fail("UNSUPPORTED_FORMAT", "PDF report generation is not implemented; use html, json, or markdown."));
      }
      const session = (await storage.listSessions()).find((s) => s.id === parsed.sessionId);
      if (!session) return reply.status(404).send(fail("NOT_FOUND", `Session "${parsed.sessionId}" not found.`));
      const report = await reportService.generateReport({
        session,
        format: parsed.format,
        reportType: parsed.reportType,
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
      });
      return reply.status(201).send(ok(report));
    }
  );

  app.get("/api/reports/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const report = (await storage.listReports()).find((r) => r.id === id);
    if (!report) return reply.status(404).send(fail("NOT_FOUND", `Report "${id}" not found.`));
    return ok(report);
  });

  app.get("/api/reports/:id/download", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { inline } = req.query as { inline?: string };
    const report = (await storage.listReports()).find((r) => r.id === id);
    if (!report) return reply.status(404).send(fail("NOT_FOUND", `Report "${id}" not found.`));
    const file = await reportService.readReportFile(report);
    if (!file) return reply.status(404).send(fail("NOT_FOUND", `Report file for "${id}" not found.`));
    return reply
      .header("Content-Type", file.mimeType)
      .header(
        "Content-Disposition",
        `${inline === "1" ? "inline" : "attachment"}; filename="${file.fileName}"`
      )
      .send(file.buffer);
  });

  // --- Baselines & Comparisons ---
  app.get("/api/baselines", async (req) => {
    const { page, pageSize } = req.query as { page?: string; pageSize?: string };
    const baselines = await storage.listBaselines();
    return ok(paginate(baselines, Number(page ?? 1), Number(pageSize ?? 50)));
  });

  app.post("/api/baselines", async (req, reply) => {
    const parsed = CreateBaselineSchema.parse(req.body);
    const session = (await storage.listSessions()).find((s) => s.id === parsed.sessionId);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", `Session "${parsed.sessionId}" not found.`));

    const findings = await evidenceService.listSessionFindings(session);
    const severityCounts: Record<FindingSeverity, number> = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
      INFO: 0,
    };
    for (const f of findings) {
      severityCounts[f.severity] = (severityCounts[f.severity] ?? 0) + 1;
    }

    const baseline: BaselineRecord = {
      id: `base_${randomUUID().slice(0, 10)}`,
      name: parsed.name,
      projectId: parsed.projectId,
      sessionId: parsed.sessionId,
      createdAt: new Date().toISOString(),
      notes: parsed.notes,
      findingCount: findings.length,
      severityCounts,
      findingIds: findings.map((f) => f.id),
    };
    const existing = await storage.listBaselines();
    await storage.saveBaselines([baseline, ...existing]);
    return reply.status(201).send(ok(baseline));
  });

  app.get("/api/baselines/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const baseline = (await storage.listBaselines()).find((b) => b.id === id);
    if (!baseline) return reply.status(404).send(fail("NOT_FOUND", `Baseline "${id}" not found.`));
    return ok(baseline);
  });

  app.get("/api/comparisons", async () => {
    const comparisons = await storage.listComparisons();
    return ok({ items: comparisons, total: comparisons.length });
  });

  app.post("/api/comparisons", async (req, reply) => {
    const parsed = CreateComparisonSchema.parse(req.body);
    const sessions = await storage.listSessions();
    const baseSession = sessions.find((s) => s.id === parsed.baselineSessionId);
    const currSession = sessions.find((s) => s.id === parsed.currentSessionId);
    if (!baseSession || !currSession) {
      return reply.status(404).send(fail("NOT_FOUND", "Baseline or current session not found."));
    }

    const warnings: string[] = [];
    if (baseSession.platform !== currSession.platform) {
      warnings.push(`Platform mismatch: ${baseSession.platform} vs ${currSession.platform}`);
    }
    if (baseSession.targetEntryPoint !== currSession.targetEntryPoint) {
      warnings.push("Target entry points differ between compared sessions.");
    }

    const compareId = `cmp_${randomUUID().slice(0, 10)}`;
    const compareOutDir = path.join(storage.rootDir, "comparisons", compareId);
    const cmpRes = await runCompareCommand(baseSession.outputDir, currSession.outputDir, compareOutDir);

    const record: ComparisonRecord = {
      id: compareId,
      baselineSessionId: baseSession.id,
      currentSessionId: currSession.id,
      createdAt: new Date().toISOString(),
      comparable: warnings.length === 0 && cmpRes.ok,
      warnings: [...warnings, ...cmpRes.errors],
      summary: {
        newFindings: cmpRes.summary?.newFindings ?? 0,
        resolvedFindings: cmpRes.summary?.resolvedFindings ?? 0,
        persistentFindings: cmpRes.summary?.persistentFindings ?? 0,
        regressedFindings: cmpRes.summary?.regressedFindings ?? 0,
      },
      findingsDiff: (cmpRes.details?.findings ?? []).map((f) => ({
        findingId: f.findingId,
        title: f.title,
        severity: f.severity,
        category: f.category,
        status: f.changeType,
      })),
      screenshotDiffs: (cmpRes.details?.screenshots ?? []).map((s) => ({
        evidenceId: s.evidenceId,
        ...(s.percentDifference !== undefined ? { percentDifference: s.percentDifference } : {}),
        status: s.status === "missing-baseline" ? "new" : s.status,
      })),
    };

    const existing = await storage.listComparisons();
    await storage.saveComparisons([record, ...existing]);
    return reply.status(201).send(ok(record));
  });

  // --- Workers & Scheduling ---
  app.get("/api/workers", async () => {
    const workers = await workerManager.reconcileHeartbeats();
    return ok({ items: workers, total: workers.length });
  });

  app.post("/api/workers/register", async (req, reply) => {
    const localPeer = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
    const expected = process.env.DPCRAWL_WORKER_ENROLLMENT_TOKEN;
    if (expected || !localPeer) {
      const supplied = req.headers["x-worker-enrollment"];
      const expectedHash = expected ? createHash("sha256").update(expected).digest() : null;
      const suppliedHash = typeof supplied === "string" ? createHash("sha256").update(supplied).digest() : null;
      if (!expectedHash || !suppliedHash || !timingSafeEqual(expectedHash, suppliedHash)) {
        return reply.status(401).send(fail("UNAUTHORIZED", "Worker registration requires a valid enrollment token."));
      }
    }
    const parsed = RegisterWorkerSchema.parse(req.body);
    const { worker, token } = await workerManager.registerWorker(parsed);
    return reply.status(201).send(ok({ worker, token }));
  });

  app.get("/api/workers/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const workers = await workerManager.reconcileHeartbeats();
    const found = workers.find((w) => w.id === id);
    if (!found) return reply.status(404).send(fail("NOT_FOUND", `Worker "${id}" not found.`));
    return ok(found);
  });

  app.post("/api/workers/:id/heartbeat", async (req, reply) => {
    const { id } = req.params as { id: string };
    const authorized = await workerManager.authenticateWorker(id, req.headers.authorization);
    if (!authorized) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const parsed = WorkerHeartbeatSchema.parse(req.body ?? {});
    const updated = await workerManager.heartbeat(id, parsed);
    if (!updated) return reply.status(404).send(fail("NOT_FOUND", `Worker "${id}" not found.`));
    return ok(updated);
  });

  app.post("/api/workers/:id/revoke", async (req, reply) => {
    const { id } = req.params as { id: string };
    const updated = await workerManager.revokeWorker(id);
    if (!updated) return reply.status(404).send(fail("NOT_FOUND", `Worker "${id}" not found.`));
    return ok(updated);
  });

  app.get("/api/worker-jobs", async () => {
    await workerManager.reconcileHeartbeats();
    const jobs = await storage.listWorkerJobs();
    return ok({ items: jobs, total: jobs.length });
  });

  app.post("/api/worker-jobs", async (req, reply) => {
    const parsed = EnqueueWorkerJobSchema.parse(req.body);
    const project = (await storage.listProjects()).find((item) => item.id === parsed.projectId);
    if (!project) return reply.status(404).send(fail("NOT_FOUND", `Project "${parsed.projectId}" not found.`));
    const preset = project.presets.find((item) => item.id === parsed.presetId);
    if (!preset) return reply.status(404).send(fail("NOT_FOUND", `Preset "${parsed.presetId}" not found.`));
    if (preset.target.adapter !== parsed.requiredAdapter || project.adapter !== parsed.requiredAdapter) {
      return reply.status(400).send(fail("ADAPTER_MISMATCH", "Job adapter must match the selected project and preset."));
    }
    let session;
    try {
      session = await crawlManager.launchCrawl({
        project, config: preset, confirmedElevated: parsed.confirmedElevated, deferExecution: true,
      });
    } catch (error) {
      return reply.status(400).send(fail("CRAWL_CONFIGURATION", error instanceof Error ? error.message : "Invalid crawl configuration."));
    }
    const job = await workerManager.enqueueJob({ ...parsed, sessionId: session.id });
    return reply.status(201).send(ok(job));
  });

  app.post("/api/worker-jobs/:workerId/poll", async (req, reply) => {
    const { workerId } = req.params as { workerId: string };
    const authorized = await workerManager.authenticateWorker(workerId, req.headers.authorization);
    if (!authorized) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = await workerManager.pollAssignedJob(workerId);
    let session = job?.sessionId
      ? (await storage.listSessions()).find((item) => item.id === job.sessionId) ?? null
      : null;
    if (job && session) {
      const sessionId = session.id;
      await crawlManager.startRemoteCrawl(sessionId);
      session = (await storage.listSessions()).find((item) => item.id === sessionId) ?? null;
    }
    return ok({ job, session });
  });

  app.get("/api/worker-jobs/:jobId/status", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    if (!await workerManager.authenticateWorker(workerId, req.headers.authorization)) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId);
    if (!job) return reply.status(404).send(fail("NOT_FOUND", "Worker job not found."));
    return ok({ state: job.state });
  });

  app.post("/api/worker-jobs/:jobId/events", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    if (!await workerManager.authenticateWorker(workerId, req.headers.authorization)) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId && ["running", "cancelling"].includes(item.state));
    if (!job?.sessionId) return reply.status(404).send(fail("NOT_FOUND", "Active worker job not found."));
    const event = z.object({
      type: z.enum(["page.discovered", "interaction.started", "interaction.completed", "crawl.progress", "finding.detected", "screenshot.captured", "analysis.completed"]),
      level: z.enum(["debug", "info", "warn", "error"]),
      category: z.enum(["navigation", "console", "network", "input", "evidence", "screenshot", "lifecycle", "interaction", "finding", "analysis"]),
      message: z.string().max(2000),
      payload: z.record(z.string(), z.unknown()).default({}),
    }).parse(req.body);
    await crawlManager.recordRemoteEvent(job.sessionId, event);
    return ok({ accepted: true });
  });

  app.post("/api/worker-jobs/:jobId/input", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    if (!await workerManager.authenticateWorker(workerId, req.headers.authorization)) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId && item.state === "running");
    if (!job?.sessionId) return reply.status(404).send(fail("NOT_FOUND", "Active worker job not found."));
    const request = InputRequestSchema.parse(req.body);
    if (request.sessionId !== job.sessionId || request.values) {
      return reply.status(400).send(fail("INVALID_INPUT", "Input request must match the assigned session and contain no values."));
    }
    try {
      return ok(await crawlManager.requestRemoteInput(job.sessionId, request));
    } catch (error) {
      return reply.status(409).send(fail("INPUT_UNAVAILABLE", error instanceof Error ? error.message : "Input request ended."));
    }
  });

  app.delete("/api/worker-jobs/:jobId/input/:requestId", async (req, reply) => {
    const { jobId, requestId } = req.params as { jobId: string; requestId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    if (!await workerManager.authenticateWorker(workerId, req.headers.authorization)) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId);
    if (!job?.sessionId) return reply.status(404).send(fail("NOT_FOUND", "Worker job not found."));
    await crawlManager.cancelRemoteInput(job.sessionId, requestId);
    return ok({ cancelled: true });
  });

  app.post("/api/worker-jobs/:jobId/artifacts", { bodyLimit: 64 * 1024 * 1024 }, async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    if (!await workerManager.authenticateWorker(workerId, req.headers.authorization)) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId && ["running", "cancelling"].includes(item.state));
    const session = job?.sessionId ? (await storage.listSessions()).find((item) => item.id === job.sessionId) : undefined;
    if (!session) return reply.status(404).send(fail("NOT_FOUND", "Active worker session not found."));
    const relativePath = z.string().min(1).max(250).parse((req.query as { path?: string }).path);
    if (!Buffer.isBuffer(req.body)) return reply.status(415).send(fail("INVALID_ARTIFACT", "Expected binary artifact bytes."));
    try {
      await saveWorkerArtifact(session, relativePath, req.body);
    } catch (error) {
      return reply.status(400).send(fail("INVALID_ARTIFACT", error instanceof Error ? error.message : "Invalid artifact."));
    }
    return ok({ stored: true });
  });

  app.post("/api/worker-jobs/:jobId/complete", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const workerId = (req.headers["x-worker-id"] as string | undefined) ?? "";
    const authorized = await workerManager.authenticateWorker(workerId, req.headers.authorization);
    if (!authorized) {
      return reply.status(401).send(fail("UNAUTHORIZED", "Invalid or revoked worker token."));
    }
    const parsed = CompleteWorkerJobSchema.parse(req.body);
    const job = (await storage.listWorkerJobs()).find((item) => item.id === jobId && item.assignedWorkerId === workerId && ["running", "cancelling"].includes(item.state));
    if (!job?.sessionId) return reply.status(404).send(fail("NOT_FOUND", `Active worker job "${jobId}" not found.`));
    const session = (await storage.listSessions()).find((item) => item.id === job.sessionId);
    if (!session) return reply.status(404).send(fail("NOT_FOUND", "Worker session not found."));
    if (job.state === "cancelling" && parsed.state === "completed") {
      return reply.status(409).send(fail("CANCEL_REQUESTED", "Worker must acknowledge cancellation."));
    }
    if (parsed.state === "completed") {
      try {
        const verified = await verifyWorkerArtifacts(session);
        await crawlManager.completeRemoteCrawl(session.id, verified.report, verified.screenshotCount);
      } catch (error) {
        return reply.status(409).send(fail("EVIDENCE_NOT_VERIFIED", error instanceof Error ? error.message : "Worker evidence could not be verified."));
      }
    } else {
      await crawlManager.failRemoteCrawl(session.id, parsed.state, redactText(parsed.reason ?? `Worker job ${parsed.state}.`));
    }
    const updated = await workerManager.completeJob(jobId, workerId, parsed);
    if (!updated) return reply.status(404).send(fail("NOT_FOUND", `Worker job "${jobId}" not found.`));
    await crawlManager.cleanupRemoteInputs(session.id);
    return ok(updated);
  });

  // --- Git Intelligence & Change Impact ---
  app.post("/api/git/impact", async (req, reply) => {
    const parsed = GitImpactRequestSchema.parse(req.body ?? {});
    try {
      const result = await analyzeGitImpact(parsed);
      return ok(result);
    } catch (err) {
      if (err instanceof GitImpactError) {
        return reply.status(400).send(fail("GIT_IMPACT_ERROR", redactText(err.message)));
      }
      throw err;
    }
  });

  // --- Search & Notifications ---
  app.get("/api/search", async (req) => {
    const { q } = req.query as { q?: string };
    const term = (q ?? "").trim().toLowerCase();
    if (!term) {
      return ok({ projects: [], crawls: [], findings: [], reports: [] });
    }
    const [projects, crawls, reports] = await Promise.all([
      storage.listProjects(),
      storage.listSessions(),
      storage.listReports(),
    ]);
    const findings = (await Promise.all(crawls.map((s) => evidenceService.listSessionFindings(s)))).flat();

    return ok({
      projects: projects.filter((p) => p.name.toLowerCase().includes(term)).slice(0, 5),
      crawls: crawls
        .filter((c) => c.projectName.toLowerCase().includes(term) || c.id.toLowerCase().includes(term))
        .slice(0, 5),
      findings: findings.filter((f) => f.title.toLowerCase().includes(term)).slice(0, 5),
      reports: reports.filter((r) => r.title.toLowerCase().includes(term)).slice(0, 5),
    });
  });

  app.get("/api/notifications", async () => {
    const items = await storage.listNotifications();
    return ok({ items });
  });

  app.post("/api/notifications/:id/read", async (req) => {
    const { id } = req.params as { id: string };
    const items = await storage.listNotifications();
    const updated = items.map((n) => (n.id === id ? { ...n, read: true } : n));
    await storage.saveNotifications(updated);
    return ok({ id, read: true });
  });

  // --- WebSocket Gateway ---
  const registerEventSocket = (route: string, global: boolean) => {
    app.get(route, { websocket: true }, async (socket, req) => {
      const origin = req.headers.origin;
      if (origin) {
        try {
          const u = new URL(origin);
          if (u.hostname !== "localhost" && u.hostname !== "127.0.0.1") {
            socket.close(1008, "Origin rejected");
            return;
          }
        } catch {
          socket.close(1008, "Invalid origin");
          return;
        }
      }
      const send = (event: unknown) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(event));
      };
      const { id } = req.params as { id?: string };
      const { since } = req.query as { since?: string };
      let cursor = Math.max(0, Number(since) || 0);
      let replaying = !global;
      const pending: DashboardEventEnvelope[] = [];
      const listener = (event: DashboardEventEnvelope) => {
        if (replaying) {
          if (event.seq > 0 || event.type === "browser.frame") pending.push(event);
        } else if (global) {
          send(event);
        } else if (event.seq === 0 && event.type === "browser.frame") {
          send(event);
        } else if (event.seq > cursor) {
          cursor = event.seq;
          send(event);
        }
      };
      // Subscribe before reading history so events emitted during I/O cannot be lost.
      const unsubscribe = global
        ? eventManager.subscribeAll(listener)
        : eventManager.subscribe(id!, listener);
      const heartbeat = setInterval(() => send({ type: "ping" }), 15000);
      socket.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
      try {
        if (global) {
          const sessions = await storage.listSessions();
          for (const session of sessions) {
            for (const request of crawlManager["inputRequestManager"].getPendingRequestsForSession(session.id)) {
              send({ eventId: `pending_${request.requestId}`, seq: 0, sessionId: session.id,
                type: "input.requested", level: "info", category: "input",
                timestamp: request.createdAt, message: request.prompt, payload: { request } });
            }
          }
        } else {
          while (socket.readyState === 1) {
            const missed = await eventManager.getEventsSince(id!, cursor);
            if (missed.length === 0) break;
            for (const event of missed) {
              send(event);
              cursor = event.seq;
            }
          }
          replaying = false;
          for (const event of pending) listener(event);
        }
      } catch {
        socket.close(1011, "Event replay failed");
      }
    });
  };
  registerEventSocket("/ws/crawls/:id", false);
  registerEventSocket("/ws/events", true);

  // Serve built React dashboard if present
  const staticDir = options?.staticDistDir ?? path.resolve("dashboard/dist");
  if (existsSync(staticDir)) {
    await app.register(fastifyStatic, { root: staticDir, prefix: "/" });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/ws/")) {
        return reply.status(404).send(fail("NOT_FOUND", `Route ${req.url} not found.`));
      }
      const html = await readFile(path.join(staticDir, "index.html"), "utf8");
      return reply.type("text/html; charset=utf-8").send(html);
    });
  }

  return { app, storage, eventManager, crawlManager, workerManager };
}
