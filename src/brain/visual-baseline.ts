import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PNG } from "pngjs";
import type { ScreenshotEvidence } from "../model/session.js";
import { comparePngScreenshots, type VisualDiffResult } from "../vision/diff.js";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const CHANNEL_THRESHOLD = 24;
const MIN_CHANGED_RATIO = 0.002;

export type VisualBaselineResult =
  | { readonly status: "compared"; readonly diff: VisualDiffResult; readonly evidencePath: string }
  | { readonly status: "unsupported"; readonly reason: string };

/** Compare a trusted baseline with the redacted initial screenshot and persist the exact inputs and thresholds. */
export async function compareInitialVisualBaseline(options: {
  readonly baselinePath: string;
  readonly screenshot: ScreenshotEvidence;
  readonly outputDir: string;
  readonly runId: string;
}): Promise<VisualBaselineResult> {
  if (options.screenshot.format !== "png") {
    return { status: "unsupported", reason: "Visual comparison requires PNG screenshot capture." };
  }
  try {
    const [baselineStat, screenshotStat] = await Promise.all([
      stat(options.baselinePath), stat(options.screenshot.filePath),
    ]);
    if (!baselineStat.isFile() || !screenshotStat.isFile() ||
        baselineStat.size > MAX_IMAGE_BYTES || screenshotStat.size > MAX_IMAGE_BYTES) {
      return { status: "unsupported", reason: "Visual baseline or screenshot is not a regular PNG file within the 25 MB limit." };
    }
    const [baseline, screenshot] = await Promise.all([
      readFile(options.baselinePath), readFile(options.screenshot.filePath),
    ]);
    const baselineImage = PNG.sync.read(baseline);
    const screenshotImage = PNG.sync.read(screenshot);
    if (baselineImage.width !== screenshotImage.width || baselineImage.height !== screenshotImage.height) {
      return { status: "unsupported", reason: `Visual baseline dimensions ${baselineImage.width}×${baselineImage.height} do not match captured screenshot ${screenshotImage.width}×${screenshotImage.height}.` };
    }
    const diff = comparePngScreenshots(baseline, screenshot, {
      channelThreshold: CHANNEL_THRESHOLD,
      minChangedRatio: MIN_CHANGED_RATIO,
    });
    const evidencePath = path.join(options.outputDir, options.runId, "evidence", "visual-comparison.json");
    await mkdir(path.dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath, JSON.stringify({
      schemaVersion: "1.0.0",
      captureMode: "initial",
      baseline: { path: options.baselinePath, sha256: createHash("sha256").update(baseline).digest("hex") },
      screenshot: { path: options.screenshot.filePath, sha256: createHash("sha256").update(screenshot).digest("hex") },
      algorithm: { channelThreshold: CHANNEL_THRESHOLD, minChangedRatio: MIN_CHANGED_RATIO },
      diff,
    }, null, 2), "utf8");
    return { status: "compared", diff, evidencePath };
  } catch (error) {
    return { status: "unsupported", reason: `Visual baseline could not be compared: ${error instanceof Error ? error.message : String(error)}` };
  }
}
