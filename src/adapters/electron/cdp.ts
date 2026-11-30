import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { PNG } from "pngjs";
import {
  RunBlockedError,
  type AdapterInfo,
  type AdapterSession,
  type InteractionExecutionResult,
  type PlatformAdapter,
  type SafetyProtection,
  type StateSnapshot,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../../model/index.js";
import { discoverWebSnapshot } from "../web/discovery.js";
import { executeWebAction, resolveAndVerifyWebNode } from "../web/interaction.js";
import { installNetworkGuard } from "../web/network-guard.js";
import { WebSignalCollector } from "../web/signals.js";
import {
  ELECTRON_CDP_CAPABILITIES,
  getElectronSafetyProtections,
} from "./capabilities.js";

/**
 * Validates that a configured CDP debugging endpoint is well-formed and respects remote safety rules.
 */
export function validateElectronCdpEndpoint(
  endpoint: string | undefined,
  confirmRemote: boolean,
): { readonly valid: boolean; readonly url?: string; readonly reason?: string } {
  if (endpoint === undefined || endpoint.trim().length === 0) {
    return {
      valid: false,
      reason: "Electron CDP adapter requires an external target cdpEndpoint (e.g. http://127.0.0.1:9222 or ws://127.0.0.1:...)",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return { valid: false, reason: `Invalid Electron cdpEndpoint URL: ${endpoint}` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    return { valid: false, reason: `Unsupported CDP endpoint protocol: ${parsed.protocol}` };
  }

  const isLocal =
    parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
  if (!isLocal && !confirmRemote) {
    return {
      valid: false,
      reason: `Remote CDP endpoint (${parsed.origin}) blocked because confirmRemote is false`,
    };
  }

  return { valid: true, url: parsed.toString() };
}

/**
 * Electron renderer CDP adapter connecting strictly to an externally running Electron
 * application via its configured DevTools debugging endpoint.
 * Does not claim native OS menu, OS dialog, or IPC interception support.
 */
export class ElectronCdpAdapter implements PlatformAdapter {
  readonly info: AdapterInfo = {
    kind: "electron-cdp",
    platform: "macos",
    version: "0.1.0",
    capabilities: ELECTRON_CDP_CAPABILITIES,
  };

  async checkAvailability(target: TargetDescriptor): Promise<{
    readonly available: boolean;
    readonly details: readonly string[];
  }> {
    const endpointCheck = validateElectronCdpEndpoint(
      target.cdpEndpoint,
      target.safety.confirmRemote,
    );
    if (!endpointCheck.valid || endpointCheck.url === undefined) {
      return {
        available: false,
        details: [endpointCheck.reason ?? "Invalid CDP endpoint"],
      };
    }

    const exePath = chromium.executablePath();
    if (!existsSync(exePath)) {
      return {
        available: false,
        details: [`Playwright client runtime not found at ${exePath}`],
      };
    }

    return {
      available: true,
      details: [
        `Configured Electron CDP endpoint: ${endpointCheck.url}`,
        "Renderer CDP only; native OS menus, OS dialogs, file pickers, and IPC guards are UNAVAILABLE.",
      ],
    };
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    const endpointCheck = validateElectronCdpEndpoint(
      target.cdpEndpoint,
      target.safety.confirmRemote,
    );
    if (!endpointCheck.valid || endpointCheck.url === undefined) {
      throw new RunBlockedError("ELECTRON_CDP_INVALID_ENDPOINT", endpointCheck.reason ?? "Invalid CDP endpoint");
    }

    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP(endpointCheck.url);
    } catch (err) {
      throw new RunBlockedError(
        "ELECTRON_CDP_CONNECT_FAILED",
        `Failed to attach to Electron CDP endpoint ${endpointCheck.url}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    let disconnected = false;
    browser.on("disconnected", () => {
      disconnected = true;
    });

    try {
      const contexts = browser.contexts();
      const context: BrowserContext | undefined = contexts[0];
      if (context === undefined) {
        throw new RunBlockedError("ELECTRON_NO_CONTEXT", "Connected Electron CDP target exposed no browser contexts.");
      }

      const waitForInitialPage = async (): Promise<Page> => {
        let candidate: Page | undefined;
        for (let i = 0; i < 40; i += 1) {
          const existing = context.pages().find((p) => !p.isClosed());
          if (existing !== undefined) {
            candidate = existing;
            const url = existing.url();
            if (url !== "" && url !== "about:blank") {
              await existing.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
              return existing;
            }
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        if (candidate !== undefined) {
          await candidate.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => {});
          return candidate;
        }
        throw new RunBlockedError("ELECTRON_NO_RENDERER_PAGE", "Electron CDP target has no renderer page.");
      };

      let activePage: Page = await waitForInitialPage();
      const collectorsByPage = new Map<Page, WebSignalCollector>();

      const ensureCollector = async (p: Page): Promise<WebSignalCollector> => {
        const existing = collectorsByPage.get(p);
        if (existing !== undefined) return existing;
        const collector = new WebSignalCollector(p, target, { closePopups: false });
        collectorsByPage.set(p, collector);
        await collector.install();
        return collector;
      };

      const mainCollector = await ensureCollector(activePage);
      await installNetworkGuard(context, target, (sig) => {
        const currentCollector = collectorsByPage.get(activePage) ?? mainCollector;
        currentCollector.pushSignal(sig);
      });

      const knownPages = new Set<Page>(context.pages());
      const nodePageOwner = new Map<string, Page>();

      context.on("page", (childPage) => {
        if (!knownPages.has(childPage)) {
          knownPages.add(childPage);
          const currentCollector = collectorsByPage.get(activePage) ?? mainCollector;
          currentCollector.pushSignal({
            kind: "popup",
            detail: `Child Electron renderer window opened: ${childPage.url()}`,
            inClickedSubtree: false,
          });
        }
        void ensureCollector(childPage).catch(() => {});
      });

      const sessionId = `electron_${Date.now().toString(36)}`;
      const adapterInfo: AdapterInfo = {
        ...this.info,
        platform: target.platform,
        runtimeVersion: `electron-cdp-${browser.version()}`,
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
          return getElectronSafetyProtections();
        },

        async discover(): Promise<StateSnapshot> {
          if (disconnected) {
            throw new RunBlockedError("CDP_DISCONNECTED", "Electron CDP connection was closed.");
          }

          const livePages = context.pages().filter((p) => !p.isClosed());
          if (livePages.length === 0) {
            return {
              location: "disconnected",
              stateHash: "electron_no_pages",
              nodes: [],
            };
          }

          const allNodes: UniversalNode[] = [];
          const locations: string[] = [];

          for (const p of livePages) {
            knownPages.add(p);
            await p.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => {});
            await ensureCollector(p);
            const snap = await discoverWebSnapshot(p, { maxScrollAttempts: 2 }).catch(async () => {
              if (disconnected || p.isClosed()) return null;
              await new Promise((r) => setTimeout(r, 150));
              return discoverWebSnapshot(p, { maxScrollAttempts: 2 }).catch(() => null);
            });
            if (snap !== null) {
              locations.push(snap.location);
              for (const n of snap.nodes) {
                nodePageOwner.set(n.key, p);
                allNodes.push(n);
              }
            }
          }

          return {
            location: locations[0] ?? activePage.url(),
            stateHash: `electron_${livePages.length}_${allNodes.map((n) => n.key).join(",")}`,
            nodes: allNodes,
          };
        },

        async resolveNode(node: UniversalNode): Promise<UniversalNode | null> {
          if (disconnected) return null;
          const ownerPage = nodePageOwner.get(node.key) ?? activePage;
          if (ownerPage.isClosed()) return null;
          return resolveAndVerifyWebNode(ownerPage, node);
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
                  detail: "Electron CDP disconnected before action",
                  inClickedSubtree: false,
                  error: {
                    code: "CDP_DISCONNECTED",
                    category: "cdp-disconnect",
                    message: "Electron CDP connection lost",
                    source: "application",
                  },
                },
              ],
            };
          }

          const ownerPage = nodePageOwner.get(node.key) ?? activePage;
          if (ownerPage.isClosed()) {
            return {
              attempted: false,
              succeeded: false,
              obscured: false,
              unstable: true,
              dispatchMayHaveHappened: false,
              unsupportedReason: "unstable-control",
              signals: [],
            };
          }

          activePage = ownerPage;
          const collector = await ensureCollector(ownerPage);
          const prePages = new Set(context.pages());

          try {
            const res = await executeWebAction({
              page: ownerPage,
              node,
              action,
              signals: collector,
            });
            if (res.succeeded && res.signals.length === 0) {
              for (let i = 0; i < 8; i += 1) {
                const newChild = context.pages().find((p) => !prePages.has(p) && !p.isClosed());
                if (newChild !== undefined) {
                  await newChild.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => {});
                  await ensureCollector(newChild).catch(() => {});
                  return {
                    ...res,
                    signals: [
                      ...res.signals,
                      {
                        kind: "popup",
                        targetKey: node.key,
                        detail: `Child Electron renderer window opened: ${newChild.url()}`,
                        inClickedSubtree: false,
                      },
                    ],
                  };
                }
                await new Promise((r) => setTimeout(r, 50));
              }
            }
            if (disconnected) {
              return {
                attempted: true,
                succeeded: false,
                obscured: false,
                unstable: false,
                dispatchMayHaveHappened: true,
                signals: [
                  ...res.signals,
                  {
                    kind: "process-crash",
                    targetKey: node.key,
                    detail: "Electron CDP disconnected during interaction",
                    inClickedSubtree: false,
                    error: {
                      code: "CDP_DISCONNECTED",
                      category: "cdp-disconnect",
                      message: "Electron CDP disconnected during interaction",
                      source: "application",
                    },
                  },
                ],
              };
            }
            return res;
          } catch (err) {
            if (disconnected || ownerPage.isClosed()) {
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
                    detail: err instanceof Error ? err.message : String(err),
                    inClickedSubtree: false,
                    error: {
                      code: "CDP_DISCONNECTED",
                      category: "cdp-disconnect",
                      message: err instanceof Error ? err.message : String(err),
                      source: "application",
                    },
                  },
                ],
              };
            }
            throw err;
          }
        },

        async captureScreenshot(label: string): Promise<string | null> {
          if (disconnected || activePage.isClosed() || target.evidence?.screenshots === false) {
            return null;
          }
          try {
            const maskLocators = (target.evidence?.screenshotMasks ?? []).map((s) => activePage.locator(s));
            const buf = await activePage.screenshot({ mask: maskLocators, timeout: 2500 });
            PNG.sync.read(buf);
            mkdirSync(evidenceRunDir, { recursive: true });
            const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
            const outPath = path.join(evidenceRunDir, `${safeLabel}.png`);
            writeFileSync(outPath, buf);
            return outPath;
          } catch {
            return null;
          }
        },

        async restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
          return { ok: false, reason: "Electron CDP does not manage external application restart" };
        },

        async dispose(): Promise<void> {
          // Disconnect Playwright CDP client without force-terminating external Electron processes
          await browser.close().catch(() => {});
        },
      };
    } catch (err) {
      await browser.close().catch(() => {});
      throw err;
    }
  }
}
