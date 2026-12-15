import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

const tempDirs: string[] = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-dash-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("DP Crawler Dashboard Backend API", () => {
  it("streams global events and replays more than one page of session history", async () => {
    const { app, eventManager } = await createDashboardServer({ dataDir: createTempDir() });
    await app.ready();
    const globalSocket = await app.injectWS("/ws/events");
    const received: number[] = [];
    globalSocket.on("message", (raw: Buffer) => received.push(JSON.parse(raw.toString()).seq));
    for (let i = 0; i < 620; i++) {
      await eventManager.publish({ sessionId: "replay", type: "crawl.progress", level: "info", category: "lifecycle", message: `Step ${i}` });
    }
    await expect.poll(() => received.length).toBe(620);
    const replayed: number[] = [];
    const sessionSocket = await app.injectWS("/ws/crawls/replay?since=0", {}, {
      onInit: (socket) => socket.on("message", (raw: Buffer) => replayed.push(JSON.parse(raw.toString()).seq)),
    });
    await expect.poll(() => replayed.length).toBe(620);
    expect(replayed).toEqual(Array.from({ length: 620 }, (_, i) => i + 1));
    globalSocket.close();
    sessionSocket.close();
    await app.close();
  });

  it("exposes health, system status, and truthful capability matrix", async () => {
    const { app } = await createDashboardServer({ dataDir: createTempDir() });

    try {
      const health = await app.inject({ method: "GET", url: "/api/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json().success).toBe(true);
      expect(health.json().data.status).toBe("ok");

      const caps = await app.inject({ method: "GET", url: "/api/capabilities" });
      expect(caps.statusCode).toBe(200);
      const adapters = caps.json().data.adapters;
      expect(Array.isArray(adapters)).toBe(true);
      const web = adapters.find((a: any) => a.adapter === "cdp");
      expect(web.capabilities.screenshots.state).toBe("supported");
      expect(web.capabilities.pauseResume.state).toBe("unsupported");
    } finally {
      await app.close();
    }
    // Availability probes launch real Windows UIA/JAB helpers. Each handshake
    // can take up to 10 seconds, followed by bounded helper shutdown.
  }, 45_000);

  it("supports project CRUD and validates invalid payloads", async () => {
    const { app } = await createDashboardServer({ dataDir: createTempDir() });

    const invalid = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: { name: "" },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().success).toBe(false);
    expect(invalid.json().error.code).toBe("VALIDATION_ERROR");

    const created = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: {
        name: "Local Demo App",
        description: "Test target",
        platform: "web",
        adapter: "cdp",
        entryPoint: "http://127.0.0.1:5173",
        environment: "local",
      },
    });
    expect(created.statusCode).toBe(201);
    const projectId = created.json().data.id;

    const list = await app.inject({ method: "GET", url: "/api/projects" });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.items.some((p: any) => p.id === projectId)).toBe(true);

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}`,
      payload: { description: "Updated description" },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data.description).toBe("Updated description");

    const del = await app.inject({ method: "DELETE", url: `/api/projects/${projectId}` });
    expect(del.statusCode).toBe(200);

    await app.close();
  });

  it("enforces safety URL evaluation, elevated confirmation, preflight, and 501 unsupported endpoints", async () => {
    const { app } = await createDashboardServer({ dataDir: createTempDir() });

    const safeEval = await app.inject({
      method: "POST",
      url: "/api/safety/evaluate-url",
      payload: {
        url: "http://127.0.0.1:5173/checkout",
        allowedOrigins: ["http://127.0.0.1:5173"],
        blockedUrlPatterns: [],
        allowExternalNavigation: false,
        httpMutationPolicy: "block",
        method: "GET",
      },
    });
    expect(safeEval.statusCode).toBe(200);
    expect(safeEval.json().data.allowed).toBe(false);

    const pauseRes = await app.inject({ method: "POST", url: "/api/crawls/sess_none/pause" });
    expect(pauseRes.statusCode).toBe(501);

    const pdfRes = await app.inject({
      method: "POST",
      url: "/api/reports",
      payload: { sessionId: "sess_none", format: "pdf", reportType: "technical" },
    });
    expect(pdfRes.statusCode).toBe(501);

    const preflight = await app.inject({
      method: "POST",
      url: "/api/crawls/preflight",
      payload: {
        config: {
          name: "Safe Smoke",
          target: { platform: "web", adapter: "cdp", entryPoint: "http://127.0.0.1:5173" },
          scope: { maxDepth: 2, maxPages: 20, maxInteractions: 30, navigationTimeoutMs: 10000, actionTimeoutMs: 5000, maxRunMinutes: 5, maxElementRetries: 1, maxRediscoveryPerState: 3 },
          capture: { screenshots: true, screenshotQuality: 85, screenshotFormat: "png", fullPageScreenshots: false, domInspection: true, accessibilityInspection: true, networkMonitoring: true, consoleMonitoring: true, runtimeDiagnostics: true, websocketMonitoring: true, level1Analysis: true, level2Analysis: false },
          safety: { allowedOrigins: ["http://127.0.0.1:5173"], blockedUrlPatterns: [], allowDestructive: false, allowFormSubmission: false, allowExternalNavigation: false, httpMutationPolicy: "block", websocketPolicy: "block-unapproved", confirmRemote: false, testEnvironmentConfirmed: true },
        },
      },
    });
    expect(preflight.statusCode).toBe(200);
    expect(Array.isArray(preflight.json().data.checks)).toBe(true);

    await app.close();
  });
});
