import { execFileSync } from "node:child_process";
import { buildElementKey } from "../brain/identity.js";
import type { Bounds, UniversalNode } from "../model/index.js";

export interface OcrDetectedSpan {
  readonly text: string;
  readonly bounds: Bounds;
  readonly confidence: number;
}

export interface OcrProvider {
  readonly name: string;
  detectTextSpans(pngBuffer: Buffer): Promise<readonly OcrDetectedSpan[]>;
}

/**
 * Converts OCR-detected visual text spans into low-confidence UniversalNodes (`discoverySources: ["ocr"]`)
 * for safe corroboration with primary semantic discovery via `mergeDiscovery()`.
 */
export function ocrSpansToUniversalNodes(
  spans: readonly OcrDetectedSpan[],
  context = "visual-ocr",
): UniversalNode[] {
  return spans
    .filter((span) => span.text.trim().length > 0 && span.bounds.width > 0 && span.bounds.height > 0)
    .map((span, idx) => {
      const text = span.text.trim();
      const key = buildElementKey({
        role: "button",
        name: text,
        context,
        ordinal: idx,
      });
      return {
        key,
        role: "button",
        name: text,
        context,
        bounds: span.bounds,
        visible: true,
        enabled: true,
        interactive: true,
        supportedActions: ["invoke"],
        // Never allow OCR-only detection to claim HIGH confidence without semantic corroboration
        identityConfidence: "LOW",
        discoverySources: ["ocr"],
        children: [],
        ref: {
          key,
          driverRef: `ocr_${idx}_${key}`,
        },
      };
    });
}

/**
 * Optional local `tesseract` TSV CLI provider; fails explicitly if `tesseract` is not installed.
 */
export class TesseractCliOcrProvider implements OcrProvider {
  readonly name = "tesseract-cli";

  async detectTextSpans(pngBuffer: Buffer): Promise<readonly OcrDetectedSpan[]> {
    let tsv: string;
    try {
      tsv = execFileSync("tesseract", ["stdin", "stdout", "--psm", "11", "tsv"], {
        input: pngBuffer,
        encoding: "utf8",
        timeout: 10_000,
      });
    } catch (err) {
      throw new Error(
        `Tesseract OCR unavailable: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const spans: OcrDetectedSpan[] = [];
    const lines = tsv.split(/\r?\n/).slice(1);
    for (const line of lines) {
      if (line.trim().length === 0) continue;
      const cols = line.split("\t");
      const left = Number(cols[6]);
      const top = Number(cols[7]);
      const width = Number(cols[8]);
      const height = Number(cols[9]);
      const conf = Number(cols[10]);
      const text = (cols[11] ?? "").trim();
      if (
        text.length > 0 &&
        Number.isFinite(left) &&
        Number.isFinite(top) &&
        width > 0 &&
        height > 0 &&
        Number.isFinite(conf) &&
        conf >= 0
      ) {
        spans.push({
          text,
          bounds: { x: left, y: top, width, height },
          confidence: conf / 100,
        });
      }
    }
    return spans;
  }
}
