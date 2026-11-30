import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { mergeDiscovery } from "../../src/brain/discovery.js";
import {
  comparePngScreenshots,
  probeVisionToolchain,
  visualDiffToSignal,
} from "../../src/vision/diff.js";
import { ocrSpansToUniversalNodes } from "../../src/vision/ocr.js";
import { makeMockNode } from "../helpers/mock-adapter.js";

function makeSolidPng(
  width: number,
  height: number,
  patch?: { x: number; y: number; w: number; h: number },
): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inPatch =
        patch !== undefined &&
        x >= patch.x &&
        x < patch.x + patch.w &&
        y >= patch.y &&
        y < patch.y + patch.h;
      png.data[idx] = inPatch ? 250 : 20;
      png.data[idx + 1] = inPatch ? 30 : 20;
      png.data[idx + 2] = inPatch ? 30 : 20;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

describe("Phase 8 Visual Diff & OCR Corroboration", () => {
  it("detects changed pixels, bounding box, and mask exclusions using pure pngjs", () => {
    const a = makeSolidPng(20, 20);
    const same = makeSolidPng(20, 20);
    const changed = makeSolidPng(20, 20, { x: 4, y: 5, w: 4, h: 4 });

    const noDiff = comparePngScreenshots(a, same);
    expect(noDiff.changed).toBe(false);
    expect(noDiff.changedPixels).toBe(0);

    const diff = comparePngScreenshots(a, changed);
    expect(diff.changed).toBe(true);
    expect(diff.changedPixels).toBe(16);
    expect(diff.changedBounds).toEqual({ x: 4, y: 5, width: 4, height: 4 });

    const maskedDiff = comparePngScreenshots(a, changed, {
      ignoreMasks: [{ x: 4, y: 5, width: 4, height: 4 }],
    });
    expect(maskedDiff.changed).toBe(false);

    const sigInside = visualDiffToSignal("k1", diff, { x: 2, y: 4, width: 8, height: 8 });
    expect(sigInside?.kind).toBe("visual-change");
    expect(sigInside?.inClickedSubtree).toBe(true);

    const sigOutside = visualDiffToSignal("k1", diff, { x: 14, y: 14, width: 4, height: 4 });
    expect(sigOutside?.inClickedSubtree).toBe(false);
  });

  it("maps OCR spans with LOW confidence and corroborates semantic nodes via mergeDiscovery", () => {
    const semanticBtn = makeMockNode({
      role: "button",
      name: "Submit",
      context: "/checkout",
      testId: "submit-btn",
      bounds: { x: 10, y: 10, width: 100, height: 40 },
    });

    const ocrNodes = ocrSpansToUniversalNodes(
      [
        { text: "Submit", bounds: { x: 12, y: 12, width: 96, height: 36 }, confidence: 0.96 },
        { text: "Floating Hint", bounds: { x: 300, y: 300, width: 80, height: 20 }, confidence: 0.85 },
      ],
      "/checkout",
    );

    expect(ocrNodes.every((n) => n.identityConfidence === "LOW")).toBe(true);

    const merged = mergeDiscovery([semanticBtn], ocrNodes);
    const corroborated = merged.find((n) => n.name === "Submit");
    const ocrOnly = merged.find((n) => n.name === "Floating Hint");

    expect(corroborated?.discoverySources).toContain("dom");
    expect(corroborated?.discoverySources).toContain("ocr");
    expect(corroborated?.identityConfidence).toBe("HIGH");

    expect(ocrOnly?.discoverySources).toEqual(["ocr"]);
    expect(ocrOnly?.identityConfidence).toBe("LOW");
  });

  it("probes optional external vision tools cleanly without crashing", () => {
    const status = probeVisionToolchain();
    expect(Array.isArray(status.notes)).toBe(true);
    expect(status.notes.some((n) => n.includes("Built-in PNG pixel diff (pngjs): AVAILABLE"))).toBe(true);
  });
});
