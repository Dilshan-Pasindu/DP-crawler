import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDefaultRegistry } from "../../adapters/registry.js";
import { runCrawl } from "../../brain/crawler.js";
import { redactEvidenceValue, redactText } from "../../brain/redact.js";
import { renderJsonReport } from "../../brain/report/json.js";
import { runConfiguredEnrichment } from "../../enrichment/orchestrator.js";
import { buildTargetDescriptor } from "../server/crawl-manager.js";
import type { RunManifest } from "../../evidence/types.js";
import type { TargetDescriptor } from "../../model/index.js";
import type { InputProvider } from "../../model/session.js";
import type { CrawlSessionRecord, DashboardEventType, InputRequest, InputResponse, WorkerJobRecord } from "../shared/types.js";

export interface WorkerConnection {
  readonly serverUrl: string;
  readonly workerId: string;
  readonly token: string;
}

const EVENT_TYPES = new Set<DashboardEventType>([
  "page.discovered", "interaction.started", "interaction.completed", "crawl.progress",
  "finding.detected", "screenshot.captured",
]);
const STREAM_FILES = [
  "raw-cdp.jsonl", "normalized-events.jsonl", "actions.jsonl", "correlations.jsonl",
  "screenshots.jsonl", "network-requests.jsonl", "console-messages.jsonl",
  "exceptions.jsonl", "navigations.jsonl", "dom-mutations.jsonl",
];

export async function workerRequest<T>(connection: WorkerConnection, route: string, init: RequestInit = {}): Promise<T> {
  const endpoint = new URL(connection.serverUrl);
  if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1", "::1", "[::1]"].includes(endpoint.hostname)) {
    throw new Error("Remote worker connections require HTTPS.");
  }
  const response = await fetch(`${connection.serverUrl.replace(/\/+$/, "")}${route}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${connection.token}`,
      "X-Worker-Id": connection.workerId,
      ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    throw new Error(`Worker API ${route.split("?")[0]} returned HTTP ${response.status}`);
  }
  const body = await response.json() as { data: T };
  return body.data;
}

