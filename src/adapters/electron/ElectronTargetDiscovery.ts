/**
 * Electron Target Discovery
 * Discovers and selects appropriate renderer targets in Electron applications
 */

import { CDPConnection } from "../web/cdp/connection.js";

export interface ElectronTargetInfo {
  readonly targetId: string;
  readonly type: "page" | "browser" | "devtools" | "service_worker" | "shared_worker" | "other";
  readonly title: string;
  readonly url: string;
  readonly attached: boolean;
  readonly browserContextId?: string;
  readonly openerId?: string;
  readonly isRendererPage: boolean;
  readonly isDevToolsPage: boolean;
}

export interface ElectronTargetFilter {
  readonly includeDevTools?: boolean;
  readonly includeServiceWorkers?: boolean;
  readonly urlFilter?: (url: string) => boolean;
}

export class ElectronTargetDiscovery {
  private connection: CDPConnection;

  constructor(connection: CDPConnection) {
    this.connection = connection;
  }

  async discover(filter?: ElectronTargetFilter): Promise<ElectronTargetInfo[]> {
    const response = await this.connection.send("Target.getTargets");
    const targetInfos = (response.result?.targetInfos || []) as any[];

    return targetInfos
      .map((t) => this.mapTarget(t))
      .filter((t) => {
        if (!filter) return true;
        if (!filter.includeDevTools && t.isDevToolsPage) return false;
        if (!filter.includeServiceWorkers && t.type === "service_worker") return false;
        if (filter.urlFilter && !filter.urlFilter(t.url)) return false;
        return true;
      });
  }

  async findRendererPage(filter?: ElectronTargetFilter): Promise<ElectronTargetInfo | null> {
    const targets = await this.discover(filter);
    return targets.find((t) => t.isRendererPage) || null;
  }

  async findAllRendererPages(filter?: ElectronTargetFilter): Promise<ElectronTargetInfo[]> {
    const targets = await this.discover(filter);
    return targets.filter((t) => t.isRendererPage);
  }

  async findDevToolsPage(): Promise<ElectronTargetInfo | null> {
    const targets = await this.discover({ includeDevTools: true });
    return targets.find((t) => t.isDevToolsPage) || null;
  }

  async findBrowserTarget(): Promise<ElectronTargetInfo | null> {
    const response = await this.connection.send("Target.getTargets");
    const targetInfos = (response.result?.targetInfos || []) as any[];
    const browser = targetInfos.find((t) => t.type === "browser");
    return browser ? this.mapTarget(browser) : null;
  }

  async waitForRendererPage(
    filter?: ElectronTargetFilter,
    timeout = 10000,
    interval = 200
  ): Promise<ElectronTargetInfo> {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const page = await this.findRendererPage(filter);
      if (page) return page;
      await new Promise((r) => setTimeout(r, interval));
    }
    throw new Error(`Timeout waiting for renderer page${filter?.urlFilter ? " matching filter" : ""}`);
  }

  private mapTarget(t: any): ElectronTargetInfo {
    const isDevTools = t.url?.startsWith("devtools://") ?? false;
    const isRendererPage = t.type === "page" && !!t.url && !isDevTools;

    return {
      targetId: t.targetId,
      type: t.type === "browser" ? "browser" : t.type === "page" ? "page" : "other",
      title: t.title ?? "",
      url: t.url ?? "",
      attached: t.attached ?? false,
      browserContextId: t.browserContextId,
      openerId: t.openerId,
      isRendererPage,
      isDevToolsPage: isDevTools,
    };
  }
}