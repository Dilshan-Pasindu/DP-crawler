import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";
import type { CrawlSessionRecord, InputRequest } from "../../src/dashboard/shared/types.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

it("reconciles a crashed run and orphaned input without replaying an action", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dpcrawl-recovery-"));
  tempDirs.push(dataDir);
  const outputDir = path.join(dataDir, "runs", "sess_crashed");
  const evidenceDir = path.join(outputDir, "run_crashed", "evidence");
  await mkdir(evidenceDir, { recursive: true });
  await mkdir(path.join(dataDir, "sessions", "sess_crashed"), { recursive: true });
  const session = {
    id: "sess_crashed", runId: "run_crashed", state: "running", outputDir,
    startedAt: "2026-01-01T00:00:00.000Z", limitations: [],
  } as unknown as CrawlSessionRecord;
  const request = {
    requestId: "req_1", sessionId: session.id, status: "pending",
    elementKey: "login", gateType: "login", prompt: "Sign in", fields: [],
    timeoutMs: 300000, allowSkip: true, createdAt: "2026-01-01T00:00:00.000Z",
  } as InputRequest;
  await writeFile(path.join(dataDir, "sessions.json"), JSON.stringify([session]));
  await writeFile(path.join(dataDir, "sessions", session.id, "input-requests.json"), JSON.stringify([request]));
  await writeFile(path.join(evidenceDir, "actions.jsonl"),
    `${JSON.stringify({ actionId: "action_1", dispatchState: "not-dispatched" })}\n` +
    `${JSON.stringify({ actionId: "action_1", dispatchState: "uncertain" })}\n` +
    `${JSON.stringify({ actionId: "action_1", dispatchState: "dispatched" })}\n` +
    '{"actionId":"partial"');

  const server = await createDashboardServer({ dataDir });
  try {
    const recovered = (await server.storage.listSessions())[0]!;
    expect(recovered.state).toBe("interrupted");
    expect(recovered.failureReason).toContain("action_1: uncertain");
    expect(recovered.failureReason).toContain("No action was replayed");
    expect((await server.storage.loadInputRequests(session.id))[0]?.status).toBe("cancelled");
    const response = await server.app.inject({ method: "GET", url: "/api/crawls?state=interrupted" });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.items[0].id).toBe(session.id);
    expect(await readFile(path.join(evidenceDir, "actions.jsonl"), "utf8")).toContain('"dispatchState":"uncertain"');
  } finally {
    await server.app.close();
  }

  const restarted = await createDashboardServer({ dataDir });
  try {
    expect((await restarted.storage.listSessions())[0]?.state).toBe("interrupted");
    expect((await restarted.storage.loadInputRequests(session.id))[0]?.status).toBe("cancelled");
  } finally {
    await restarted.app.close();
  }
});

it("marks a queued run interrupted when the process stopped before evidence opened", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dpcrawl-queued-recovery-"));
  tempDirs.push(dataDir);
  const session = {
    id: "sess_queued", runId: "run_queued", state: "queued",
    outputDir: path.join(dataDir, "runs", "sess_queued"), limitations: [],
  } as unknown as CrawlSessionRecord;
  await writeFile(path.join(dataDir, "sessions.json"), JSON.stringify([session]));
  const server = await createDashboardServer({ dataDir });
  try {
    const recovered = (await server.storage.listSessions())[0]!;
    expect(recovered.state).toBe("interrupted");
    expect(recovered.failureReason).toContain("No action dispatch checkpoint was found");
  } finally {
    await server.app.close();
  }
});