async function uploadArtifacts(connection: WorkerConnection, job: WorkerJobRecord, session: CrawlSessionRecord, localDir: string, reportJson: string): Promise<void> {
  const runDir = path.join(localDir, session.runId);
  await writeFile(path.join(localDir, "report.json"), reportJson, "utf8");
  const manifest = JSON.parse(await readFile(path.join(runDir, "manifest.json"), "utf8")) as RunManifest;
  const files = [
    { relative: "report.json", absolute: path.join(localDir, "report.json") },
    { relative: `${session.runId}/manifest.json`, absolute: path.join(runDir, "manifest.json") },
    ...STREAM_FILES.map((name) => ({ relative: `${session.runId}/evidence/${name}`, absolute: path.join(runDir, "evidence", name) })),
    ...manifest.evidence.screenshots.files.map((item) => {
      const inRun = /^evidence\/screenshots\/[a-zA-Z0-9_-]+\.(png|jpe?g)$/.test(item.file);
      const sibling = new RegExp(`^\\.\\./evidence/${session.runId}/[a-zA-Z0-9_-]+\\.(png|jpe?g)$`).test(item.file);
      if (!inRun && !sibling) {
        throw new Error("Crawler generated an unsupported screenshot path.");
      }
      return { relative: inRun ? `${session.runId}/${item.file}` : item.file.slice(3),
        absolute: path.resolve(runDir, item.file) };
    }),
  ];
  for (const name of ["report.enrichment-status.json", "report.enriched.json", "bugs.enriched.md"]) {
    const absolute = path.join(localDir, name);
    if (await access(absolute).then(() => true, () => false)) files.push({ relative: name, absolute });
  }
  for (const file of files) {
    const bytes = await readFile(file.absolute);
    await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/artifacts?path=${encodeURIComponent(file.relative)}`, {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes,
    });
  }
}

/** Execute one assigned job on this host. Completion requires server verified artifacts. */
export async function executeAssignedJob(connection: WorkerConnection, job: WorkerJobRecord, session: CrawlSessionRecord): Promise<void> {
  if (job.sessionId !== session.id || job.projectId !== session.projectId || job.requiredAdapter !== session.adapter) {
    throw new Error("Worker assignment and crawl session do not match.");
  }
  const localDir = await mkdtemp(path.join(os.tmpdir(), "dpcrawl-worker-"));
  const controller = new AbortController();
  let lostChecks = 0;
  let heartbeatBusy = false;
  let completed = false;
  let eventQueue: Promise<void> = Promise.resolve();
  const pulse = async () => {
    if (heartbeatBusy) return;
    heartbeatBusy = true;
    try {
      await workerRequest(connection, `/api/workers/${encodeURIComponent(connection.workerId)}/heartbeat`, {
        method: "POST", body: JSON.stringify({ state: "busy", activeJobId: job.id }),
      });
      const status = await workerRequest<{ state: string }>(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/status`);
      if (!["running", "cancelling"].includes(status.state)) controller.abort();
      if (status.state === "cancelling") controller.abort();
      lostChecks = 0;
    } catch {
      lostChecks++;
      if (lostChecks >= 3) controller.abort();
    } finally {
      heartbeatBusy = false;
    }
  };
  const timer = setInterval(() => { void pulse(); }, 5000);
  try {
    await pulse();
    if (controller.signal.aborted) throw new Error("Worker assignment was cancelled before execution.");
    const adapter = createDefaultRegistry().require(session.adapter);
    const inputProvider: InputProvider = {
      async requestInput(request: InputRequest): Promise<InputResponse> {
        try {
          return await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/input`, {
            method: "POST", signal: controller.signal,
            body: JSON.stringify({ ...request, sessionId: session.id, status: "pending" }),
          });
        } catch (error) {
          if (controller.signal.aborted) {
            await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/input/${encodeURIComponent(request.requestId)}`, { method: "DELETE" }).catch(() => {});
          }
          throw error;
        }
      },
      async cancelInput(requestId: string): Promise<void> {
        await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/input/${encodeURIComponent(requestId)}`, { method: "DELETE" });
      },
    };
    const workerAdapter = new Proxy(adapter, {
      get(original, property) {
        if (property === "openSession") return async (descriptor: TargetDescriptor) => {
          const opened = await original.openSession(descriptor);
          return new Proxy(opened, {
            get(base, key) {
              if (key === "inputProvider" && session.config.capture.enableInteractiveInput) return inputProvider;
              const value = Reflect.get(base, key, base);
              return typeof value === "function" ? value.bind(base) : value;
            },
          });
        };
        const value = Reflect.get(original, property, original);
        return typeof value === "function" ? value.bind(original) : value;
      },
    });
    const target = buildTargetDescriptor(session.projectId, session.config, localDir, session.runId);
    const report = await runCrawl({
      adapter: workerAdapter,
      target,
      profile: session.projectName,
      configHash: createHash("sha256").update(JSON.stringify(session.config)).digest("hex").slice(0, 12),
      limits: {
        maxDepth: session.config.scope.maxDepth,
        maxPages: session.config.scope.maxPages,
        maxInteractions: session.config.scope.maxInteractions,
        maxRunMinutes: session.config.scope.maxRunMinutes,
        maxElementRetries: session.config.scope.maxElementRetries,
        maxRediscoveryPerState: session.config.scope.maxRediscoveryPerState,
      },
      confirmationMode: "off",
      ...(session.config.scope.featureScope ? { featureScope: session.config.scope.featureScope } : {}),
      abortSignal: controller.signal,
      onDashboardEvent: (event) => {
        if (!EVENT_TYPES.has(event.type)) return;
        eventQueue = eventQueue.then(async () => {
          await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/events`, {
            method: "POST",
            body: JSON.stringify({ type: event.type, level: event.level ?? "info", category: event.category ?? "lifecycle", message: redactText(event.message), payload: redactEvidenceValue(event.payload) }),
          });
        }).catch(() => {});
      },
    });
    await eventQueue;
    if (controller.signal.aborted) throw new Error("Worker crawl stopped after cancellation or lost coordination.");
    const level2 = target.evidence?.analysis?.level2;
    if (level2?.enabled && report.completionStatus !== "RUN_BLOCKED") {
      const enrichment = await runConfiguredEnrichment({ report, outputDir: localDir, config: level2 });
      await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/events`, {
        method: "POST",
        body: JSON.stringify({ type: "analysis.completed", level: enrichment.status === "failed" ? "warn" : "info",
          category: "analysis", message: `Level 2 ${enrichment.status}: ${enrichment.message}`,
          payload: { status: enrichment.status, advisoryOnly: true, enrichedCount: enrichment.enrichedCount } }),
      });
    }
    await uploadArtifacts(connection, job, session, localDir, renderJsonReport(report));
    await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/complete`, {
      method: "POST", body: JSON.stringify({ state: report.completionStatus === "COMPLETED" ? "completed" : "failed",
        ...(report.completionStatus === "COMPLETED" ? {} : { reason: redactText(report.completionReason ?? report.completionStatus) }) }),
    });
    completed = report.completionStatus === "COMPLETED";
  } catch (error) {
    const reason = redactText(error instanceof Error ? error.message : String(error));
    try {
      const status = await workerRequest<{ state: string }>(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/status`);
      if (["running", "cancelling"].includes(status.state)) {
        await workerRequest(connection, `/api/worker-jobs/${encodeURIComponent(job.id)}/complete`, {
          method: "POST", body: JSON.stringify({ state: status.state === "cancelling" ? "cancelled" : "failed", reason }),
        });
      }
    } catch {
      // A lost server retains the job as unknown/interrupted; no replay is attempted.
    }
    throw error;
  } finally {
    clearInterval(timer);
    controller.abort();
    if (completed) await rm(localDir, { recursive: true, force: true });
    else process.stderr.write(`Worker evidence retained at ${localDir}\n`);
  }
}
