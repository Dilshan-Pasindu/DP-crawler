/**
 * CDP Browser Context Implementation
 */

import type {
  BrowserContext,
  BrowserContextOptions,
  Page,
  PageOptions,
  Route,
  WebSocketRoute,
  Cookie,
  CDPResponse,
  CDPEvent,
  Tracing,
  TracingOptions,
} from "./types.js";
import { CDPBrowser } from "./browser.js";
import { CDPSession } from "./connection.js";
import { CDPPage } from "./page.js";
import { CDPTracing } from "./tracing.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";

interface RouteHandler {
  url: string | RegExp | ((url: string) => boolean);
  handler: (route: Route) => Promise<void>;
}

interface WSRouteHandler {
  url: string | RegExp | ((url: string) => boolean);
  handler: (route: WebSocketRoute) => Promise<void>;
}

export class CDPBrowserContext implements BrowserContext {
  private _pages = new Set<CDPPage>();
  private closed = false;
  private routeHandlers = new Map<string, RouteHandler>();
  private wsRouteHandlers = new Map<string, WSRouteHandler>();
  private initScripts: Array<{ script: string; arg?: unknown }> = [];
  private extraHeaders: Record<string, string> = {};
  private offline = false;
  private permissions = new Set<string>();
  private viewport: { width: number; height: number } | null = null;
  private _tracing: CDPTracing;

  constructor(
    private readonly browser: CDPBrowser,
    private readonly session: CDPSession,
    private readonly options: BrowserContextOptions = {},
  ) {
    this._tracing = new CDPTracing(this);
    this.viewport = options.viewport ?? { width: 1280, height: 720 };
    this.extraHeaders = options.extraHTTPHeaders ?? {};
    this.offline = options.offline ?? false;
    if (options.permissions) {
      for (const perm of options.permissions) {
        this.permissions.add(perm);
      }
    }
    if (options.storageState) {
      // Storage state will be applied when pages are created
    }
  }

  // Method to match BrowserContext interface
  pages(): Page[] {
    return Array.from(this._pages) as unknown as Page[];
  }

  get tracing(): Tracing {
    return this._tracing;
  }

  async newPage(options: PageOptions = {}): Promise<CDPPage> {
    if (this.closed) {
      throw new Error("Context is closed");
    }

    const page = new CDPPage(this, this.session, options);
    await page.initialize();
    this._pages.add(page);

    // Replay only on the recorded origin, before application scripts execute.
    if (this.options.storageState) {
      const raw = typeof this.options.storageState === "string"
        ? JSON.parse(await readFile(this.options.storageState, "utf8")) : this.options.storageState;
      const state = z.object({
        cookies: z.array(z.object({
          name: z.string(), value: z.string(), domain: z.string(), path: z.string(),
          expires: z.number().default(-1), httpOnly: z.boolean().default(false),
          secure: z.boolean().default(false), sameSite: z.enum(["Strict", "Lax", "None"]).default("Lax"),
        })).default([]),
        origins: z.array(z.object({ origin: z.string().url(), localStorage: z.array(z.object({ name: z.string(), value: z.string() })) })).default([]),
      }).parse(raw);
      await page.addCookies(state.cookies);
      await page.addInitScript(`(origins) => {
        const saved = origins.find(item => item.origin === location.origin);
        if (saved) for (const entry of saved.localStorage) localStorage.setItem(entry.name, entry.value);
      }`, state.origins);
    }

    // Apply init scripts
    for (const { script, arg } of this.initScripts) {
      await page.addInitScript(script, arg);
    }

    // Apply viewport
    if (this.viewport) {
      await page.setViewportSize(this.viewport);
    }

    // Apply extra headers
    if (Object.keys(this.extraHeaders).length > 0) {
      await page.setExtraHTTPHeaders(this.extraHeaders);
    }

    // Apply offline mode
    if (this.offline) {
      await page.setOffline(true);
    }

    // Apply permissions
    for (const perm of this.permissions) {
      await page.grantPermissions([perm]);
    }

    // Apply route handlers
    for (const handler of this.routeHandlers.values()) {
      await page.route(handler.url, handler.handler);
    }

    // Apply WS route handlers
    for (const handler of this.wsRouteHandlers.values()) {
      await page.routeWebSocket(handler.url, handler.handler);
    }

    return page;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const page of this._pages) {
      await page.close().catch(() => {});
    }
    this._pages.clear();

