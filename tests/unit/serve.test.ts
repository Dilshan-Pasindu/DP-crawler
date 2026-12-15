import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "../../src/adapters/registry.js";
import { createCli } from "../../src/cli.js";
import { resolveDashboardUiDir, runServeCommand, type ServeHandle } from "../../src/commands/serve.js";

const tempDirs: string[] = [];
const handles: ServeHandle[] = [];

function createTempDir(prefix = "dp-serve-") {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (handles.length > 0) await handles.pop()!.close();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("dpcrawl serve", () => {
  it("registers the serve command with its flags", () => {
    const serve = createCli(new AdapterRegistry()).commands.find((c) => c.name() === "serve");
    expect(serve).toBeDefined();
    const flags = serve!.options.map((o) => o.long);
    expect(flags).toEqual(expect.arrayContaining(["--host", "--port", "--data-dir", "--ui-dir", "--no-open", "--no-worker"]));
  });

  it("rejects an explicit UI directory without index.html", () => {
    expect(() => resolveDashboardUiDir(createTempDir())).toThrow(/index\.html/);
  });

  it("serves the API and the built dashboard from one process", async () => {
    const uiDir = createTempDir("dp-ui-");
    mkdirSync(uiDir, { recursive: true });
    writeFileSync(path.join(uiDir, "index.html"), "<!doctype html><title>DP Crawler</title>", "utf8");

    const handle = await runServeCommand({
      host: "127.0.0.1",
      port: 0,
      dataDir: createTempDir("dp-data-"),
      uiDir,
      open: false,
      worker: false,
      log: () => undefined,
    });
    handles.push(handle);

    const health = await fetch(`${handle.url}/api/health`);
    expect(health.status).toBe(200);
    const ui = await fetch(`${handle.url}/evidence`);
    expect(ui.status).toBe(200);
    expect(await ui.text()).toContain("DP Crawler");
    const missingApi = await fetch(`${handle.url}/api/does-not-exist`);
    expect(missingApi.status).toBe(404);
  });

  it("reports a clear error when the port is taken", async () => {
    const first = await runServeCommand({
      host: "127.0.0.1", port: 0, dataDir: createTempDir("dp-data-"), open: false, worker: false, log: () => undefined,
    });
    handles.push(first);
    const port = Number(new URL(first.url).port);
    await expect(runServeCommand({
      host: "127.0.0.1", port, dataDir: createTempDir("dp-data-"), open: false, worker: false, log: () => undefined,
    })).rejects.toThrow(/already in use/);
  });
});
