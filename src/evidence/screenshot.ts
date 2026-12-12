/**
 * Enhanced Screenshot Engine
 * Captures screenshots with metadata, redaction, and visual diff generation
 */

import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import type { Page, Locator, ScreenshotOptions } from "../adapters/web/cdp/types.js";
import type { ScreenshotEvidence } from "./types.js";
import type { TargetDescriptor } from "../model/target.js";
import type { UniversalNode } from "../model/universal-node.js";

export interface ScreenshotConfig {
  readonly outputDir: string;
  readonly runId: string;
  readonly enabled: boolean;
  readonly initial: boolean;
  readonly beforeAction: boolean;
  readonly afterAction: boolean;
  readonly onError: boolean;
  readonly fullPage: boolean;
  readonly elementRegion: boolean;
  readonly redactSensitiveRegions: boolean;
  readonly quality?: number;
  readonly format?: "png" | "jpeg";
  readonly maskSelectors?: readonly string[];
}

export interface ScreenshotCaptureOptions {
  readonly actionId?: string;
  readonly targetId: string;
  readonly pageId?: string;
  readonly frameId?: string;
  readonly captureMode: ScreenshotEvidence["captureMode"];
  readonly url?: string;
  readonly element?: UniversalNode;
  readonly maskSelectors?: readonly string[];
  readonly forceFullPage?: boolean;
}

export interface VisualDiffResult {
  readonly diffId: string;
  readonly beforeEvidenceId: string;
  readonly afterEvidenceId: string;
  readonly diffPath: string;
  readonly diffSha256: string;
  readonly pixelDifference: number;
  readonly percentDifference: number;
  readonly thresholdExceeded: boolean;
}

const REDACTION_SELECTORS = [
  'input[type="password"]',
  'input[type="credit-card"]',
  '[data-sensitive="true"]',
  '[autocomplete="cc-number"]',
  '[autocomplete="cc-exp"]',
  '[autocomplete="cc-csc"]',
  '[name*="password" i]',
  '[name*="secret" i]',
  '[name*="token" i]',
  '[name*="api" i]',
] as const;

const SENSITIVE_PATTERNS = [
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, // Credit card
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}/, // Email
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/, // Bearer tokens
  /api[_-]?key[_-]?[=:]\s*[A-Za-z0-9\-_]+/i, // API keys
] as const;

function getSharp(): Promise<unknown> {
  try {
    // Use dynamic require to avoid TypeScript module resolution at compile time
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return Promise.resolve(require("sharp"));
  } catch {
    return Promise.reject(new Error("sharp module not installed. Run 'npm install sharp' to enable image processing features."));
  }
}

export class ScreenshotEngine {
  private readonly config: ScreenshotConfig;
  private readonly screenshotsDir: string;
  private captureCounter = 0;

  constructor(config: ScreenshotConfig) {
    this.config = {
      quality: 85,
      format: "png",
      maskSelectors: [],
      ...config,
    };
    this.screenshotsDir = path.join(config.outputDir, "evidence", "screenshots", config.runId);
  }

  async initialize(): Promise<void> {
    await mkdir(this.screenshotsDir, { recursive: true });
  }

