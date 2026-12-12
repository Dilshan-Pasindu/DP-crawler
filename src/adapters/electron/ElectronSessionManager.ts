/**
 * Electron Session Manager
 * Manages flattened CDP sessions for Electron renderer targets
 */

import { CDPConnection, CDPSession } from "../web/cdp/connection.js";
import { ElectronTargetInfo } from "./ElectronTargetDiscovery.js";

export interface ElectronSession {
  readonly sessionId: string;
  readonly targetId: string;
  readonly targetInfo: ElectronTargetInfo;
  readonly domains: {
    readonly runtime: boolean;
    readonly page: boolean;
    readonly dom: boolean;
    readonly network: boolean;
    readonly accessibility: boolean;
    readonly log: boolean;
    readonly console: boolean;
    readonly input: boolean;
  };
  send(method: string, params?: Record<string, unknown>, timeout?: number): Promise<any>;
  detach(): Promise<void>;
}

export class ElectronSessionManager {
  private connection: CDPConnection;
  private sessions = new Map<string, ElectronSession>();

  constructor(connection: CDPConnection) {
    this.connection = connection;
  }

  async attachToTarget(targetInfo: ElectronTargetInfo, enableDomains = true): Promise<ElectronSession> {
    const attachResult = await this.connection.send("Target.attachToTarget", {
      targetId: targetInfo.targetId,
      flatten: true,
    });

    const rawSessionId = attachResult.result?.sessionId;
    if (typeof rawSessionId !== "string" || rawSessionId.length === 0) {
      throw new Error(`Failed to attach to target ${targetInfo.targetId}`);
    }
    const sessionId = rawSessionId;

    const session = CDPSession.fromAttached(this.connection, sessionId, targetInfo.targetId);

    let domains = {
      runtime: false,
      page: false,
      dom: false,
      network: false,
      accessibility: false,
      log: false,
      console: false,
      input: false,
    };

    if (enableDomains) {
      domains = await this.enableDomains(session);
    }

    const electronSession: ElectronSession = {
      sessionId,
      targetId: targetInfo.targetId,
      targetInfo,
      domains,
      send: (method, params, timeout) => session.send(method, params, timeout),
      detach: async () => {
        await this.detachSession(sessionId, targetInfo.targetId);
      },
    };

    this.sessions.set(sessionId, electronSession);
    return electronSession;
  }

  private async enableDomains(session: CDPSession): Promise<ElectronSession["domains"]> {
    const domains = {
      runtime: false,
      page: false,
      dom: false,
      network: false,
      accessibility: false,
      log: false,
      console: false,
      input: false,
    };

    const domainTests = [
      { key: "runtime", method: "Runtime.enable" },
      { key: "page", method: "Page.enable" },
      { key: "dom", method: "DOM.enable" },
      { key: "network", method: "Network.enable" },
      { key: "accessibility", method: "Accessibility.enable" },
      { key: "log", method: "Log.enable" },
      { key: "console", method: "Console.enable" },
      { key: "input", method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 0, y: 0, modifiers: 0, timestamp: Date.now() / 1000 } },
    ];

    for (const { key, method, params } of domainTests) {
      try {
        await session.send(method, params);
        (domains as any)[key] = true;
      } catch (e) {
        // Domain not supported
      }
    }

    // Try Target.setAutoAttach for auto-attaching to new targets
    try {
      await session.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    } catch {}

    return domains;
  }

  async detachSession(sessionId: string, targetId: string): Promise<void> {
    try {
      await this.connection.send("Target.detachFromTarget", { targetId, sessionId });
    } catch (e) {
      console.warn(`[ElectronSessionManager] Detach failed: ${e}`);
    }
    this.sessions.delete(sessionId);
  }

  getSession(sessionId: string): ElectronSession | undefined {
    return this.sessions.get(sessionId);
  }

  getAllSessions(): ElectronSession[] {
    return Array.from(this.sessions.values());
  }

  async detachAll(): Promise<void> {
    for (const session of this.sessions.values()) {
      await session.detach();
    }
    this.sessions.clear();
  }
}