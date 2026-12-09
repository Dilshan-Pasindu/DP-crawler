import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  AdapterKind,
  WorkerCapabilityReport,
  WorkerJobRecord,
  WorkerRecord,
} from "../shared/types.js";
import type { DashboardStorage } from "./storage.js";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class WorkerManager {
  readonly heartbeatTimeoutMs: number;

  constructor(
    private readonly storage: DashboardStorage,
    options?: { readonly heartbeatTimeoutMs?: number }
  ) {
    this.heartbeatTimeoutMs = options?.heartbeatTimeoutMs ?? 30_000;
  }

  async registerWorker(input: {
    readonly name: string;
    readonly os: "darwin" | "win32" | "linux";
    readonly osVersion: string;
    readonly arch: string;
    readonly workerVersion: string;
    readonly adapters: readonly AdapterKind[];
    readonly capabilities: Record<string, WorkerCapabilityReport>;
  }): Promise<{ readonly worker: WorkerRecord; readonly token: string }> {
    const now = new Date().toISOString();
    const id = `wrk_${randomUUID().slice(0, 10)}`;
    const token = `wrk_tok_${randomBytes(24).toString("hex")}`;

    const worker: WorkerRecord = {
      id,
      name: input.name,
      os: input.os,
      osVersion: input.osVersion,
      arch: input.arch,
      workerVersion: input.workerVersion,
      adapters: [...input.adapters],
      capabilities: { ...input.capabilities },
      state: "idle",
      registeredAt: now,
      lastSeenAt: now,
      revoked: false,
    };

    const [workers, tokenHashes] = await Promise.all([
      this.storage.listWorkers(),
      this.storage.getWorkerTokenHashes(),
    ]);

    tokenHashes[id] = hashToken(token);
    await Promise.all([
      this.storage.saveWorkers([worker, ...workers]),
      this.storage.saveWorkerTokenHashes(tokenHashes),
    ]);

    return { worker, token };
  }

  async authenticateWorker(workerId: string, bearerHeader?: string): Promise<boolean> {
    if (!bearerHeader || !bearerHeader.startsWith("Bearer ")) return false;
    const rawToken = bearerHeader.slice("Bearer ".length).trim();
    if (!rawToken) return false;

    const [workers, tokenHashes] = await Promise.all([
      this.storage.listWorkers(),
      this.storage.getWorkerTokenHashes(),
    ]);
    const worker = workers.find((w) => w.id === workerId);
    if (!worker || worker.revoked) return false;

    const expectedHash = tokenHashes[workerId];
    if (!expectedHash) return false;
    const actualHash = hashToken(rawToken);
    return timingSafeEqual(Buffer.from(expectedHash, "hex"), Buffer.from(actualHash, "hex"));
  }

  async reconcileHeartbeats(nowMs = Date.now()): Promise<WorkerRecord[]> {
    const [workers, jobs] = await Promise.all([
      this.storage.listWorkers(),
      this.storage.listWorkerJobs(),
    ]);

    let workersChanged = false;
    let jobsChanged = false;

    const updatedWorkers = workers.map((w) => {
      if (w.revoked || w.state === "offline" || w.state === "disabled") return w;
      const lastSeen = Date.parse(w.lastSeenAt);
      if (Number.isFinite(lastSeen) && nowMs - lastSeen > this.heartbeatTimeoutMs) {
        workersChanged = true;
        if (w.activeJobId) {
          const jIdx = jobs.findIndex((j) => j.id === w.activeJobId);
          if (jIdx >= 0 && ["assigned", "starting", "running"].includes(jobs[jIdx]!.state)) {
            jobs[jIdx] = {
              ...jobs[jIdx]!,
              state: "unknown",
              finishedAt: new Date(nowMs).toISOString(),
              reason: `Worker "${w.name}" heartbeat expired; execution outcome unknown.`,
            };
            jobsChanged = true;
          }
        }
        return {
          ...w,
          state: "offline" as const,
          activeJobId: undefined,
        };
      }
      return w;
    });

    if (workersChanged) await this.storage.saveWorkers(updatedWorkers);
    if (jobsChanged) await this.storage.saveWorkerJobs(jobs);
    return updatedWorkers;
  }

  async heartbeat(
    workerId: string,
    payload: {
      readonly state: "online" | "idle" | "busy" | "degraded";
      readonly activeJobId?: string;
      readonly capabilities?: Record<string, WorkerCapabilityReport>;
    }
  ): Promise<WorkerRecord | null> {
    const workers = await this.storage.listWorkers();
    const idx = workers.findIndex((w) => w.id === workerId);
    if (idx < 0) return null;
    const prev = workers[idx]!;
    if (prev.revoked) return null;

    const updated: WorkerRecord = {
      ...prev,
      state: payload.state,
      lastSeenAt: new Date().toISOString(),
      ...(payload.activeJobId !== undefined ? { activeJobId: payload.activeJobId } : {}),
      ...(payload.capabilities !== undefined ? { capabilities: payload.capabilities } : {}),
    };
    workers[idx] = updated;
    await this.storage.saveWorkers(workers);
    return updated;
  }

  async revokeWorker(workerId: string): Promise<WorkerRecord | null> {
    const [workers, tokenHashes] = await Promise.all([
      this.storage.listWorkers(),
      this.storage.getWorkerTokenHashes(),
    ]);
    const idx = workers.findIndex((w) => w.id === workerId);
    if (idx < 0) return null;

    const updated: WorkerRecord = {
      ...workers[idx]!,
      revoked: true,
      state: "disabled",
    };
    workers[idx] = updated;
    delete tokenHashes[workerId];
    await Promise.all([
      this.storage.saveWorkers(workers),
      this.storage.saveWorkerTokenHashes(tokenHashes),
    ]);
    return updated;
  }

  isWorkerCompatible(worker: WorkerRecord, job: Pick<WorkerJobRecord, "requiredOs" | "requiredAdapter" | "requiredCapabilities">): {
    readonly compatible: boolean;
    readonly reason?: string;
  } {
    if (worker.revoked) return { compatible: false, reason: "Worker credentials revoked." };
    if (!["online", "idle"].includes(worker.state)) {
      return { compatible: false, reason: `Worker state is "${worker.state}".` };
    }
    if (job.requiredOs && worker.os !== job.requiredOs) {
      return { compatible: false, reason: `Requires OS "${job.requiredOs}", worker is "${worker.os}".` };
    }
    if (!worker.adapters.includes(job.requiredAdapter)) {
      return { compatible: false, reason: `Missing required adapter "${job.requiredAdapter}".` };
    }
    for (const cap of job.requiredCapabilities) {
      const entry = worker.capabilities[cap];
      if (!entry || entry.status !== "supported") {
        return {
          compatible: false,
          reason: `Capability "${cap}" is ${entry?.status ?? "missing"} (must be verified supported).`,
        };
      }
    }
    return { compatible: true };
  }

  async enqueueJob(input: {
    readonly projectId: string;
    readonly sessionId?: string;
    readonly requiredOs?: "darwin" | "win32" | "linux";
    readonly requiredAdapter: AdapterKind;
    readonly requiredCapabilities: readonly string[];
  }): Promise<WorkerJobRecord> {
    const workers = await this.reconcileHeartbeats();
    const now = new Date().toISOString();
    const jobId = `job_${randomUUID().slice(0, 10)}`;

    const compatibleWorker = workers.find(
      (w) =>
        this.isWorkerCompatible(w, {
          ...(input.requiredOs !== undefined ? { requiredOs: input.requiredOs } : {}),
          requiredAdapter: input.requiredAdapter,
          requiredCapabilities: input.requiredCapabilities,
        }).compatible
    );

    const job: WorkerJobRecord = compatibleWorker
      ? {
          id: jobId,
          projectId: input.projectId,
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.requiredOs ? { requiredOs: input.requiredOs } : {}),
          requiredAdapter: input.requiredAdapter,
          requiredCapabilities: [...input.requiredCapabilities],
          assignedWorkerId: compatibleWorker.id,
          state: "assigned",
          createdAt: now,
          assignedAt: now,
        }
      : {
          id: jobId,
          projectId: input.projectId,
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.requiredOs ? { requiredOs: input.requiredOs } : {}),
          requiredAdapter: input.requiredAdapter,
          requiredCapabilities: [...input.requiredCapabilities],
          state: "queued",
          createdAt: now,
          reason: `No compatible online worker found for ${input.requiredOs ?? "any OS"} / ${input.requiredAdapter}.`,
        };

    const jobs = await this.storage.listWorkerJobs();
    await this.storage.saveWorkerJobs([job, ...jobs]);

    if (compatibleWorker) {
      const wIdx = workers.findIndex((w) => w.id === compatibleWorker.id);
      if (wIdx >= 0) {
        workers[wIdx] = { ...workers[wIdx]!, state: "busy", activeJobId: job.id };
        await this.storage.saveWorkers(workers);
      }
    }

    return job;
  }

  async pollAssignedJob(workerId: string): Promise<WorkerJobRecord | null> {
    const jobs = await this.storage.listWorkerJobs();
    const idx = jobs.findIndex((j) => j.assignedWorkerId === workerId && j.state === "assigned");
    if (idx < 0) return null;

    const updated: WorkerJobRecord = {
      ...jobs[idx]!,
      state: "running",
    };
    jobs[idx] = updated;
    await this.storage.saveWorkerJobs(jobs);
    return updated;
  }

  async completeJob(
    jobId: string,
    workerId: string,
    result: { readonly state: "completed" | "failed" | "cancelled"; readonly reason?: string }
  ): Promise<WorkerJobRecord | null> {
    const [jobs, workers] = await Promise.all([
      this.storage.listWorkerJobs(),
      this.storage.listWorkers(),
    ]);
    const idx = jobs.findIndex((j) => j.id === jobId && j.assignedWorkerId === workerId);
    if (idx < 0) return null;

    const updated: WorkerJobRecord = {
      ...jobs[idx]!,
      state: result.state,
      finishedAt: new Date().toISOString(),
      ...(result.reason !== undefined ? { reason: result.reason } : {}),
    };
    jobs[idx] = updated;
    await this.storage.saveWorkerJobs(jobs);

    const wIdx = workers.findIndex((w) => w.id === workerId);
    if (wIdx >= 0 && !workers[wIdx]!.revoked) {
      const { activeJobId: _removed, ...rest } = workers[wIdx]!;
      workers[wIdx] = { ...rest, state: "idle", lastSeenAt: new Date().toISOString() };
      await this.storage.saveWorkers(workers);
    }

    return updated;
  }
}
