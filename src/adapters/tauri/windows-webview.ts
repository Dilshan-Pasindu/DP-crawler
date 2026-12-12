import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { CDPBrowser } from "../web/cdp/browser.js";
import type { Browser, Page } from "../web/cdp/types.js";
import { CDPBrowserContext } from "../web/cdp/context.js";
import { CDPPage } from "../web/cdp/page.js";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type InteractionExecutionResult,
  type SafetyProtection,
  type StateSnapshot,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../../model/index.js";
import { validateElectronCdpEndpoint } from "../electron/cdp.js";
import { discoverWebSnapshot } from "../web/discovery.js";
import { executeWebAction, resolveAndVerifyWebNode } from "../web/interaction.js";
import { installNetworkGuard } from "../web/network-guard.js";
import { WebSignalCollector } from "../web/signals.js";
import { resolveScreenshotMasks } from "../web/screenshot-masks.js";
import { getTauriSafetyProtections } from "./capabilities.js";
import type {
  TauriEndpointValidation,
  TauriPlatformBridge,
  TauriWebViewRuntimeProbe,
} from "./contracts.js";

/**
 * Checks whether Microsoft Edge WebView2 runtime directories exist on Windows.
 */
export function detectWindowsWebView2Runtime(): {
  readonly installed: boolean;
  readonly version?: string;
  readonly reason: string;
} {
  if (process.platform !== "win32") {
    return {
      installed: false,
      reason: `Windows WebView2 runtime check requires win32 host (current: ${process.platform})`,
    };
  }

  const candidateBases = [
    path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft\\EdgeWebView\\Application"),
    path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft\\EdgeWebView\\Application"),
  ];

  for (const base of candidateBases) {
    if (!existsSync(base)) continue;
    try {
      const entries = readdirSync(base).filter((entry) => /^\d+\.\d+/.test(entry));
      if (entries.length > 0) {
        return {
          installed: true,
          version: entries.sort().at(-1) ?? "unknown",
          reason: `Detected WebView2 Runtime under ${base}`,
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    installed: false,
    reason: "Microsoft Edge WebView2 Runtime not found in standard Program Files directories",
  };
}

/**
 * Validates WebView2 remote debugging configuration and target identity.
 */
export function validateWebView2DebugEndpoint(target: TargetDescriptor): TauriEndpointValidation {
  if (target.cdpEndpoint === undefined || target.cdpEndpoint.trim().length === 0) {
    return {
      valid: false,
      debuggingEnabled: false,
      reason:
        "WebView2 debugging attachment is not enabled (missing cdpEndpoint; launch target with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>)",
    };
  }

  const check = validateElectronCdpEndpoint(target.cdpEndpoint, target.safety.confirmRemote);
  if (!check.valid || check.url === undefined) {
    return {
      valid: false,
      debuggingEnabled: true,
      reason: check.reason ?? "Invalid WebView2 cdpEndpoint",
    };
  }

  return {
    valid: true,
    debuggingEnabled: true,
    endpointUrl: check.url,
    reason: "WebView2 debugging endpoint validated",
  };
}

export const windowsTauriBridge: TauriPlatformBridge = {
  async probe(target: TargetDescriptor): Promise<TauriWebViewRuntimeProbe> {
    const runtime = detectWindowsWebView2Runtime();
    const endpoint = validateWebView2DebugEndpoint(target);

    if (process.platform !== "win32") {
      return {
        platform: "windows",
        runtimeDetected: false,
        runtimeKind: "webview2",
        appIdentified: target.entryPoint.length > 0,
        appIdentifier: target.processIdentity ?? target.id,
        cdpAvailable: false,
        status: "UNPROVEN",
        details: [runtime.reason, endpoint.reason],
      };
    }

    return {
      platform: "windows",
      runtimeDetected: runtime.installed,
      runtimeKind: "webview2",
      ...(runtime.version !== undefined ? { runtimeVersion: runtime.version } : {}),
      appIdentified: target.entryPoint.length > 0,
      appIdentifier: target.processIdentity ?? target.id,
      cdpAvailable: runtime.installed && endpoint.valid,
      status: runtime.installed && endpoint.valid ? "PARTIALLY_PROVEN" : "BLOCKED_ENVIRONMENT",
      details: [runtime.reason, endpoint.reason],
    };
  },

  async openSession(target: TargetDescriptor, baseInfo: AdapterInfo): Promise<AdapterSession> {
    const runtime = detectWindowsWebView2Runtime();
    if (!runtime.installed) {
      throw new RunBlockedError("WEBVIEW2_RUNTIME_UNAVAILABLE", runtime.reason);
    }

    const endpoint = validateWebView2DebugEndpoint(target);
    if (!endpoint.valid || endpoint.endpointUrl === undefined) {
      throw new RunBlockedError("WEBVIEW2_DEBUGGING_DISABLED", endpoint.reason);
    }

    let browser: Browser;
    try {
      browser = await CDPBrowser.connectOverCDP(endpoint.endpointUrl);
    } catch (err) {
      throw new RunBlockedError(
        "WEBVIEW2_ATTACH_FAILED",
        `Failed to attach to WebView2 CDP endpoint ${endpoint.endpointUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let disconnected = false;
    browser.on("disconnected", () => {
      disconnected = true;
    });

    try {
      const contexts = browser.contexts() as unknown as CDPBrowserContext[];
      const context = contexts[0];
      if (context === undefined) {
        throw new RunBlockedError("WEBVIEW2_NO_CONTEXT", "WebView2 target exposed no browser contexts.");
      }

      const pages = context.pages() as unknown as CDPPage[];
      const page = pages[0];
      if (page === undefined) {
        throw new RunBlockedError("WEBVIEW2_NO_PAGE", "WebView2 target has no active page.");
      }

      const signals = new WebSignalCollector(page, target);
      await signals.install();
      await installNetworkGuard(context, target, (sig) => signals.pushSignal(sig));

      const sessionId = `tauri_win_${Date.now().toString(36)}`;
      const adapterInfo: AdapterInfo = {
        ...baseInfo,
        platform: "windows",
        runtimeVersion: `webview2-${runtime.version ?? browser.version()}`,
      };
      const evidenceRunDir = path.join(
        target.evidence?.outputDir ?? "reports",
        "evidence",
        target.evidence?.runId ?? sessionId,
      );

      return {
        sessionId,
        adapterInfo,

        async getSafetyCoverage(): Promise<readonly SafetyProtection[]> {
          return getTauriSafetyProtections("windows");
        },

        async discover(): Promise<StateSnapshot> {
          if (disconnected) {
            throw new RunBlockedError("WEBVIEW2_DISCONNECTED", "WebView2 CDP connection closed.");
          }
          return discoverWebSnapshot(page, { maxScrollAttempts: 2 });
        },

        async resolveNode(node: UniversalNode): Promise<UniversalNode | null> {
          if (disconnected) return null;
          return resolveAndVerifyWebNode(page, node);
        },

        async executeAction(node: UniversalNode, action: UIAction): Promise<InteractionExecutionResult> {
          if (disconnected) {
            return {
              attempted: true,
              succeeded: false,
              obscured: false,
              unstable: false,
              dispatchMayHaveHappened: true,
              signals: [
                {
                  kind: "process-crash",
                  targetKey: node.key,
                  detail: "WebView2 CDP disconnected",
                  inClickedSubtree: false,
                  error: {
                    code: "WEBVIEW2_DISCONNECTED",
                    category: "cdp-disconnect",
                    message: "WebView2 CDP connection lost",
                    source: "application",
                  },
                },
              ],
            };
          }
          return executeWebAction({ page, node, action, signals });
        },

        async captureScreenshot(label: string): Promise<string | null> {
          if (disconnected || target.evidence?.screenshots === false) return null;
          mkdirSync(evidenceRunDir, { recursive: true });
          const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
          const outPath = path.join(evidenceRunDir, `${safeLabel}.png`);
          const { locators: maskLocators } = await resolveScreenshotMasks(page, target.evidence?.screenshotMasks);
          const buf = await page.screenshot({ mask: maskLocators });
          PNG.sync.read(buf);
          writeFileSync(outPath, buf);
          return outPath;
        },

        async restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
          return { ok: false, reason: "Tauri WebView2 does not manage native process restart" };
        },

        async dispose(): Promise<void> {
          await browser.close().catch(() => {});
        },
      };
    } catch (err) {
      await browser.close().catch(() => {});
      throw err;
    }
  },

  getSafetyProtections() {
    return getTauriSafetyProtections("windows");
  },
};
