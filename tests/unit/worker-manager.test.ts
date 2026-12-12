import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";
import { CrawlPresetInputSchema } from "../../src/dashboard/shared/schemas.js";
import type { DashboardStorage } from "../../src/dashboard/server/storage.js";

const tempDirs: string[] = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-worker-test-"));
  tempDirs.push(dir);
  return dir;
}

async function saveWorkerProject(storage: DashboardStorage): Promise<void> {
  const now = new Date().toISOString();
  const preset = { ...CrawlPresetInputSchema.parse({
    name: "Worker smoke", target: { platform: "web", adapter: "cdp", entryPoint: "http://127.0.0.1:3000/" },
    scope: {}, capture: {}, safety: { testEnvironmentConfirmed: true },
  }), id: "preset-1", updatedAt: now };
  await storage.saveProjects([{
    id: "proj-1", name: "Worker fixture", description: "", platform: "web", adapter: "cdp",
    entryPoint: preset.target.entryPoint, environment: "test", createdAt: now, updatedAt: now, presets: [preset],
  }]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("Cross-Platform Worker Management", () => {
  it("registers a worker, enforces Bearer auth, and rejects revoked credentials", async () => {
    const { app } = await createDashboardServer({ dataDir: createTempDir() });

    const reg = await app.inject({
      method: "POST",
      url: "/api/workers/register",
      payload: {
        name: "mac-local-1",
        os: "darwin",
        osVersion: "15.2",
        arch: "arm64",
        workerVersion: "1.0.0",
        adapters: ["cdp"],
        capabilities: {
          screenshots: { status: "supported", verifiedAt: new Date().toISOString() },
          click: { status: "supported", verifiedAt: new Date().toISOString() },
        },
      },
    });

    expect(reg.statusCode).toBe(201);
    const regBody = reg.json();
    expect(regBody.success).toBe(true);
    const { worker, token } = regBody.data;
    expect(worker.state).toBe("idle");
    expect(typeof token).toBe("string");
    expect(token.length).toBeGreaterThan(10);

    // Unauthenticated heartbeat fails
    const unauthHeartbeat = await app.inject({
      method: "POST",
      url: `/api/workers/${worker.id}/heartbeat`,
      payload: { state: "idle" },
    });
    expect(unauthHeartbeat.statusCode).toBe(401);

    // Wrong token fails
    const badTokenHeartbeat = await app.inject({
      method: "POST",
      url: `/api/workers/${worker.id}/heartbeat`,
      headers: { authorization: "Bearer invalid-token" },
      payload: { state: "idle" },
    });
    expect(badTokenHeartbeat.statusCode).toBe(401);

    // Valid token succeeds
    const okHeartbeat = await app.inject({
      method: "POST",
      url: `/api/workers/${worker.id}/heartbeat`,
      headers: { authorization: `Bearer ${token}` },
      payload: { state: "idle" },
    });
    expect(okHeartbeat.statusCode).toBe(200);
    expect(okHeartbeat.json().data.state).toBe("idle");

    // Revoke worker
    const revoke = await app.inject({
      method: "POST",
      url: `/api/workers/${worker.id}/revoke`,
    });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json().data.revoked).toBe(true);
    expect(revoke.json().data.state).toBe("disabled");

    // Subsequent heartbeat and poll are rejected with 401
    const revokedHeartbeat = await app.inject({
      method: "POST",
      url: `/api/workers/${worker.id}/heartbeat`,
      headers: { authorization: `Bearer ${token}` },
      payload: { state: "idle" },
    });
    expect(revokedHeartbeat.statusCode).toBe(401);

    const revokedPoll = await app.inject({
      method: "POST",
      url: `/api/worker-jobs/${worker.id}/poll`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(revokedPoll.statusCode).toBe(401);

    await app.close();
  });

  it("enforces hard OS, adapter, and verified-capability matching when scheduling jobs", async () => {
    const { app, storage } = await createDashboardServer({ dataDir: createTempDir() });
    await saveWorkerProject(storage);

    const reg = await app.inject({
      method: "POST",
      url: "/api/workers/register",
      payload: {
        name: "mac-cdp-worker",
        os: "darwin",
        osVersion: "15.2",
        arch: "arm64",
        workerVersion: "1.0.0",
        adapters: ["cdp"],
        capabilities: {
          screenshots: { status: "supported", verifiedAt: new Date().toISOString() },
          click: { status: "supported", verifiedAt: new Date().toISOString() },
          fillForm: { status: "unsupported", reason: "Not implemented" },
          accessibilityTree: { status: "not_verified", reason: "Not tested yet" },
        },
      },
    });
    expect(reg.statusCode).toBe(201);
    const { worker, token } = reg.json().data;

    const mismatched = await app.inject({ method: "POST", url: "/api/worker-jobs", payload: {
      projectId: "proj-1", presetId: "preset-1", requiredAdapter: "windows-uia", requiredCapabilities: [],
    } });
    expect(mismatched.statusCode).toBe(400);

    // 1. Wrong OS stays queued
    const winJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        presetId: "preset-1",
        requiredOs: "win32",
        requiredAdapter: "cdp",
        requiredCapabilities: ["screenshots"],
      },
    });
    expect(winJob.statusCode).toBe(201);
    expect(winJob.json().data.state).toBe("queued");
    expect(winJob.json().data.assignedWorkerId).toBeUndefined();
    expect(winJob.json().data.reason).toContain("No compatible online worker found");

    // 2. Unsupported capability stays queued
    const unsupportedCapJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        presetId: "preset-1",
        requiredOs: "darwin",
        requiredAdapter: "cdp",
        requiredCapabilities: ["fillForm"],
      },
    });
    expect(unsupportedCapJob.statusCode).toBe(201);
    expect(unsupportedCapJob.json().data.state).toBe("queued");
    expect(unsupportedCapJob.json().data.assignedWorkerId).toBeUndefined();

    // 3. not_verified capability stays queued
    const unverifiedCapJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        presetId: "preset-1",
        requiredOs: "darwin",
        requiredAdapter: "cdp",
        requiredCapabilities: ["accessibilityTree"],
      },
    });
    expect(unverifiedCapJob.statusCode).toBe(201);
    expect(unverifiedCapJob.json().data.state).toBe("queued");
    expect(unverifiedCapJob.json().data.assignedWorkerId).toBeUndefined();

    // 4. Compatible job runs, but fake completion without evidence is rejected.
    const compatibleJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        presetId: "preset-1",
        requiredOs: "darwin",
        requiredAdapter: "cdp",
        requiredCapabilities: ["screenshots", "click"],
      },
    });
    expect(compatibleJob.statusCode).toBe(201);
    const job = compatibleJob.json().data;
    expect(job.state).toBe("assigned");
    expect(job.assignedWorkerId).toBe(worker.id);

    const poll = await app.inject({
      method: "POST",
      url: `/api/worker-jobs/${worker.id}/poll`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(poll.statusCode).toBe(200);
    expect(poll.json().data.job.id).toBe(job.id);
    expect(poll.json().data.job.state).toBe("running");

    const complete = await app.inject({
      method: "POST",
      url: `/api/worker-jobs/${job.id}/complete`,
      headers: {
        authorization: `Bearer ${token}`,
        "x-worker-id": worker.id,
      },
      payload: { state: "completed" },
    });
    expect(complete.statusCode).toBe(409);
    expect(complete.json().error.code).toBe("EVIDENCE_NOT_VERIFIED");
    const failed = await app.inject({
      method: "POST", url: `/api/worker-jobs/${job.id}/complete`,
      headers: { authorization: `Bearer ${token}`, "x-worker-id": worker.id },
      payload: { state: "failed", reason: "Worker could not produce verified evidence." },
    });
    expect(failed.statusCode).toBe(200);
    expect(failed.json().data.state).toBe("failed");

    await app.close();
  });

  it("marks expired workers offline and active jobs unknown after heartbeat timeout", async () => {
    const { app, storage, workerManager } = await createDashboardServer({
      dataDir: createTempDir(),
    });
    await saveWorkerProject(storage);

    const reg = await app.inject({
      method: "POST",
      url: "/api/workers/register",
      payload: {
        name: "ephemeral-worker",
        os: "darwin",
        osVersion: "15.2",
        arch: "arm64",
        workerVersion: "1.0.0",
        adapters: ["cdp"],
        capabilities: {
          screenshots: { status: "supported" },
        },
      },
    });
    expect(reg.statusCode).toBe(201);
    const { worker, token } = reg.json().data;

    const enqueue = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        presetId: "preset-1",
        requiredOs: "darwin",
        requiredAdapter: "cdp",
        requiredCapabilities: ["screenshots"],
      },
    });
    expect(enqueue.statusCode).toBe(201);
    const jobId = enqueue.json().data.id;

    const poll = await app.inject({
      method: "POST",
      url: `/api/worker-jobs/${worker.id}/poll`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(poll.statusCode).toBe(200);
    expect(poll.json().data.job.state).toBe("running");

    const lastSeen = (await storage.listWorkers()).find((item) => item.id === worker.id)!.lastSeenAt;
    await workerManager.reconcileHeartbeats(Date.parse(lastSeen) + workerManager.heartbeatTimeoutMs + 1);

    const workersRes = await app.inject({ method: "GET", url: "/api/workers" });
    expect(workersRes.statusCode).toBe(200);
    const updatedWorker = workersRes.json().data.items.find((w: any) => w.id === worker.id);
    expect(updatedWorker.state).toBe("offline");

    const jobsRes = await app.inject({ method: "GET", url: "/api/worker-jobs" });
    expect(jobsRes.statusCode).toBe(200);
    const updatedJob = jobsRes.json().data.items.find((j: any) => j.id === jobId);
    expect(updatedJob.state).toBe("unknown");
    const interrupted = (await storage.listSessions()).find((session) => session.id === updatedJob.sessionId);
    expect(interrupted?.state).toBe("interrupted");
    expect(interrupted?.failureReason).toContain("outcome unknown");

    await app.close();
  });

  it("keeps an unassigned remote crawl queued across dashboard restart", async () => {
    const dataDir = createTempDir();
    const first = await createDashboardServer({ dataDir });
    await saveWorkerProject(first.storage);
    const queued = await first.app.inject({ method: "POST", url: "/api/worker-jobs", payload: {
      projectId: "proj-1", presetId: "preset-1", requiredAdapter: "cdp", requiredCapabilities: [],
    } });
    expect(queued.statusCode).toBe(201);
    const jobId = queued.json().data.id;
    const sessionId = queued.json().data.sessionId;
    await first.app.close();

    const second = await createDashboardServer({ dataDir });
    try {
      expect((await second.storage.listWorkerJobs()).find((job) => job.id === jobId)?.state).toBe("queued");
      expect((await second.storage.listSessions()).find((session) => session.id === sessionId)?.state).toBe("queued");
      const registered = await second.app.inject({ method: "POST", url: "/api/workers/register", payload: {
        name: "late-worker", os: "darwin", osVersion: "test", arch: "arm64", workerVersion: "test",
        adapters: ["cdp"], capabilities: {},
      } });
      const { worker, token } = registered.json().data;
      const poll = await second.app.inject({ method: "POST", url: `/api/worker-jobs/${worker.id}/poll`,
        headers: { authorization: `Bearer ${token}` } });
      expect(poll.json().data.job.id).toBe(jobId);
      expect(poll.json().data.session.state).toBe("running");
      expect((await second.storage.listSessions()).find((session) => session.id === sessionId)?.state).toBe("running");
    } finally {
      await second.app.close();
    }
  });

  it("sends cancellation to a running worker and rejects a late completion claim", async () => {
    const { app, storage } = await createDashboardServer({ dataDir: createTempDir() });
    await saveWorkerProject(storage);
    try {
      const registered = await app.inject({ method: "POST", url: "/api/workers/register", payload: {
        name: "cancellable-worker", os: "darwin", osVersion: "test", arch: "arm64", workerVersion: "test",
        adapters: ["cdp"], capabilities: {},
      } });
      const { worker, token } = registered.json().data;
      const enqueued = await app.inject({ method: "POST", url: "/api/worker-jobs", payload: {
        projectId: "proj-1", presetId: "preset-1", requiredAdapter: "cdp", requiredCapabilities: [],
      } });
      const { id: jobId, sessionId } = enqueued.json().data;
      await app.inject({ method: "POST", url: `/api/worker-jobs/${worker.id}/poll`,
        headers: { authorization: `Bearer ${token}` } });
      const cancelled = await app.inject({ method: "POST", url: `/api/crawls/${sessionId}/cancel` });
      expect(cancelled.json().data.state).toBe("cancelling");
      const auth = { authorization: `Bearer ${token}`, "x-worker-id": worker.id };
      const status = await app.inject({ method: "GET", url: `/api/worker-jobs/${jobId}/status`, headers: auth });
      expect(status.json().data.state).toBe("cancelling");
      const late = await app.inject({ method: "POST", url: `/api/worker-jobs/${jobId}/complete`,
        headers: auth, payload: { state: "completed" } });
      expect(late.statusCode).toBe(409);
      const acknowledged = await app.inject({ method: "POST", url: `/api/worker-jobs/${jobId}/complete`,
        headers: auth, payload: { state: "cancelled", reason: "Stopped on operator request" } });
      expect(acknowledged.statusCode).toBe(200);
      expect((await storage.listSessions()).find((session) => session.id === sessionId)?.state).toBe("cancelled");
    } finally {
      await app.close();
    }
  });

  it("relays a worker input request without persisting submitted values", async () => {
    const { app, storage } = await createDashboardServer({ dataDir: createTempDir() });
    await saveWorkerProject(storage);
    try {
      const registered = await app.inject({ method: "POST", url: "/api/workers/register", payload: {
        name: "input-worker", os: "darwin", osVersion: "test", arch: "arm64", workerVersion: "test",
        adapters: ["cdp"], capabilities: {},
      } });
      const { worker, token } = registered.json().data;
      const enqueued = await app.inject({ method: "POST", url: "/api/worker-jobs", payload: {
        projectId: "proj-1", presetId: "preset-1", requiredAdapter: "cdp", requiredCapabilities: [],
      } });
      const { id: jobId, sessionId } = enqueued.json().data;
      await app.inject({ method: "POST", url: `/api/worker-jobs/${worker.id}/poll`,
        headers: { authorization: `Bearer ${token}` } });
      const pendingResponse = app.inject({ method: "POST", url: `/api/worker-jobs/${jobId}/input`,
        headers: { authorization: `Bearer ${token}`, "x-worker-id": worker.id },
        payload: { requestId: "req_worker", sessionId, elementKey: "login", gateType: "login",
          prompt: "Enter password", fields: [{ name: "password", label: "Password", type: "password", required: true, sensitive: true }],
          timeoutMs: 300000, allowSkip: true, createdAt: new Date().toISOString() },
      });
      await expect.poll(async () => (await storage.loadInputRequests(sessionId))[0]?.status).toBe("pending");
      const submitted = await app.inject({ method: "POST", url: `/api/crawls/${sessionId}/input-requests/req_worker/respond`,
        payload: { values: { password: "fixture-secret" } } });
      expect(submitted.statusCode).toBe(200);
      const response = await pendingResponse;
      expect(response.statusCode).toBe(200);
      expect(response.json().data.values.password).toBe("fixture-secret");
      expect(JSON.stringify(await storage.loadInputRequests(sessionId))).not.toContain("fixture-secret");
    } finally {
      await app.close();
    }
  });
});
