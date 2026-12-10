/**
 * Electron CDP Adapter
 * Main adapter integrating renderer CDP, V8 Inspector, and native capabilities
 */

import { CDPConnection } from "../web/cdp/connection.js";
import { checkEmbeddedNativeFallback, openEmbeddedNativeFallback } from "../embedded-native-fallback.js";
import { ElectronCapabilityDetector, ElectronCapabilities } from "./ElectronCapabilityDetector.js";
import { ElectronTargetDiscovery, ElectronTargetInfo } from "./ElectronTargetDiscovery.js";
import { ElectronSessionManager, ElectronSession } from "./ElectronSessionManager.js";
import { ElectronV8Inspector } from "./ElectronV8Inspector.js";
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
import { CDPPage } from "../web/cdp/page.js";
import { resolveScreenshotMasks } from "../web/screenshot-masks.js";
import { CDPLocator } from "../web/cdp/locator.js";
import { CDPSession } from "../web/cdp/connection.js";
import {
  ELECTRON_CDP_CAPABILITIES,
  getElectronSafetyProtections,
} from "./capabilities.js";

export interface ElectronCDPAdapterConfig {
  readonly cdpEndpoint: string;
  readonly v8InspectorEndpoint?: string;
  readonly enableV8Inspector?: boolean;
  readonly confirmRemote?: boolean;
}

export class ElectronCDPAdapter implements PlatformAdapter {
  readonly info: AdapterInfo = {
    kind: "electron-cdp",
    platform: "macos",
    version: "0.1.0",
    capabilities: ELECTRON_CDP_CAPABILITIES,
  };

  private config: ElectronCDPAdapterConfig;
  private capabilities: ElectronCapabilities | null = null;
  private connection: CDPConnection | null = null;
  private v8Inspector: ElectronV8Inspector | null = null;
  private targetDiscovery: ElectronTargetDiscovery | null = null;
  private sessionManager: ElectronSessionManager | null = null;

  constructor(config: ElectronCDPAdapterConfig) {
    this.config = config;
  }

  async checkAvailability(target: TargetDescriptor): Promise<{ readonly available: boolean; readonly details: readonly string[] }> {
    const configuredEndpoint = target.cdpEndpoint ?? this.config.cdpEndpoint;
    if (!configuredEndpoint?.trim()) {
      return checkEmbeddedNativeFallback(target);
    }
    const endpointCheck = validateElectronCdpEndpoint(
      configuredEndpoint,
      target.safety.confirmRemote,
    );
    if (!endpointCheck.valid || endpointCheck.url === undefined) {
      return {
        available: false,
        details: [endpointCheck.reason ?? "Invalid CDP endpoint"],
      };
    }

    // Detect capabilities
    try {
      this.capabilities = await ElectronCapabilityDetector.detect(
        endpointCheck.url,
        target.v8InspectorEndpoint,
      );
    } catch (e) {
      console.warn("[ElectronCDPAdapter] Capability detection failed:", e);
    }

    const details = [
      `Configured Electron CDP endpoint: ${endpointCheck.url}`,
      `Electron: ${this.capabilities?.electronVersion ?? "unknown"}`,
      `Chromium: ${this.capabilities?.chromiumVersion ?? "unknown"}`,
      "Renderer CDP domains: " + this.formatDomains(this.capabilities?.rendererCDP),
      "V8 Inspector: " + (this.capabilities?.v8Inspector.available ? "available" : "unavailable"),
      "Native OS menus, OS dialogs, file pickers, and IPC guards are UNAVAILABLE via CDP.",
    ];

    return {
      available: true,
      details,
    };
  }

