import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { createHash } from "node:crypto";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type CollectDiagnosticsOptions,
  type InteractionExecutionResult,
  type PlatformAdapter,
  type SafetyProtection,
  type SessionDiagnostics,
  type StateSnapshot,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../../model/index.js";
import { redactText } from "../../brain/redact.js";
import type { ScreenshotEvidence } from "../../evidence/types.js";
import { buildContextOptions, applySessionStorageReplay, assertSessionAuthenticated } from "./auth.js";
import { discoverWebSnapshot } from "./discovery.js";
import { executeWebAction, resolveAndVerifyWebNode } from "./interaction.js";
import { evaluateHttpRequestSafety, installNetworkGuard } from "./network-guard.js";
import { WebSignalCollector } from "./signals.js";
import { resolveScreenshotMasks as resolvePageScreenshotMasks } from "./screenshot-masks.js";
import {
  CDPBrowser,
  CDPBrowserContext,
  CDPPage,
  CDPSession,
  resolveChromiumExecutablePath,
} from "./cdp/index.js";

/**
 * Validates standalone APIRequestContext calls against target URL/method safety rules.
 */
export function assertSafeApiRequest(
  url: string,
  method: string,
  target: TargetDescriptor,
): void {
  const check = evaluateHttpRequestSafety(url, method, target);
  if (!check.allowed) {
    throw new RunBlockedError("API_REQUEST_BLOCKED", check.reason);
  }
}

/**
 * CDP Chromium adapter implementing the shared PlatformAdapter contract.
 * Uses custom CDP client instead of Playwright.
 */
export class CdpWebAdapter implements PlatformAdapter {
  readonly info: AdapterInfo = {
    kind: "cdp",
    platform: "web",
    version: "0.1.0",
    capabilities: {
      discovery: true,
      invoke: true,
      setValue: true,
      toggle: true,
      select: true,
      expand: true,
      collapse: true,
      focus: true,
      keyboard: true,
      pointer: true,
      scrolling: true,
      screenshots: true,
      accessibilityEvents: false,
      networkObservation: true,
      processMonitoring: false,
      stateRestore: true,
      fillForm: true,
    },
  };

  async checkAvailability(target: TargetDescriptor): Promise<{
    readonly available: boolean;
    readonly details: readonly string[];
  }> {
    const executablePath = target.executablePath ?? resolveChromiumExecutablePath(target.headless === false);

    if (!executablePath || !existsSync(executablePath)) {
      return {
        available: false,
        details: [
          `Chromium executable not found. Set CHROMIUM_PATH or provide executablePath in target descriptor.`,
          `Checked: ${executablePath ?? "CHROMIUM_PATH and Playwright cache"}`,
        ],
      };
    }
    return {
      available: true,
      details: [`Chromium available at ${executablePath}`],
    };
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    const contextOptions = buildContextOptions(target);
    const headless = target.headless ?? true;
    const launchOptions: {
      headless: boolean;
      executablePath?: string;
      args: string[];
    } = {
      headless,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        ...(headless ? ["--disable-gpu"] : ["--window-size=1280,860"]),
      ],
    };
    if (target.executablePath !== undefined) {
      launchOptions.executablePath = target.executablePath;
    }

    const traceMode = target.evidence?.trace ?? "off";
    let browser: CDPBrowser | null = null;
    let context: CDPBrowserContext | null = null;
    let tracingActive = false;

