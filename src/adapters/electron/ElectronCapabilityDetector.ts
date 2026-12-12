/**
 * Electron Capability Detector
 * Detects which CDP/V8 Inspector domains are available in the target Electron instance
 */

import { WebSocket } from "ws";
import { CDPConnection, CDPSession } from "../web/cdp/connection.js";

export interface ElectronCapabilities {
  readonly rendererCDP: {
    readonly target: boolean;
    readonly runtime: boolean;
    readonly page: boolean;
    readonly dom: boolean;
    readonly network: boolean;
    readonly accessibility: boolean;
    readonly log: boolean;
    readonly console: boolean;
    readonly input: boolean;
  };
  readonly v8Inspector: {
    readonly available: boolean;
    readonly runtime: boolean;
    readonly debugger: boolean;
    readonly console: boolean;
    readonly profiler: boolean;
  };
  readonly webContentsDebugger: {
    readonly available: boolean;
  };
  readonly electronVersion: string;
  readonly chromiumVersion: string;
  readonly platform: string;
}

const DOMAIN_TESTS = {
  rendererCDP: {
    target: "Target.getTargets",
    runtime: "Runtime.enable",
    page: "Page.enable",
    dom: "DOM.enable",
    network: "Network.enable",
    accessibility: "Accessibility.enable",
    log: "Log.enable",
    console: "Console.enable",
    input: "Input.dispatchMouseEvent",
  },
};

export class ElectronCapabilityDetector {
  private constructor() {}

  static async detect(
    cdpEndpoint: string,
    v8InspectorEndpoint?: string
  ): Promise<ElectronCapabilities> {
    // Test renderer CDP
    const rendererCDP = await this.testRendererCDP(cdpEndpoint);

    // Test V8 Inspector if available
    const v8Inspector = v8InspectorEndpoint
      ? await this.testV8Inspector(v8InspectorEndpoint)
      : { available: false, runtime: false, debugger: false, console: false, profiler: false };

    // Test webContents.debugger (requires app cooperation)
    const webContentsDebugger = { available: false };

    // Get version info
    const { electronVersion, chromiumVersion } = await this.getVersions(cdpEndpoint);

    return {
      rendererCDP,
      v8Inspector,
      webContentsDebugger,
      electronVersion,
      chromiumVersion,
      platform: process.platform,
    };
  }

  private static async testRendererCDP(endpoint: string): Promise<ElectronCapabilities["rendererCDP"]> {
    const conn = new CDPConnection();
    const results: Record<keyof ElectronCapabilities["rendererCDP"], boolean> = {
      target: false,
      runtime: false,
      page: false,
      dom: false,
      network: false,
      accessibility: false,
      log: false,
      console: false,
      input: false,
    };

    try {
      await conn.connect(endpoint);

      // Test Target domain (browser level)
      try {
        await conn.send("Target.getTargets");
        results.target = true;
      } catch {}

      // Test attaching to a page target and checking domains
      try {
        const targets = await conn.send("Target.getTargets");
        const targetInfos = Array.isArray(targets.result?.targetInfos)
          ? (targets.result.targetInfos as Array<{ targetId?: string; type?: string; url?: string }>)
          : [];
        const pageTarget = targetInfos.find(
          (t) => t.type === "page" && typeof t.url === "string" && !t.url.startsWith("devtools://"),
        );

        if (pageTarget?.targetId) {
          const attach = await conn.send("Target.attachToTarget", {
            targetId: pageTarget.targetId,
            flatten: true,
          });
          const sessionId = typeof attach.result?.sessionId === "string" ? attach.result.sessionId : undefined;

          if (sessionId) {
            const session = CDPSession.fromAttached(conn, sessionId, pageTarget.targetId);
            // Test each domain on the flattened session
            for (const [key, method] of Object.entries(DOMAIN_TESTS.rendererCDP)) {
              if (key === "target") continue; // Already tested
              try {
                await session.send(method, {}, 3000);
                results[key as keyof ElectronCapabilities["rendererCDP"]] = true;
              } catch {}
            }

            await conn.send("Target.detachFromTarget", { targetId: pageTarget.targetId, sessionId });
          }
        }
      } catch {}

      await conn.disconnect();
    } catch (e) {
      console.warn("[ElectronCapabilityDetector] CDP test failed:", e);
    }

    return results;
  }