  private formatDomains(domains: ElectronCapabilities["rendererCDP"] | undefined): string {
    if (!domains) return "unknown";
    const supported = Object.entries(domains).filter(([, v]) => v).map(([k]) => k);
    const unsupported = Object.entries(domains).filter(([, v]) => !v).map(([k]) => k);
    return `supported=[${supported.join(", ")}] unsupported=[${unsupported.join(", ")}]`;
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    if (!(target.cdpEndpoint ?? this.config.cdpEndpoint)?.trim()) {
      return openEmbeddedNativeFallback(target, { ...this.info, platform: target.platform }, "electron-cdp");
    }
    const endpointCheck = validateElectronCdpEndpoint(
      target.cdpEndpoint ?? this.config.cdpEndpoint,
      target.safety.confirmRemote ?? this.config.confirmRemote ?? false,
    );
    if (!endpointCheck.valid || endpointCheck.url === undefined) {
      throw new RunBlockedError("ELECTRON_CDP_INVALID_ENDPOINT", endpointCheck.reason ?? "Invalid CDP endpoint");
    }

    // Initialize CDP connection
    this.connection = new CDPConnection({});
    await this.connection.connect(endpointCheck.url);

    this.targetDiscovery = new ElectronTargetDiscovery(this.connection);
    this.sessionManager = new ElectronSessionManager(this.connection);

    // Initialize V8 Inspector if available
    if (this.config.enableV8Inspector !== false && target.v8InspectorEndpoint) {
      try {
        this.v8Inspector = new ElectronV8Inspector(target.v8InspectorEndpoint);
        await this.v8Inspector.connect();
      } catch (e) {
        console.warn("[ElectronCDPAdapter] V8 Inspector connection failed:", e);
      }
    }

    // Find renderer page
    const pageTarget = await this.targetDiscovery.findRendererPage();
    if (!pageTarget) {
      throw new RunBlockedError("ELECTRON_NO_RENDERER_PAGE", "No renderer page found");
    }

    // Attach to renderer page
    const rendererSession = await this.sessionManager.attachToTarget(pageTarget);

    // Create CDPPage for the renderer session
    const cdpSession = CDPSession.fromAttached(
      this.connection,
      rendererSession.sessionId,
      rendererSession.targetId,
    );

    const knownPages = new Set<CDPPage>();
    let disconnected = false;
    this.connection.on("disconnected", () => {
      disconnected = true;
    });

    const activePage = new CDPPage(
      {
        pages: () => [...knownPages],
        on: () => {},
        off: () => {},
      } as any,
      cdpSession,
      {}
    );
    knownPages.add(activePage);

    // Set URL from target info
    (activePage as any)._url = pageTarget.url;

    // Initialize page without navigating to about:blank
    await activePage.initialize({ skipInitialNavigation: true });
    await activePage.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});

    const collectorsByPage = new Map<CDPPage, WebSignalCollector>();
    const ensureCollector = async (p: CDPPage): Promise<WebSignalCollector> => {
      const existing = collectorsByPage.get(p);
      if (existing !== undefined) return existing;
      const collector = new WebSignalCollector(p, target, { closePopups: false });
      collectorsByPage.set(p, collector);
      await collector.install();
      return collector;
    };

    const mainCollector = await ensureCollector(activePage);

    // Install network guard
    const mockContext = {
      pages: () => [...knownPages],
      on: () => {},
      off: () => {},
      route: async (url: string | RegExp | ((url: string) => boolean), handler: (route: any) => Promise<void>) => {
        await activePage.route(url, handler);
      },
      routeWebSocket: async (url: string | RegExp | ((url: string) => boolean), handler: (route: any) => Promise<void>) => {
        await activePage.routeWebSocket(url, handler);
      },
    };

    await installNetworkGuard(mockContext as any, target, (sig) => {
      const currentCollector = collectorsByPage.get(activePage) ?? mainCollector;
      currentCollector.pushSignal(sig);
    });

    const nodePageOwner = new Map<string, CDPPage>();

    const activeConnection = this.connection;
    const activeSessionManager = this.sessionManager;
    const activeV8Inspector = this.v8Inspector;

    activeConnection.on("Target.targetDestroyed", (evt) => {
      const destroyedId = evt.params?.targetId;
      if (destroyedId === rendererSession.targetId) {
        disconnected = true;
      }
      for (const p of knownPages) {
        if (p.getSession().getTargetId() === destroyedId) {
          (p as unknown as { closed: boolean }).closed = true;
        }
      }
    });

    activeConnection.on("Target.targetCreated", async (evt) => {
      const info = evt.params?.targetInfo as ElectronTargetInfo | undefined;
      if (!info || info.type !== "page" || info.url.startsWith("devtools://")) return;
      if (info.targetId === rendererSession.targetId) return;
      if ([...knownPages].some((p) => p.getSession().getTargetId() === info.targetId)) return;
      try {
        const childSession = await activeSessionManager.attachToTarget(info, true);
        const childCdpSession = CDPSession.fromAttached(activeConnection, childSession.sessionId, info.targetId);
        const childPage = new CDPPage(mockContext as any, childCdpSession, {});
        (childPage as unknown as { _url: string })._url = info.url;
        await childPage.initialize({ skipInitialNavigation: true });
        knownPages.add(childPage);
        await ensureCollector(childPage);
      } catch {
        // Child window may have closed before attach
      }
    });
    await activeConnection.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});

    const sessionId = `electron_${Date.now().toString(36)}`;
    const adapterInfo: AdapterInfo = {
      ...this.info,
      platform: target.platform,
      runtimeVersion: `electron-cdp-${this.capabilities?.electronVersion ?? "unknown"}`,
    };

    return {
      sessionId,
      adapterInfo,

      async getSafetyCoverage(): Promise<readonly SafetyProtection[]> {
        return getElectronSafetyProtections();
      },

      async discover(): Promise<StateSnapshot> {
        const livePages = [...knownPages].filter((p) => !p.isClosed());
        if (livePages.length === 0) {
          return { location: "disconnected", stateHash: "electron_no_pages", nodes: [] };
        }

        const allNodes: UniversalNode[] = [];
        const locations: string[] = [];

        for (const p of livePages) {
          await p.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => {});
          await ensureCollector(p);
          const snap = await discoverWebSnapshot(p, { maxScrollAttempts: 2 }).catch(async () => {
            if (p.isClosed()) return null;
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
        const ownerPage = nodePageOwner.get(node.key) ?? activePage;
        if (ownerPage.isClosed()) return null;
        return resolveAndVerifyWebNode(ownerPage, node);
      },

      async executeAction(node: UniversalNode, action: UIAction): Promise<InteractionExecutionResult> {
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

        const collector = await ensureCollector(ownerPage);
        const prePages = new Set<CDPPage>(knownPages);

        try {
          const res = await executeWebAction({
            page: ownerPage,
            node,
            action,
            signals: collector,
          });

          if (res.succeeded && res.signals.length === 0) {
            for (let i = 0; i < 8; i += 1) {
              const newChild = [...knownPages].find((p) => !prePages.has(p) && !p.isClosed());
              if (newChild !== undefined) {
                await newChild.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => {});
                await ensureCollector(newChild).catch(() => {});
                knownPages.add(newChild);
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
          if (ownerPage.isClosed() || disconnected || !activeConnection.isConnected()) {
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
                  detail: "Electron CDP target disconnected during interaction",
                  inClickedSubtree: false,
                  error: {
                    code: "CDP_DISCONNECTED",
                    category: "cdp-disconnect",
                    message: "Electron renderer target closed or disconnected",
                    source: "application",
                  },
                },
              ],
            };
          }

          return res;
        } catch (err) {
          if (ownerPage.isClosed() || disconnected || !activeConnection.isConnected()) {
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
        if (activePage.isClosed() || target.evidence?.screenshots === false) {
          return null;
        }
        try {
          // Check if Page.captureScreenshot is supported
          if (!rendererSession.domains.page) {
            console.warn("[ElectronCDPAdapter] Page.captureScreenshot not supported");
            return null;
          }
          const { locators: maskLocators } = await resolveScreenshotMasks(activePage, target.evidence?.screenshotMasks);
          const buf = await activePage.screenshot({ mask: maskLocators, timeout: 2500 });
          return buf.toString("base64");
        } catch {
          return null;
        }
      },

      async restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
        return { ok: false, reason: "Electron CDP does not manage external application restart" };
      },

      async dispose(): Promise<void> {
        await activeSessionManager?.detachAll().catch(() => {});
        await activeV8Inspector?.disconnect().catch(() => {});
        await activeConnection?.disconnect().catch(() => {});
      },
    };
  }
}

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