    await this.session.detach();
    this.browser.removeContext(this);
  }

  async route(
    url: string | RegExp | ((url: string) => boolean),
    handler: (route: Route) => Promise<void>,
  ): Promise<void> {
    const key = typeof url === "string" ? url : url.toString();
    this.routeHandlers.set(key, { url, handler });

    for (const page of this._pages) {
      await page.route(url, handler).catch(() => {});
    }
  }

  async unroute(
    url: string | RegExp | ((url: string) => boolean),
    handler?: (route: Route) => Promise<void>,
  ): Promise<void> {
    const key = typeof url === "string" ? url : url.toString();
    if (handler) {
      // Would need to track individual handlers
      this.routeHandlers.delete(key);
    } else {
      this.routeHandlers.delete(key);
    }

    for (const page of this._pages) {
      await page.unroute(url, handler).catch(() => {});
    }
  }

  async routeWebSocket(
    url: string | RegExp | ((url: string) => boolean),
    handler: (route: WebSocketRoute) => Promise<void>,
  ): Promise<void> {
    const key = typeof url === "string" ? url : url.toString();
    this.wsRouteHandlers.set(key, { url, handler });

    for (const page of this._pages) {
      await page.routeWebSocket(url, handler).catch(() => {});
    }
  }

  async addInitScript(script: string, arg?: unknown): Promise<void> {
    this.initScripts.push({ script, arg });
    for (const page of this._pages) {
      await page.addInitScript(script, arg).catch(() => {});
    }
  }

  async cookies(urls?: string | string[]): Promise<Cookie[]> {
    // Get cookies from all pages and merge
    const allCookies = new Map<string, Cookie>();
    for (const page of this._pages) {
      const cookies = await page.getCookies(urls);
      for (const cookie of cookies) {
        const key = `${cookie.domain}${cookie.path}${cookie.name}`;
        allCookies.set(key, cookie);
      }
    }
    return Array.from(allCookies.values());
  }

  async addCookies(cookies: Cookie[]): Promise<void> {
    for (const page of this._pages) {
      await page.addCookies(cookies).catch(() => {});
    }
  }

  async clearCookies(): Promise<void> {
    for (const page of this._pages) {
      await page.clearCookies().catch(() => {});
    }
  }

  async grantPermissions(permissions: string[], options?: { origin?: string }): Promise<void> {
    for (const perm of permissions) {
      this.permissions.add(perm);
    }
    for (const page of this._pages) {
      await page.grantPermissions(permissions, options).catch(() => {});
    }
  }

  async clearPermissions(): Promise<void> {
    this.permissions.clear();
    for (const page of this._pages) {
      await page.clearPermissions().catch(() => {});
    }
  }

  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    this.extraHeaders = { ...this.extraHeaders, ...headers };
    for (const page of this._pages) {
      await page.setExtraHTTPHeaders(headers).catch(() => {});
    }
  }

  async setOffline(offline: boolean): Promise<void> {
    this.offline = offline;
    for (const page of this._pages) {
      await page.setOffline(offline).catch(() => {});
    }
  }

  async setGeolocation(geolocation: { latitude: number; longitude: number }): Promise<void> {
    for (const page of this._pages) {
      await page.setGeolocation(geolocation).catch(() => {});
    }
  }

  async storageState(options?: { path?: string }): Promise<object> {
    // Return storage state from first page
    const page = this._pages.values().next().value;
    if (page) {
      return page.storageState(options);
    }
    return { cookies: [], origins: [] };
  }

  isClosed(): boolean {
    return this.closed;
  }

  getSession(): CDPSession {
    return this.session;
  }

  getBrowser(): CDPBrowser {
    return this.browser;
  }

  removePage(page: CDPPage): void {
    this._pages.delete(page);
  }

  // Missing BrowserContext methods
  async newCDPSession(page?: Page): Promise<CDPSession> {
    const targetId =
      page !== undefined && "getSession" in page && typeof (page as unknown as CDPPage).getSession === "function"
        ? (page as unknown as CDPPage).getSession().getTargetId()
        : null;
    const session = new CDPSession(this.session.getConnection());
    await session.initialize(targetId ?? undefined);
    return session;
  }

  async routeFromHAR(har: string | object, options?: { update?: boolean; updateContent?: string | RegExp }): Promise<void> {
    // Not implemented for CDP
  }

  serviceWorkers(): any[] {
    return [];
  }

  setDefaultNavigationTimeout(timeout: number): void {
    // Not implemented for CDP
  }

  setDefaultTimeout(timeout: number): void {
    // Not implemented for CDP
  }

  // EventEmitter compatibility methods
  private eventListeners = new Map<string, Set<Function>>();

  on(event: string, listener: Function): this {
    const listeners = this.eventListeners.get(event) || new Set();
    listeners.add(listener);
    this.eventListeners.set(event, listeners);
    return this;
  }

  off(event: string, listener: Function): this {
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

  emit(event: string, ...args: any[]): boolean {
    const listeners = this.eventListeners.get(event);
    if (!listeners) return false;
    for (const listener of listeners) {
      listener(...args);
    }
    return true;
  }

  exposeBinding(name: string, bindingFunction: Function, options?: { needsHandle?: boolean }): void {
    // Not implemented for CDP
  }

  // Required by BrowserContext interface
  backgroundPages(): Page[] {
    return [];
  }

  exposeFunction(name: string, callbackFunction: Function): Promise<void> {
    // Not implemented for CDP
    return Promise.resolve();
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
}