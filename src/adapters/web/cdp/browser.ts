/**
 * CDP Browser Implementation
 */

import type { Browser, BrowserContext, BrowserContextOptions, LaunchOptions, PageOptions, TracingOptions, Page, CDPResponse, CDPEvent } from "./types.js";
import { CDPConnection, CDPSession, resolveChromiumExecutablePath } from "./connection.js";
import { CDPBrowserContext } from "./context.js";

export class CDPBrowser implements Browser {
  private connection: CDPConnection;
  private _contexts = new Set<CDPBrowserContext>();
  private closed = false;

  constructor(connection: CDPConnection) {
    this.connection = connection;
  }

  static async launch(options: LaunchOptions = {}): Promise<CDPBrowser> {
    const connection = new CDPConnection(options);
    await connection.connect();
    return new CDPBrowser(connection);
  }

  static async connectOverCDP(endpointUrl: string): Promise<CDPBrowser> {
    const connection = new CDPConnection({});
    await connection.connect(endpointUrl);
    const browser = new CDPBrowser(connection);
    const targetsRes = await connection.send("Target.getTargets").catch(() => null);
    const targetInfos = Array.isArray(targetsRes?.result?.targetInfos)
      ? (targetsRes.result.targetInfos as Array<{ targetId?: string; type?: string; url?: string }>)
      : [];
    const pageTarget = targetInfos.find(
      (t) => t.type === "page" && typeof t.targetId === "string" && !t.url?.startsWith("devtools://"),
    );
    const session = new CDPSession(connection);
    if (pageTarget?.targetId) {
      await session.initialize(pageTarget.targetId);
    } else {
      await session.initialize();
    }
    const defaultContext = new CDPBrowserContext(browser, session, {});
    browser._contexts.add(defaultContext);
    return browser;
  }

  static executablePath(): string {
    const resolved = resolveChromiumExecutablePath();
    if (resolved) {
      return resolved;
    }
    throw new Error("Chromium executable not found. Set CHROMIUM_PATH or install Chrome/Chromium.");
  }

  version(): string {
    // Will be populated after first connection
    return "unknown";
  }

  async newContext(options: BrowserContextOptions = {}): Promise<BrowserContext> {
    if (this.closed) {
      throw new Error("Browser is closed");
    }

    const session = new CDPSession(this.connection);
    await session.initialize();

    const context = new CDPBrowserContext(this, session, options);
    this._contexts.add(context);

    return context;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    // Close all contexts
    for (const context of this._contexts) {
      await context.close().catch(() => {});
    }
    this._contexts.clear();

    await this.connection.disconnect();
  }

  isConnected(): boolean {
    return this.connection.isConnected();
  }

  // EventEmitter compatibility methods
  private eventListeners = new Map<string, Set<Function>>();

  on(event: string, listener: Function): this {
    // Handle "disconnected" event specifically
    if (event === "disconnected") {
      this.connection.on("disconnected", listener as () => void);
      return this;
    }
    const listeners = this.eventListeners.get(event) || new Set();
    listeners.add(listener);
    this.eventListeners.set(event, listeners);
    return this;
  }

  off(event: string, listener: Function): this {
    if (event === "disconnected") {
      this.connection.off("disconnected", listener as () => void);
      return this;
    }
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.delete(listener);
    }
    return this;
  }

  once(event: string, listener: Function): this {
    const onceListener = (...args: any[]) => {
      this.off(event, onceListener);
      listener(...args);
    };
    return this.on(event, onceListener);
  }

  addListener(event: string, listener: Function): this {
    return this.on(event, listener);
  }

  removeAllListeners(event?: string): this {
    if (event) {
      this.eventListeners.delete(event);
    } else {
      this.eventListeners.clear();
    }
    return this;
  }

  removeListener(event: string, listener: Function): this {
    return this.off(event, listener);
  }

  prependListener(event: string, listener: Function): this {
    return this.on(event, listener);
  }

  prependOnceListener(event: string, listener: Function): this {
    return this.once(event, listener);
  }

  eventNames(): string[] {
    return Array.from(this.eventListeners.keys());
  }

  listenerCount(event: string): number {
    return this.eventListeners.get(event)?.size ?? 0;
  }

  listeners(event: string): Function[] {
    return Array.from(this.eventListeners.get(event) ?? []);
  }

  rawListeners(event: string): Function[] {
    return this.listeners(event);
  }

  contexts(): BrowserContext[] {
    return Array.from(this._contexts);
  }

  async newPage(options?: PageOptions): Promise<Page> {
    const context = await this.newContext();
    return context.newPage(options);
  }

  async newCDPSession(): Promise<any> {
    const session = new CDPSession(this.connection);
    await session.initialize();
    return session;
  }

  async startTracing(page: Page, options?: TracingOptions): Promise<void> {
    // Not implemented
  }

  async stopTracing(): Promise<Buffer> {
    // Not implemented
    return Buffer.from("");
  }

  getConnection(): CDPConnection {
    return this.connection;
  }

  removeContext(context: CDPBrowserContext): void {
    this._contexts.delete(context);
  }

  async fetchVersion(): Promise<string> {
    try {
      const result = await this.connection.send("Browser.getVersion");
      return result.result?.product as string ?? "unknown";
    } catch {
      return "unknown";
    }
  }
}

/**
 * Browser Context Defaults
 */
export const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
export const DEFAULT_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";