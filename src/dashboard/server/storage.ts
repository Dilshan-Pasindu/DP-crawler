import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type {
  BaselineRecord,
  ComparisonRecord,
  CrawlSessionRecord,
  DashboardEventEnvelope,
  FindingTriageStatus,
  InputRequest,
  NotificationRecord,
  ProjectRecord,
  ReportRecord,
  WorkerJobRecord,
  WorkerRecord,
} from "../shared/types.js";

export class DashboardStorage {
  readonly rootDir: string;
  readonly runsOutputDir: string;
  private initialized = false;

  constructor(rootDir = process.env.DPCRAWL_DASHBOARD_DATA_DIR ?? path.resolve(".dpcrawl-dashboard")) {
    this.rootDir = path.resolve(rootDir);
    this.runsOutputDir = path.join(this.rootDir, "runs");
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await mkdir(this.rootDir, { recursive: true });
    await mkdir(this.runsOutputDir, { recursive: true });
    await mkdir(path.join(this.rootDir, "sessions"), { recursive: true });
    await mkdir(path.join(this.rootDir, "reports"), { recursive: true });
    this.initialized = true;
  }

  private async readJson<T>(fileName: string, fallback: T): Promise<T> {
    await this.init();
    const targetPath = path.join(this.rootDir, fileName);
    try {
      const raw = await readFile(targetPath, "utf8");
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private async writeJson<T>(fileName: string, data: T): Promise<void> {
    await this.init();
    const targetPath = path.join(this.rootDir, fileName);
    const temporaryPath = `${targetPath}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await rename(temporaryPath, targetPath);
  }

  async listProjects(): Promise<ProjectRecord[]> {
    return this.readJson<ProjectRecord[]>("projects.json", []);
  }

  async saveProjects(projects: readonly ProjectRecord[]): Promise<void> {
    await this.writeJson("projects.json", projects);
  }

  async listSessions(): Promise<CrawlSessionRecord[]> {
    return this.readJson<CrawlSessionRecord[]>("sessions.json", []);
  }

  async saveSessions(sessions: readonly CrawlSessionRecord[]): Promise<void> {
    await this.writeJson("sessions.json", sessions);
  }

  async appendSessionEvent(sessionId: string, event: DashboardEventEnvelope): Promise<void> {
    await this.init();
    const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const sessionDir = path.join(this.rootDir, "sessions", safeId);
    await mkdir(sessionDir, { recursive: true });
    await appendFile(path.join(sessionDir, "events.jsonl"), `${JSON.stringify(event)}\n`, "utf8");
  }

  async loadSessionEvents(sessionId: string, sinceSeq = 0): Promise<DashboardEventEnvelope[]> {
    await this.init();
    const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const eventsPath = path.join(this.rootDir, "sessions", safeId, "events.jsonl");
    try {
      const raw = await readFile(eventsPath, "utf8");
      return raw
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as DashboardEventEnvelope)
        .filter((evt) => evt.seq > sinceSeq);
    } catch {
      return [];
    }
  }

  async getFindingTriageMap(): Promise<Record<string, FindingTriageStatus>> {
    return this.readJson<Record<string, FindingTriageStatus>>("finding-triage.json", {});
  }

  async setFindingTriage(findingId: string, status: FindingTriageStatus): Promise<void> {
    const map = await this.getFindingTriageMap();
    map[findingId] = status;
    await this.writeJson("finding-triage.json", map);
  }

  async listReports(): Promise<ReportRecord[]> {
    return this.readJson<ReportRecord[]>("reports.json", []);
  }

  async saveReports(reports: readonly ReportRecord[]): Promise<void> {
    await this.writeJson("reports.json", reports);
  }

  async listBaselines(): Promise<BaselineRecord[]> {
    return this.readJson<BaselineRecord[]>("baselines.json", []);
  }

  async saveBaselines(baselines: readonly BaselineRecord[]): Promise<void> {
    await this.writeJson("baselines.json", baselines);
  }

  async listComparisons(): Promise<ComparisonRecord[]> {
    return this.readJson<ComparisonRecord[]>("comparisons.json", []);
  }

  async saveComparisons(comparisons: readonly ComparisonRecord[]): Promise<void> {
    await this.writeJson("comparisons.json", comparisons);
  }

  async listNotifications(): Promise<NotificationRecord[]> {
    return this.readJson<NotificationRecord[]>("notifications.json", []);
  }

  async saveNotifications(notifications: readonly NotificationRecord[]): Promise<void> {
    await this.writeJson("notifications.json", notifications);
  }

  async addNotification(notification: NotificationRecord): Promise<void> {
    const all = await this.listNotifications();
    const updated = [notification, ...all].slice(0, 200);
    await this.saveNotifications(updated);
  }

  // --- Input Requests ---
  async saveInputRequest(request: InputRequest): Promise<void> {
    await this.init();
    const safeId = request.sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const sessionDir = path.join(this.rootDir, "sessions", safeId);
    await mkdir(sessionDir, { recursive: true });
    const requestsPath = path.join(sessionDir, "input-requests.json");
    let requests: InputRequest[] = [];
    try {
      const raw = await readFile(requestsPath, "utf8");
      requests = JSON.parse(raw) as InputRequest[];
    } catch {
      // File doesn't exist yet
    }
    const idx = requests.findIndex((r) => r.requestId === request.requestId);
    if (idx >= 0) {
      requests[idx] = request;
    } else {
      requests.push(request);
    }
    const temporaryPath = `${requestsPath}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(requests, null, 2)}\n`, "utf8");
    await rename(temporaryPath, requestsPath);
  }

  async loadInputRequests(sessionId: string): Promise<InputRequest[]> {
    await this.init();
    const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const requestsPath = path.join(this.rootDir, "sessions", safeId, "input-requests.json");
    try {
      const raw = await readFile(requestsPath, "utf8");
      return JSON.parse(raw) as InputRequest[];
    } catch {
      return [];
    }
  }

  // --- Workers & Jobs ---
  async listWorkers(): Promise<WorkerRecord[]> {
    return this.readJson<WorkerRecord[]>("workers.json", []);
  }

  async saveWorkers(workers: readonly WorkerRecord[]): Promise<void> {
    await this.writeJson("workers.json", workers);
  }

  async getWorkerTokenHashes(): Promise<Record<string, string>> {
    return this.readJson<Record<string, string>>("worker-tokens.json", {});
  }

  async saveWorkerTokenHashes(hashes: Record<string, string>): Promise<void> {
    await this.writeJson("worker-tokens.json", hashes);
  }

  async listWorkerJobs(): Promise<WorkerJobRecord[]> {
    return this.readJson<WorkerJobRecord[]>("worker-jobs.json", []);
  }

  async saveWorkerJobs(jobs: readonly WorkerJobRecord[]): Promise<void> {
    await this.writeJson("worker-jobs.json", jobs);
  }
}
