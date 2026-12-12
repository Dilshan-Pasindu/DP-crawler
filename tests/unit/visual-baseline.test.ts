import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { compareInitialVisualBaseline } from "../../src/brain/visual-baseline.js";
import type { ScreenshotEvidence } from "../../src/model/session.js";

function image(width: number, height: number, red: number): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = red;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

describe("initial visual baseline", () => {
  it("persists reproducible evidence for a real image difference", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dp-visual-"));
    const baselinePath = path.join(dir, "baseline.png");
    const screenshotPath = path.join(dir, "current.png");
    await Promise.all([writeFile(baselinePath, image(4, 4, 0)), writeFile(screenshotPath, image(4, 4, 255))]);
    const screenshot = { format: "png", filePath: screenshotPath } as ScreenshotEvidence;
    const result = await compareInitialVisualBaseline({ baselinePath, screenshot, outputDir: dir, runId: "run_test" });
    expect(result.status).toBe("compared");
    if (result.status !== "compared") return;
    expect(result.diff).toMatchObject({ changed: true, changedPixels: 16, totalPixels: 16 });
    const evidence = JSON.parse(await readFile(result.evidencePath, "utf8"));
    expect(evidence).toMatchObject({
      baseline: { path: baselinePath }, screenshot: { path: screenshotPath },
      algorithm: { channelThreshold: 24, minChangedRatio: 0.002 },
    });
    expect(evidence.baseline.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.screenshot.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("reports incompatible or missing evidence as unsupported", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "dp-visual-"));
    const baselinePath = path.join(dir, "baseline.png");
    const screenshotPath = path.join(dir, "current.png");
    await Promise.all([writeFile(baselinePath, image(4, 4, 0)), writeFile(screenshotPath, image(2, 2, 0))]);
    const screenshot = { format: "png", filePath: screenshotPath } as ScreenshotEvidence;
    expect(await compareInitialVisualBaseline({ baselinePath, screenshot, outputDir: dir, runId: "run_test" }))
      .toMatchObject({ status: "unsupported", reason: expect.stringContaining("dimensions") });
    expect(await compareInitialVisualBaseline({ baselinePath: path.join(dir, "missing.png"), screenshot, outputDir: dir, runId: "run_test" }))
      .toMatchObject({ status: "unsupported" });
  });
});
