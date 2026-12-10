import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CdpWebAdapter } from "../../src/adapters/web/cdp-adapter.js";
import { UnsupportedOperationError } from "../../src/model/index.js";
import { startWebFixtureServer, type WebFixtureServer } from "../../fixtures/web/server.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

let server: WebFixtureServer;
const tempDirs: string[] = [];

beforeAll(async () => {
  server = await startWebFixtureServer();
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d !== undefined) rmSync(d, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await server.close();
});

describe("CdpWebAdapter contract", () => {
  it("declares accurate web capabilities and availability", async () => {
    const adapter = new CdpWebAdapter();
    expect(adapter.info.kind).toBe("cdp");
    expect(adapter.info.platform).toBe("web");
    expect(adapter.info.capabilities.discovery).toBe(true);
    expect(adapter.info.capabilities.networkObservation).toBe(true);
    expect(adapter.info.capabilities.processMonitoring).toBe(false);

    const target = makeDefaultTarget({
      adapter: "cdp",
      entryPoint: `${server.baseUrl}/clean`,
      allowedOrigins: [server.origin],
    });
    const avail = await adapter.checkAvailability(target);
    expect(avail.available).toBe(true);
  });

  it("opens, discovers, executes safe action, captures screenshot, and disposes cleanly", async () => {
    const adapter = new CdpWebAdapter();
    const outDir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-contract-"));
    tempDirs.push(outDir);
    const target = makeDefaultTarget({
      adapter: "cdp",
      entryPoint: `${server.baseUrl}/clean`,
      allowedOrigins: [server.origin],
      evidence: {
        outputDir: outDir,
        runId: "contract-test",
        screenshots: true,
        screenshotMasks: [],
        trace: "off",
      },
    });

    const session = await adapter.openSession(target);
    try {
      const protections = await session.getSafetyCoverage();
      expect(protections.some((p) => p.name === "http-interception" && p.active)).toBe(true);
      expect(protections.some((p) => p.name === "browser-service-workers-blocked" && p.active)).toBe(true);

      const snap = await session.discover();
      expect(snap.nodes.length).toBe(1);
      const btn = snap.nodes[0];
      expect(btn?.testId).toBe("clean-btn");

      if (btn !== undefined) {
        const resolved = await session.resolveNode(btn);
        expect(resolved?.key).toBe(btn.key);
        const exec = await session.executeAction(btn, { type: "invoke" });
        expect(exec.attempted).toBe(true);
        expect(exec.succeeded).toBe(true);
      }

      const shot = await session.captureScreenshot("contract");
      expect(shot).toContain("contract.png");
      const restore = await session.restoreState();
      expect(restore.ok).toBe(true);
    } finally {
      await session.dispose();
    }
  });

  it("pixel-masks sensitive fields and refuses a screenshot when a mask cannot be resolved", async () => {
    const fixture = http.createServer((_request, response) => {
      response.setHeader("content-type", "text/html");
      response.end('<input type="password" value="SeededSecret99!" style="position:fixed;left:20px;top:20px;width:200px;height:40px;background:red;border:0"><input data-sensitive="true" value="SecondSecret77" style="position:absolute;left:20px;top:1200px;width:200px;height:40px;background:red;border:0"><div style="height:1600px"></div><script>setInterval(() => { document.body.style.background = document.body.style.background === "white" ? "silver" : "white"; }, 120)</script>');
    });
    await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    const address = fixture.address();
    if (!address || typeof address === "string") throw new Error("Fixture did not bind.");
    const origin = `http://127.0.0.1:${address.port}`;
    const outDir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-mask-"));
    tempDirs.push(outDir);
    const adapter = new CdpWebAdapter();
    const target = makeDefaultTarget({
      adapter: "cdp", entryPoint: origin, allowedOrigins: [origin],
      evidence: { outputDir: outDir, runId: "mask-test", screenshots: true, screenshotMasks: [], trace: "off",
        screenshotConfig: { initial: false, beforeAction: false, afterAction: false, onError: true,
          fullPage: true, elementRegion: true, redactSensitiveRegions: true, format: "jpeg", quality: 80 } },
    });
    try {
      const session = await adapter.openSession(target);
      try {
        const basicPath = await session.captureScreenshot("basic");
        expect(basicPath).not.toBeNull();
        const basic = PNG.sync.read(readFileSync(basicPath!));
        const basicPixel = (40 * basic.width + 40) * 4;
        expect([...basic.data.subarray(basicPixel, basicPixel + 4)]).toEqual([0, 0, 0, 255]);

        const enhanced = await session.captureScreenshotEvidence?.({ targetId: "mask-test", captureMode: "viewport" });
        expect(enhanced).toMatchObject({ format: "png", redactionApplied: true });
        expect(enhanced?.redactionRegions?.some((region) => region.selector === 'input[type="password"]')).toBe(true);
        const image = PNG.sync.read(readFileSync(enhanced!.filePath));
        const pixel = (40 * image.width + 40) * 4;
        expect([...image.data.subarray(pixel, pixel + 4)]).toEqual([0, 0, 0, 255]);
        expect(image.height).toBeGreaterThan(1240);
        const lowerPixel = (1220 * image.width + 40) * 4;
        expect([...image.data.subarray(lowerPixel, lowerPixel + 4)]).toEqual([0, 0, 0, 255]);

        const liveFrame = await new Promise<{ data: string; mimeType: string }>((resolve, reject) => {
          const timer = setTimeout(() => { stop?.(); reject(new Error("No masked live frame received")); }, 5000);
          const stop = session.subscribeLiveFrames?.((frame) => {
            if (frame.mimeType !== "image/png") return;
            clearTimeout(timer);
            stop?.();
            resolve(frame);
          });
        });
        const liveImage = PNG.sync.read(Buffer.from(liveFrame.data, "base64"));
        const livePixel = (40 * liveImage.width + 40) * 4;
        expect([...liveImage.data.subarray(livePixel, livePixel + 4)]).toEqual([0, 0, 0, 255]);
      } finally {
        await session.dispose();
      }

      const invalid = await adapter.openSession({ ...target, evidence: { ...target.evidence!, screenshotMasks: ["[invalid"] } });
      try {
        await expect(invalid.captureScreenshot("invalid")).rejects.toThrow("capture blocked");
      } finally {
        await invalid.dispose();
      }
    } finally {
      await new Promise<void>((resolve) => fixture.close(() => resolve()));
    }
  }, 15_000);

  it("throws UnsupportedOperationError helper when explicitly constructed", () => {
    const err = new UnsupportedOperationError("cdp", "processMonitoring");
    expect(err.adapterKind).toBe("cdp");
  });
});