  private static async testV8Inspector(endpoint: string): Promise<ElectronCapabilities["v8Inspector"]> {
    const conn = new InspectorConnection();
    const results = { available: false, runtime: false, debugger: false, console: false, profiler: false };

    try {
      await conn.connect(endpoint);
      results.available = true;

      const tests = [
        { key: "runtime", method: "Runtime.enable", test: async () => {
          await conn.send("Runtime.enable");
          await conn.send("Runtime.evaluate", { expression: "1", returnByValue: true });
        }},
        { key: "debugger", method: "Debugger.enable", test: async () => conn.send("Debugger.enable") },
        { key: "console", method: "Console.enable", test: async () => conn.send("Console.enable") },
        { key: "profiler", method: "Profiler.enable", test: async () => conn.send("Profiler.enable") },
      ];

      for (const t of tests) {
        try {
          await t.test();
          (results as any)[t.key] = true;
        } catch {}
      }

      await conn.disconnect();
    } catch (e) {
      console.warn("[ElectronCapabilityDetector] V8 Inspector test failed:", e);
    }

    return results;
  }

  private static async getVersions(cdpEndpoint: string): Promise<{ electronVersion: string; chromiumVersion: string }> {
    const conn = new CDPConnection();
    let electronVersion = "unknown";
    let chromiumVersion = "unknown";

    try {
      await conn.connect(cdpEndpoint);
      const targets = await conn.send("Target.getTargets");
      const targetInfos = Array.isArray(targets.result?.targetInfos)
        ? (targets.result.targetInfos as Array<{ targetId?: string; type?: string }>)
        : [];
      const browserTarget = targetInfos.find((t) => t.type === "browser");
      if (browserTarget?.targetId) {
        const attach = await conn.send("Target.attachToTarget", { targetId: browserTarget.targetId, flatten: true });
        const sessionId = typeof attach.result?.sessionId === "string" ? attach.result.sessionId : undefined;
        if (sessionId) {
          const session = CDPSession.fromAttached(conn, sessionId, browserTarget.targetId);
          const result = await session.send("Browser.getVersion", {});
          const version = typeof result.result?.product === "string" ? result.result.product : "";
          // Parse Electron/Chromium version from product string like "Electron/35.0.0 Chrome/118.0.5993.70"
          const electronMatch = version.match(/Electron\/([\d.]+)/);
          const chromeMatch = version.match(/Chrome\/([\d.]+)/);
          if (electronMatch?.[1]) electronVersion = electronMatch[1];
          if (chromeMatch?.[1]) chromiumVersion = chromeMatch[1];
          await conn.send("Target.detachFromTarget", { targetId: browserTarget.targetId, sessionId });
        }
      }
      await conn.disconnect();
    } catch (e) {
      console.warn("[ElectronCapabilityDetector] Version detection failed:", e);
    }

    return { electronVersion, chromiumVersion };
  }
}

// Simple V8 Inspector connection for capability detection
class InspectorConnection {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }>();

  async connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("open", resolve);
      this.ws.on("error", reject);
      this.ws.on("message", (data: Buffer) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.id !== undefined) {
            const p = this.pendingRequests.get(msg.id);
            if (p) { clearTimeout(p.timeout); this.pendingRequests.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
          }
        } catch {}
      });
    });
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeout = 10000): Promise<any> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("Not connected");
    const id = ++this.messageId;
    const msg: any = { id, method, params }; if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pendingRequests.delete(id); reject(new Error(`Timeout: ${method}`)); }, timeout);
      this.pendingRequests.set(id, { resolve, reject, timeout: t });
      this.ws!.send(JSON.stringify(msg));
    });
  }

  async disconnect() { this.ws?.close(); }
}