import { execFileSync } from "node:child_process";
import { PNG } from "pngjs";
import type { Bounds, SignalEvent } from "../model/index.js";

export interface VisualDiffResult {
  readonly width: number;
  readonly height: number;
  readonly totalPixels: number;
  readonly changedPixels: number;
  readonly changedRatio: number;
  readonly changed: boolean;
  readonly changedBounds?: Bounds;
}

export interface VisionToolchainStatus {
  readonly tesseractAvailable: boolean;
  readonly opencvAvailable: boolean;
  readonly paddleOcrAvailable: boolean;
  readonly notes: readonly string[];
}

/**
 * Pure-JS pixel diff between two RGBA PNG screenshots using `pngjs`.
 * Optionally skips masked regions and computes bounding box of visual change.
 */
export function comparePngScreenshots(
  beforePng: Buffer,
  afterPng: Buffer,
  options?: {
    readonly channelThreshold?: number;
    readonly minChangedRatio?: number;
    readonly ignoreMasks?: readonly Bounds[];
  },
): VisualDiffResult {
  const imgA = PNG.sync.read(beforePng);
  const imgB = PNG.sync.read(afterPng);

  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    const totalPixels = Math.max(imgA.width * imgA.height, imgB.width * imgB.height);
    return {
      width: imgB.width,
      height: imgB.height,
      totalPixels,
      changedPixels: totalPixels,
      changedRatio: 1,
      changed: true,
      changedBounds: { x: 0, y: 0, width: imgB.width, height: imgB.height },
    };
  }

  const width = imgA.width;
  const height = imgA.height;
  const totalPixels = width * height;
  const threshold = options?.channelThreshold ?? 24;
  const minChangedRatio = options?.minChangedRatio ?? 0.002;
  const masks = options?.ignoreMasks ?? [];

  let changedPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const masked = masks.some(
        (m) => x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height,
      );
      if (masked) continue;

      const idx = (y * width + x) * 4;
      const dr = Math.abs((imgA.data[idx] ?? 0) - (imgB.data[idx] ?? 0));
      const dg = Math.abs((imgA.data[idx + 1] ?? 0) - (imgB.data[idx + 1] ?? 0));
      const db = Math.abs((imgA.data[idx + 2] ?? 0) - (imgB.data[idx + 2] ?? 0));
      const da = Math.abs((imgA.data[idx + 3] ?? 0) - (imgB.data[idx + 3] ?? 0));

      if (dr > threshold || dg > threshold || db > threshold || da > threshold) {
        changedPixels += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const changedRatio = totalPixels > 0 ? changedPixels / totalPixels : 0;
  const changed = changedPixels > 0 && changedRatio >= minChangedRatio;

  return {
    width,
    height,
    totalPixels,
    changedPixels,
    changedRatio,
    changed,
    ...(changed && maxX >= minX && maxY >= minY
      ? {
          changedBounds: {
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
          },
        }
      : {}),
  };
}

/**
 * Maps a VisualDiffResult into a SignalEvent when visual change occurred inside or near the UI.
 */
export function visualDiffToSignal(
  targetKey: string,
  diff: VisualDiffResult,
  targetBounds?: Bounds,
): SignalEvent | null {
  if (!diff.changed) {
    return null;
  }

  let inClickedSubtree = false;
  if (targetBounds !== undefined && diff.changedBounds !== undefined) {
    const xOverlap =
      Math.min(targetBounds.x + targetBounds.width, diff.changedBounds.x + diff.changedBounds.width) -
      Math.max(targetBounds.x, diff.changedBounds.x);
    const yOverlap =
      Math.min(targetBounds.y + targetBounds.height, diff.changedBounds.y + diff.changedBounds.height) -
      Math.max(targetBounds.y, diff.changedBounds.y);
    inClickedSubtree = xOverlap > 0 && yOverlap > 0;
  }

  return {
    kind: "visual-change",
    targetKey,
    detail: `Visual diff detected ${diff.changedPixels}/${diff.totalPixels} changed pixels (${(diff.changedRatio * 100).toFixed(2)}%)`,
    inClickedSubtree,
  };
}

function commandExists(cmd: string, args: readonly string[]): boolean {
  try {
    execFileSync(cmd, [...args], { stdio: "ignore", timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes optional external CV/OCR toolchains without bundling heavy native dependencies.
 */
export function probeVisionToolchain(): VisionToolchainStatus {
  const tesseractAvailable = commandExists("tesseract", ["--version"]);
  const opencvAvailable = commandExists("python3", ["-c", "import cv2"]);
  const paddleOcrAvailable = commandExists("python3", ["-c", "import paddleocr"]);

  const notes: string[] = [
    `Built-in PNG pixel diff (pngjs): AVAILABLE`,
    `External Tesseract CLI: ${tesseractAvailable ? "AVAILABLE" : "UNAVAILABLE"}`,
    `External OpenCV (cv2): ${opencvAvailable ? "AVAILABLE" : "UNAVAILABLE"}`,
    `External PaddleOCR: ${paddleOcrAvailable ? "AVAILABLE" : "UNAVAILABLE"}`,
  ];

  return {
    tesseractAvailable,
    opencvAvailable,
    paddleOcrAvailable,
    notes,
  };
}