  /**
   * Capture initial page state
   */
  async captureInitial(page: Page, target: TargetDescriptor): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled || !this.config.initial) return null;
    return this.capture(page, {
      targetId: target.id,
      captureMode: "initial",
      url: page.url(),
    });
  }

  /**
   * Capture before action
   */
  async captureBeforeAction(page: Page, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled || !this.config.beforeAction) return null;
    return this.capture(page, { ...options, captureMode: "before-action" });
  }

  /**
   * Capture after action
   */
  async captureAfterAction(page: Page, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled || !this.config.afterAction) return null;
    return this.capture(page, { ...options, captureMode: "after-action" });
  }

  /**
   * Capture on error
   */
  async captureOnError(page: Page, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled || !this.config.onError) return null;
    return this.capture(page, { ...options, captureMode: "error-context" });
  }

  /**
   * Capture element region
   */
  async captureElementRegion(page: Page, element: UniversalNode, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled || !this.config.elementRegion) return null;
    return this.capture(page, { ...options, captureMode: "element-region", element });
  }

  /**
   * Capture checkpoint
   */
  async captureCheckpoint(page: Page, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence | null> {
    if (!this.config.enabled) return null;
    return this.capture(page, { ...options, captureMode: "checkpoint" });
  }

  private async capture(page: Page, options: ScreenshotCaptureOptions): Promise<ScreenshotEvidence> {
    this.captureCounter++;
    const evidenceId = `screenshot_${this.config.runId}_${this.captureCounter.toString().padStart(4, "0")}`;
    const safeLabel = `${options.captureMode}_${options.actionId ?? "none"}_${Date.now()}`;
    // Prepare mask locators
    const maskLocators: Locator[] = [];
    const appliedMaskSelectors: string[] = [];
    for (const selector of [...REDACTION_SELECTORS, ...(this.config.maskSelectors ?? []), ...(options.maskSelectors ?? [])]) {
      try {
        const valid = await page.evaluate<boolean>("(value) => CSS.supports(`selector(${value})`)", selector);
        if (valid !== true) throw new Error("Invalid CSS selector");
        const domCount = await page.evaluate<number>("(value) => document.querySelectorAll(value).length", selector);
        const locator = page.locator(selector);
        const locatorCount = await locator.count();
        if (domCount !== locatorCount) throw new Error("Mask selector results disagree");
        if (domCount > 0) {
          maskLocators.push(locator);
          appliedMaskSelectors.push(selector);
        }
      } catch {
        throw new Error(`Screenshot mask could not be resolved (${selector}); capture blocked.`);
      }
    }
    const format = maskLocators.length > 0 ? "png" : this.config.format ?? "png";
    const filename = `${safeLabel}.${format}`;
    const filePath = path.join(this.screenshotsDir, filename);

    // Capture screenshot
    const screenshotOptions: ScreenshotOptions = {
      mask: maskLocators.length > 0 ? maskLocators : undefined,
      fullPage: options.forceFullPage ?? this.config.fullPage,
      type: format,
      quality: format === "jpeg" ? this.config.quality : undefined,
    };

    let pngBuffer: Buffer;
    let width: number;
    let height: number;

    if (options.captureMode === "element-region" && options.element?.bounds) {
      // Element region capture via clipping
      const bounds = options.element.bounds;
      pngBuffer = await page.screenshot({
        ...screenshotOptions,
        clip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      });
      // Get dimensions from clip
      width = Math.round(bounds.width);
      height = Math.round(bounds.height);
    } else {
      pngBuffer = await page.screenshot(screenshotOptions);
      // Get dimensions
      const sharpMod = await getSharp();
      const metadata = await (sharpMod as any)(pngBuffer).metadata();
      width = metadata.width ?? 0;
      height = metadata.height ?? 0;
    }

    // Apply additional redaction via Sharp if needed
    let finalBuffer = pngBuffer;
    let redactionApplied = maskLocators.length > 0;

    if (options.element?.bounds) {
      // Could add text-based redaction here using OCR
      // For now, rely on Playwright's mask
    }

    // Verify and write
    await writeFile(filePath, finalBuffer);

    // Compute SHA256
    const sha256 = createHash("sha256").update(finalBuffer).digest("hex");

    // Get device scale factor
    const deviceScaleFactor = (await page.evaluate("() => window.devicePixelRatio").catch(() => 1)) as number;

    const viewport = page.viewportSize();

    return {
      evidenceId,
      runId: this.config.runId,
      actionId: options.actionId,
      targetId: options.targetId,
      pageId: options.pageId,
      frameId: options.frameId,
      capturedAt: new Date().toISOString(),
      url: options.url,
      viewport: viewport ?? undefined,
      deviceScaleFactor,
      captureMode: options.captureMode,
      redactionApplied,
      redactionRegions: maskLocators.length > 0
        ? appliedMaskSelectors.map((s) => ({ selector: s, reason: "sensitive-content" }))
        : undefined,
      sha256,
      filePath,
      width,
      height,
      format,
    };
  }

  /**
   * Generate visual diff between two screenshots
   */
  async generateDiff(before: ScreenshotEvidence, after: ScreenshotEvidence, threshold = 0.01): Promise<VisualDiffResult | null> {
    try {
      const beforeBuffer = await readFile(before.filePath);
      const afterBuffer = await readFile(after.filePath);

      const sharpMod = await getSharp();

      // Resize to same dimensions if needed
      const beforeMeta = await (sharpMod as any)(beforeBuffer).metadata();
      const afterMeta = await (sharpMod as any)(afterBuffer).metadata();

      let alignedBefore = beforeBuffer;
      let alignedAfter = afterBuffer;

      if (beforeMeta.width !== afterMeta.width || beforeMeta.height !== afterMeta.height) {
        const targetWidth = Math.max(beforeMeta.width ?? 0, afterMeta.width ?? 0);
        const targetHeight = Math.max(beforeMeta.height ?? 0, afterMeta.height ?? 0);
        alignedBefore = await (sharpMod as any)(beforeBuffer).resize(targetWidth, targetHeight, { fit: "fill" }).toBuffer();
        alignedAfter = await (sharpMod as any)(afterBuffer).resize(targetWidth, targetHeight, { fit: "fill" }).toBuffer();
      }

      // Compute pixel difference
      const { data: diffData, info } = await (sharpMod as any)(alignedBefore)
        .raw()
        .toBuffer({ resolveWithObject: true });

      const afterRaw = await (sharpMod as any)(alignedAfter).raw().toBuffer();

      let diffPixels = 0;
      const totalPixels = diffData.length / 3; // RGB

      for (let i = 0; i < diffData.length; i += 3) {
        const r1 = diffData[i];
        const g1 = diffData[i + 1];
        const b1 = diffData[i + 2];
        const r2 = afterRaw[i];
        const g2 = afterRaw[i + 1];
        const b2 = afterRaw[i + 2];

        const dr = Math.abs(r1 - r2);
        const dg = Math.abs(g1 - g2);
        const db = Math.abs(b1 - b2);

        // Consider pixel different if any channel differs by more than 10
        if (dr > 10 || dg > 10 || db > 10) {
          diffPixels++;
        }
      }

      const percentDifference = totalPixels > 0 ? diffPixels / totalPixels : 0;
      const thresholdExceeded = percentDifference > threshold;

      // Generate visual diff image (red highlight on differences)
      const diffBuffer = await this.createDiffImage(alignedBefore, alignedAfter, diffData, afterRaw);
      const diffId = `diff_${before.evidenceId}_${after.evidenceId}`;
      const diffPath = path.join(this.screenshotsDir, "diffs", `${diffId}.png`);
      await mkdir(path.dirname(diffPath), { recursive: true });
      await writeFile(diffPath, diffBuffer);

      const diffSha256 = createHash("sha256").update(diffBuffer).digest("hex");

      return {
        diffId,
        beforeEvidenceId: before.evidenceId,
        afterEvidenceId: after.evidenceId,
        diffPath,
        diffSha256,
        pixelDifference: diffPixels,
        percentDifference,
        thresholdExceeded,
      };
    } catch (err) {
      console.warn(`[ScreenshotEngine] Diff generation failed:`, err);
      return null;
    }
  }

  private async createDiffImage(before: Buffer, after: Buffer, beforeRaw: Buffer, afterRaw: Buffer): Promise<Buffer> {
    // Create diff: before image with red overlay on differences
    const sharpMod = await getSharp();
    const beforeImg = (sharpMod as any)(before).ensureAlpha();
    const width = (await beforeImg.metadata()).width ?? 0;
    const height = (await beforeImg.metadata()).height ?? 0;

    // Create red overlay for different pixels
    const overlay = Buffer.alloc(width * height * 4);
    const beforeArr = new Uint8Array(beforeRaw);
    const afterArr = new Uint8Array(afterRaw);
    for (let i = 0; i < beforeArr.length; i += 3) {
      const idx = (i / 3) * 4;
      const dr = Math.abs(beforeArr[i]! - afterArr[i]!);
      const dg = Math.abs(beforeArr[i + 1]! - afterArr[i + 1]!);
      const db = Math.abs(beforeArr[i + 2]! - afterArr[i + 2]!);

      if (dr > 10 || dg > 10 || db > 10) {
        overlay[idx] = 255;     // R
        overlay[idx + 1] = 0;   // G
        overlay[idx + 2] = 0;   // B
        overlay[idx + 3] = 128; // Alpha (50%)
      } else {
        overlay[idx + 3] = 0;   // Transparent
      }
    }

    const overlayImg = (sharpMod as any)(overlay, { raw: { width, height, channels: 4 } });
    return beforeImg.composite([{ input: await overlayImg.toBuffer(), blend: "over" }]).png().toBuffer();
  }

  /**
   * Redact sensitive text from screenshot using OCR (placeholder for future)
   */
  async redactTextRegions(screenshot: ScreenshotEvidence, textRegions: readonly { x: number; y: number; width: number; height: number }[]): Promise<ScreenshotEvidence> {
    // Would use Tesseract.js or similar for OCR-based redaction
    // For now, return original
    return screenshot;
  }
}

/**
 * Create screenshot engine from target descriptor and profile config
 */
export function createScreenshotEngine(
  target: TargetDescriptor,
  profile: {
    evidence: {
      outputDir: string;
      screenshots: boolean;
      screenshotMasks: readonly string[];
      trace: "off" | "on-failure" | "on";
    };
  },
  runId: string
): ScreenshotEngine {
  return new ScreenshotEngine({
    outputDir: profile.evidence.outputDir,
    runId,
    enabled: profile.evidence.screenshots,
    initial: true,
    beforeAction: true,
    afterAction: true,
    onError: true,
    fullPage: false,
    elementRegion: true,
    redactSensitiveRegions: true,
    maskSelectors: profile.evidence.screenshotMasks,
  });
}
