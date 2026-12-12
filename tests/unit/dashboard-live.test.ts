import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DashboardStorage } from "../../src/dashboard/server/storage.js";
import { DashboardEventManager } from "../../src/dashboard/server/event-manager.js";
import { InputRequestManager } from "../../src/dashboard/server/input-request-manager.js";
import { EvidenceAccessService } from "../../src/dashboard/server/evidence-service.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";
import { EvidenceStore, loadRunEvidence } from "../../src/evidence/store.js";
import type { CrawlSessionRecord, InputRequest } from "../../src/dashboard/shared/types.js";

const dirs: string[] = [];
async function storage() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-live-"));
  dirs.push(dir);
  const store = new DashboardStorage(dir);
  await store.init();
  return store;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("dashboard live data", () => {
  it("exposes screenshot metadata and bytes before the run manifest exists", async () => {
    const store = await storage();
    const evidence = new EvidenceStore({ runId: "run_live", outputDir: store.runsOutputDir });
    await evidence.initialize();
    const filePath = path.join(store.runsOutputDir, "run_live", "shot.png");
    await writeFile(filePath, "test-image");
    await evidence.recordScreenshot({ evidenceId: "shot", targetId: "fixture", runId: "run_live", capturedAt: new Date().toISOString(), captureMode: "viewport", redactionApplied: true, sha256: "test", filePath, width: 320, height: 240, format: "png" });
    const session = { id: "sess_live", runId: "run_live", outputDir: store.runsOutputDir, createdAt: new Date().toISOString() } as CrawlSessionRecord;
    const service = new EvidenceAccessService(store);
    expect(await service.listSessionEvidence(session)).toMatchObject([{ evidenceId: "shot", width: 320, height: 240, redactionApplied: true }]);
    expect((await service.getScreenshotBuffer(session, "shot"))?.buffer.toString()).toBe("test-image");
    await evidence.finalize(makeDefaultTarget(), "test", [], "1", "test");
    await writeFile(filePath, "altered-image");
    await expect(loadRunEvidence(store.runsOutputDir)).rejects.toThrow("Finalized screenshot integrity mismatch: shot");
  });

  it("accepts an immediate input response and never persists or broadcasts its secret", async () => {
    const store = await storage();
    const events = new DashboardEventManager(store);
    const manager = new InputRequestManager(store, events);
    const request: InputRequest = { requestId: "input_test", sessionId: "sess_test", elementKey: "login", gateType: "login", prompt: "Log in", fields: [], timeoutMs: 10000, allowSkip: true, createdAt: new Date().toISOString(), status: "pending" };
    let responded: Promise<void> | undefined;
    const unsubscribe = events.subscribeAll((event) => {
      if (event.type === "input.requested") responded = manager.respondToRequest(request.requestId, { password: "private-test-secret" });
    });
    const result = await manager.requestInput(request);
    await responded;
    unsubscribe();
    expect(result.values.password).toBe("private-test-secret");
    expect(JSON.stringify(await store.loadInputRequests(request.sessionId))).not.toContain("private-test-secret");
    expect(JSON.stringify(await events.getEventsSince(request.sessionId))).not.toContain("private-test-secret");
    expect(manager.getPendingRequest(request.requestId)).toBeNull();
  });
});
