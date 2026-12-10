import http from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";
import { CrawlPresetInputSchema } from "../../src/dashboard/shared/schemas.js";
import { executeAssignedJob } from "../../src/dashboard/worker/execute-job.js";
import { loadRunEvidence } from "../../src/evidence/store.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("runs an assigned crawl on the worker and verifies uploaded report and evidence", async () => {
  const target = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end('<!doctype html><html><body><main><h1>Worker fixture</h1><button id="inspect">Inspect</button></main><script>document.querySelector("button").onclick=()=>{document.querySelector("button").textContent="Inspected"}</script></body></html>');
  });
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const targetAddress = target.address();
  if (!targetAddress || typeof targetAddress === "string") throw new Error("Target fixture did not bind.");
  const targetUrl = `http://127.0.0.1:${targetAddress.port}/`;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dpcrawl-worker-e2e-"));
  tempDirs.push(dataDir);
  const server = await createDashboardServer({ dataDir });
  try {
    const apiAddress = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const now = new Date().toISOString();
    const preset = { ...CrawlPresetInputSchema.parse({
      name: "Worker smoke", target: { platform: "web", adapter: "cdp", entryPoint: targetUrl },
      scope: { maxInteractions: 1, maxDepth: 1, maxRunMinutes: 1 },
      capture: { showLiveBrowser: false, enableInteractiveInput: false, level2Analysis: true,
        level2Provider: "deterministic" },
      safety: { testEnvironmentConfirmed: true },
    }), id: "preset_worker", updatedAt: now };
    await server.storage.saveProjects([{
      id: "project_worker", name: "Worker fixture", description: "", platform: "web", adapter: "cdp",
      entryPoint: targetUrl, environment: "test", createdAt: now, updatedAt: now, presets: [preset],
    }]);
    const registered = await server.app.inject({ method: "POST", url: "/api/workers/register", payload: {
      name: "fixture-worker", os: process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux",
      osVersion: "test", arch: process.arch, workerVersion: "test", adapters: ["cdp"], capabilities: {},
    } });
    expect(registered.statusCode).toBe(201);
    const { worker, token } = registered.json().data;
    const queued = await server.app.inject({ method: "POST", url: "/api/worker-jobs", payload: {
      projectId: "project_worker", presetId: preset.id, requiredAdapter: "cdp", requiredCapabilities: [],
    } });
    expect(queued.statusCode).toBe(201);
    const assigned = await server.app.inject({ method: "POST", url: `/api/worker-jobs/${worker.id}/poll`,
      headers: { authorization: `Bearer ${token}` } });
    expect(assigned.statusCode).toBe(200);
    const { job, session } = assigned.json().data;
    expect(job.state).toBe("running");
    await executeAssignedJob({ serverUrl: apiAddress, workerId: worker.id, token }, job, session);

    const finalJob = (await server.storage.listWorkerJobs()).find((item) => item.id === job.id);
    const finalSession = (await server.storage.listSessions()).find((item) => item.id === session.id);
    expect(finalJob?.state).toBe("completed");
    expect(finalSession?.state).toBe("completed");
    expect(finalSession?.kpis.actionsExecuted).toBeGreaterThan(0);
    const report = JSON.parse(await readFile(path.join(finalSession!.outputDir, "report.json"), "utf8"));
    expect(report.targetId).toBe("project_worker");
    const level2 = JSON.parse(await readFile(path.join(finalSession!.outputDir, "report.enrichment-status.json"), "utf8"));
    expect(level2.advisoryOnly).toBe(true);
    expect(["completed", "skipped"]).toContain(level2.status);
    const evidence = await loadRunEvidence(finalSession!.outputDir);
    expect(evidence.manifest.runId).toBe(session.runId);
    expect(evidence.actions.length).toBeGreaterThan(0);
    expect(evidence.screenshots.length).toBeGreaterThan(0);
    const image = await server.app.inject({ method: "GET", url: `/api/evidence/${evidence.screenshots[0]!.evidenceId}/content` });
    expect(image.statusCode).toBe(200);
    expect(image.headers["content-type"]).toMatch(/^image\//);
    expect(report.evidenceReferences.some((reference: string) => reference.startsWith(finalSession!.outputDir))).toBe(true);
  } finally {
    await server.app.close();
    await new Promise<void>((resolve) => target.close(() => resolve()));
  }
}, 30_000);