    try {
      browser = await CDPBrowser.launch(launchOptions);
      context = await browser.newContext(contextOptions) as unknown as CDPBrowserContext;
      await applySessionStorageReplay(context, target);

      if (traceMode !== "off") {
        await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
        tracingActive = true;
      }

      const page = await context.newPage() as unknown as CDPPage;
      const signals = new WebSignalCollector(page, target);
      const protocolEvents: Array<{ method: string; params: Record<string, unknown>; receivedAt: string }> = [];
      let protocolTruncated = false;
      const safeUrl = (value: unknown) => {
        if (typeof value !== "string") return undefined;
        try {
          const url = new URL(value);
          url.username = "";
          url.password = "";
          return redactText(url.href);
        } catch { return redactText(value); }
      };
      for (const method of ["Network.requestWillBeSent", "Network.responseReceived", "Network.loadingFailed", "Page.frameNavigated"]) {
        page.getSession().on(method, event => {
          const raw = event.params as Record<string, unknown> | undefined;
          if (!raw) return;
          if (protocolEvents.length >= 5000) { protocolTruncated = true; return; }
          const request = raw.request as Record<string, unknown> | undefined;
          const response = raw.response as Record<string, unknown> | undefined;
          const frame = raw.frame as Record<string, unknown> | undefined;
          protocolEvents.push({ method, receivedAt: new Date().toISOString(), params: {
            ...(typeof raw.requestId === "string" ? { requestId: raw.requestId } : {}),
            ...(typeof raw.type === "string" ? { resourceType: raw.type } : {}),
            ...(typeof request?.method === "string" ? { requestMethod: request.method } : {}),
            ...(safeUrl(request?.url) ? { url: safeUrl(request?.url) } : {}),
            ...(safeUrl(response?.url) ? { url: safeUrl(response?.url) } : {}),
            ...(safeUrl(frame?.url) ? { url: safeUrl(frame?.url) } : {}),
            ...(typeof response?.status === "number" ? { status: response.status } : {}),
            ...(typeof raw.errorText === "string" ? { errorText: redactText(raw.errorText) } : {}),
          } });
        });
      }

      // Register network & WebSocket guards BEFORE first navigation
      await installNetworkGuard(context, target, (sig) => signals.pushSignal(sig));
      await signals.install();

      const response = await page.goto(target.entryPoint, { waitUntil: "domcontentloaded" });
      await assertSessionAuthenticated(page, target, response?.status() ?? null);

      const sessionId = `web_${Date.now().toString(36)}`;
      const browserVersion = await browser.fetchVersion();
      const adapterInfo: AdapterInfo = {
        ...this.info,
        runtimeVersion: `chromium-${browserVersion}`,
      };

      const evidenceRunDir = path.join(
        target.evidence?.outputDir ?? "reports",
        "evidence",
        target.evidence?.runId ?? sessionId,
      );
      const resolveScreenshotMasks = async (additional: readonly string[] = []) => {
        return resolvePageScreenshotMasks(page, [...(target.evidence?.screenshotMasks ?? []), ...additional]);
      };
      const scrollLimitedLocations = new Set<string>();
      const activeContext = context;

      // Session object with lastSnapshot for form filling
      const session = {
        lastSnapshot: null as StateSnapshot | null,
      };

      const liveFrameListeners = new Set<
        (frame: { readonly data: string; readonly mimeType: string; readonly url: string }) => void
      >();
      let screencastActive = false;
      let lastFrameSentAt = 0;
      let frameCaptureBusy = false;
      let frameTask: Promise<void> | null = null;

      const startScreencastIfNeeded = async () => {
        if (screencastActive) return;
        screencastActive = true;
        try {
          const cdpSess = page.getSession();
          cdpSess.on("Page.screencastFrame", (evt) => {
            const params = evt.params as { data?: string; sessionId?: number } | undefined;
            const frameSessionId = params?.sessionId;
            if (typeof frameSessionId === "number") {
              void cdpSess.send("Page.screencastFrameAck", { sessionId: frameSessionId }).catch(() => {});
            }
            const now = Date.now();
            if (params?.data && liveFrameListeners.size > 0 && !frameCaptureBusy && now - lastFrameSentAt >= 300) {
              lastFrameSentAt = now;
              frameCaptureBusy = true;
              frameTask = (async () => {
                // A raw screencast frame bypasses screenshot masking. Replace it with a masked
                // viewport capture whenever sensitive elements are present; drop it on errors.
                const { locators } = await resolveScreenshotMasks();
                const frameObj = locators.length > 0
                  ? { data: (await page.screenshot({ type: "png", mask: locators })).toString("base64"),
                      mimeType: "image/png", url: page.url() }
                  : { data: params.data!, mimeType: "image/jpeg", url: page.url() };
                for (const fn of liveFrameListeners) {
                  try { fn(frameObj); } catch { /* isolate listener errors */ }
                }
              })().catch(() => { /* Fail closed: never emit an unmasked frame. */ })
                .finally(() => { frameCaptureBusy = false; frameTask = null; });
            }
          });
          await cdpSess.send("Page.startScreencast", {
            format: "jpeg",
            quality: 60,
            maxWidth: 1280,
            maxHeight: 800,
            everyNthFrame: 2,
          });
        } catch {
          screencastActive = false;
        }
      };

      return {
        sessionId,
        adapterInfo,

        async getSafetyCoverage(): Promise<readonly SafetyProtection[]> {
          return [
            { name: "http-interception", active: true, required: true },
            { name: "websocket-connection-guard", active: true, required: true },
            { name: "browser-service-workers-blocked", active: true, required: true },
            {
              name: "redirect-hop-validation",
              active: true,
              required: false,
              reason: "Validated via response/frame listeners; OS-level egress firewall outside browser",
            },
            {
              name: "webrtc-webtransport-egress-guard",
              active: false,
              required: false,
              reason: "CDP routing does not intercept WebRTC, WebTransport, or native OS sockets",
            },
          ];
        },

        async discover(): Promise<StateSnapshot> {
          const currentUrl = page.url();
          const alreadyLimited = scrollLimitedLocations.has(currentUrl);
          const snap = await discoverWebSnapshot(
            page,
            alreadyLimited ? { maxScrollAttempts: 0 } : undefined,
          );
          if (snap.scrollLimitReached === true) {
            scrollLimitedLocations.add(currentUrl);
          }
          // Store last snapshot for form filling field resolution
          (session as any).lastSnapshot = snap;
          return snap;
        },

        async isSelectorVisible(selector: string): Promise<boolean> {
          return page.locator(selector).isVisible();
        },

        async resolveNode(node: UniversalNode): Promise<UniversalNode | null> {
          return resolveAndVerifyWebNode(page, node);
        },

        async executeAction(node: UniversalNode, action: UIAction): Promise<InteractionExecutionResult> {
          return executeWebAction({
            page,
            node,
            action,
            signals,
            highlightElement: !headless || target.liveStream === true,
          });
        },

        async navigate(url: string): Promise<void> {
          await page.goto(url, { waitUntil: "domcontentloaded" });
          // Wait for SPA hydration / initial auth redirect up to ~2.5s instead of fixed blind wait
          const hydrateDeadline = Date.now() + 2500;
          let sawInteractive = false;
          while (Date.now() < hydrateDeadline) {
            const state = await page
              .evaluate(`(() => ({
                ready: document.readyState,
                interactive: document.querySelectorAll('button, a[href], input, select, textarea, form, [role="button"], [role="link"]').length,
                textLen: (document.body?.innerText || '').trim().length
              }))()`)
              .catch(() => ({ ready: "complete", interactive: 0, textLen: 0 })) as {
              ready: string;
              interactive: number;
              textLen: number;
            };
            if (state.interactive > 0) {
              sawInteractive = true;
              break;
            }
            if (state.ready === "complete" && state.textLen > 0 && Date.now() > hydrateDeadline - 1500) {
              break;
            }
            await page.waitForTimeout(100);
          }
          await page.waitForTimeout(sawInteractive ? 200 : 100);
          await assertSessionAuthenticated(page, target, null);
        },

        async captureScreenshot(label: string): Promise<string | null> {
          if (target.evidence?.screenshots === false) {
            return null;
          }
          mkdirSync(evidenceRunDir, { recursive: true });
          const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
          const outPath = path.join(evidenceRunDir, `${safeLabel}.png`);
          const { locators: maskLocators } = await resolveScreenshotMasks();
          const pngBuffer = await page.screenshot({
            mask: maskLocators,
            fullPage: false,
          });
          // Verify valid PNG structure via pngjs before writing
          PNG.sync.read(pngBuffer);
          writeFileSync(outPath, pngBuffer);
          return outPath;
        },

        async captureScreenshotEvidence(options: {
          actionId?: string;
          targetId: string;
          captureMode: ScreenshotEvidence["captureMode"];
          url?: string;
          element?: UniversalNode;
          maskSelectors?: readonly string[];
        }): Promise<ScreenshotEvidence | null> {
          if (target.evidence?.screenshots === false) {
            return null;
          }
          mkdirSync(evidenceRunDir, { recursive: true });

          const captureCounter = (globalThis as any).__screenshotCounter ?? 0;
          (globalThis as any).__screenshotCounter = captureCounter + 1;
          const evidenceId = `screenshot_${options.targetId}_${(captureCounter + 1).toString().padStart(4, "0")}`;
          const safeLabel = `${options.captureMode}_${options.actionId ?? "none"}_${Date.now()}`;
          const requestedFormat = (target.evidence?.screenshotConfig?.format ?? "png") as "png" | "jpeg";
          const quality = target.evidence?.screenshotConfig?.quality ?? 85;
          const fullPage = target.evidence?.screenshotConfig?.fullPage ?? false;
          const elementRegion = target.evidence?.screenshotConfig?.elementRegion ?? true;
          const { locators: maskLocators, selectors: appliedMaskSelectors } = await resolveScreenshotMasks(options.maskSelectors);
          // The CDP mask implementation is pixel-based and uses PNG. Preserve privacy even when JPEG was requested.
          const format = maskLocators.length > 0 ? "png" : requestedFormat;
          const filename = `${safeLabel}.${format}`;
          const filePath = path.join(evidenceRunDir, filename);

          // Capture screenshot
          const screenshotOptions: any = {
            mask: maskLocators.length > 0 ? maskLocators : undefined,
            fullPage: fullPage,
            type: format,
            quality: format === "jpeg" ? quality : undefined,
          };

          let pngBuffer: Buffer;
          let width: number;
          let height: number;

          if (options.captureMode === "element-region" && options.element?.bounds && elementRegion) {
            // Element region capture via clipping
            const bounds = options.element.bounds;
            pngBuffer = await page.screenshot({
              ...screenshotOptions,
              clip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
            });
            width = Math.round(bounds.width);
            height = Math.round(bounds.height);
          } else {
            pngBuffer = await page.screenshot(screenshotOptions);
            if (format === "png") {
              const metadata = PNG.sync.read(pngBuffer);
              width = metadata.width;
              height = metadata.height;
            } else {
              const vp = page.viewportSize();
              width = vp?.width ?? 1280;
              height = vp?.height ?? 720;
            }
          }

          // Verify valid PNG when capturing in PNG format
          if (format === "png") {
            PNG.sync.read(pngBuffer);
          }

          // Write file
          writeFileSync(filePath, pngBuffer);

          // Compute SHA256
          const sha256 = createHash("sha256").update(pngBuffer).digest("hex");

          // Get device scale factor
          const deviceScaleFactor: number = await page.evaluate("window.devicePixelRatio").catch(() => 1) as number;

          // Get viewport
          const viewport = page.viewportSize() ?? undefined;

          const redactionRegions = maskLocators.length > 0
            ? appliedMaskSelectors.map((s) => ({ selector: s, reason: "sensitive-content" }))
            : undefined;

          // Safely extract origin from URL
          let pageId: string | undefined;
          if (options.url) {
            try {
              pageId = new URL(options.url).origin;
            } catch {
              // Invalid URL (e.g., about:blank), leave undefined
            }
          }

          const result: any = {
            evidenceId,
            runId: options.targetId,
            targetId: options.targetId,
            pageId,
            frameId: undefined,
            capturedAt: new Date().toISOString(),
            url: options.url,
            viewport: viewport ?? undefined,
            deviceScaleFactor,
            captureMode: options.captureMode,
            redactionApplied: maskLocators.length > 0,
            redactionRegions,
            sha256,
            filePath,
            width,
            height,
            format,
          };
          if (options.actionId !== undefined) {
            result.actionId = options.actionId;
          }
          return result;
        },

        async restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
          try {
            const res = await page.goto(target.entryPoint, { waitUntil: "domcontentloaded" });
            await assertSessionAuthenticated(page, target, res?.status() ?? null);
            return { ok: true };
          } catch (err) {
            return {
              ok: false,
              reason: err instanceof Error ? err.message : String(err),
            };
          }
        },

        drainProtocolEvents() {
          const events = protocolEvents.splice(0);
          return { events, truncated: protocolTruncated };
        },

        async collectDiagnostics(options: CollectDiagnosticsOptions): Promise<SessionDiagnostics> {
          let tracePath: string | undefined;
          if (tracingActive) {
            tracingActive = false;
            if (traceMode === "on-failure" && !options.hasFailures) {
              await activeContext.tracing.stop().catch(() => {});
            } else {
              mkdirSync(evidenceRunDir, { recursive: true });
              const outTracePath = path.join(evidenceRunDir, "trace.json");
              await activeContext.tracing.stop({ path: outTracePath });
              tracePath = outTracePath;
            }
          }
          const snap = signals.getDiagnosticsSnapshot();
          return {
            network: snap.network,
            console: snap.console,
            ...(tracePath !== undefined ? { tracePath } : {}),
          };
        },

        subscribeLiveFrames(
          listener: (frame: { readonly data: string; readonly mimeType: string; readonly url: string }) => void,
        ): () => void {
          liveFrameListeners.add(listener);
          void startScreencastIfNeeded();
          return () => {
            liveFrameListeners.delete(listener);
          };
        },

        async dispose(): Promise<void> {
          if (screencastActive) {
            screencastActive = false;
            await page.getSession().send("Page.stopScreencast").catch(() => {});
          }
          await frameTask;
          liveFrameListeners.clear();
          if (tracingActive) {
            tracingActive = false;
            await activeContext.tracing.stop().catch(() => {});
          }
          await context?.close().catch(() => {});
          await browser?.close().catch(() => {});
        },
      };
    } catch (err) {
      if (tracingActive && context !== null) {
        tracingActive = false;
        await context.tracing.stop().catch(() => {});
      }
      await context?.close().catch(() => {});
      await browser?.close().catch(() => {});
      throw err;
    }
  }
}
