import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

const tempDirs: string[] = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-worker-test-"));
  tempDirs.push(dir);
  return dir;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    const { app } = await createDashboardServer({ dataDir: createTempDir() });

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

    // 1. Wrong OS / adapter stays queued
    const winJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
        requiredOs: "win32",
        requiredAdapter: "windows-uia",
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
        requiredOs: "darwin",
        requiredAdapter: "cdp",
        requiredCapabilities: ["accessibilityTree"],
      },
    });
    expect(unverifiedCapJob.statusCode).toBe(201);
    expect(unverifiedCapJob.json().data.state).toBe("queued");
    expect(unverifiedCapJob.json().data.assignedWorkerId).toBeUndefined();

    // 4. Compatible job is assigned, polled -> running, and completed -> completed
    const compatibleJob = await app.inject({
      method: "POST",
      url: "/api/worker-jobs",
      payload: {
        projectId: "proj-1",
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
    expect(complete.statusCode).toBe(200);
    expect(complete.json().data.state).toBe("completed");

    await app.close();
  });

  it("marks expired workers offline and active jobs unknown after heartbeat timeout", async () => {
    const { app } = await createDashboardServer({
      dataDir: createTempDir(),
      workerHeartbeatTimeoutMs: 25,
    });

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

    // Wait past workerHeartbeatTimeoutMs (25ms)
    await sleep(50);

    const workersRes = await app.inject({ method: "GET", url: "/api/workers" });
    expect(workersRes.statusCode).toBe(200);
    const updatedWorker = workersRes.json().data.items.find((w: any) => w.id === worker.id);
    expect(updatedWorker.state).toBe("offline");

    const jobsRes = await app.inject({ method: "GET", url: "/api/worker-jobs" });
    expect(jobsRes.statusCode).toBe(200);
    const updatedJob = jobsRes.json().data.items.find((j: any) => j.id === jobId);
    expect(updatedJob.state).toBe("unknown");

    await app.close();
  });
});
