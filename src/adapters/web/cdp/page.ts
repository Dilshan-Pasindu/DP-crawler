/**
 * CDP Page Implementation
 */

import type {
  Page,
  PageOptions,
  NavigateOptions,
  ScreenshotOptions,
  LocatorOptions,
  Response,
  Request,
  ConsoleMessage,
  Dialog,
  Frame,
  FrameLocator,
  Keyboard,
  Mouse,
  Touchscreen,
  Accessibility,
  Coverage,
  ClickOptions,
  FillOptions,
  SelectOptionOptions,
  FocusOptions,
  WaitForSelectorOptions,
  EvaluateOptions,
  Route,
  WebSocketRoute,
  RouteContinueOptions,
  RouteFulfillOptions,
  RouteAbortOptions,
  ElementHandle,
  JSHandle,
  AriaRole,
  CDPEvent,
  Cookie,
  BindingCall,
} from "./types.js";
import { CDPBrowserContext } from "./context.js";
import { CDPSession } from "./connection.js";
import { CDPFrame } from "./frame.js";
import { CDPLocator } from "./locator.js";
import { CDPKeyboard } from "./keyboard.js";
import { CDPMouse } from "./mouse.js";
import { CDPTouchscreen } from "./touchscreen.js";
import { CDPAccessibility } from "./accessibility.js";
import { CDPCoverage } from "./coverage.js";
import { CDPResponse } from "./response.js";
import { CDPRequest } from "./request.js";
import { CDPDialog } from "./dialog.js";
import { CDPJSHandle } from "./js-handle.js";
import { generateId } from "./connection.js";
import { PNG } from "pngjs";

interface FrameNavigationEvent {
  frameId: string;
  url: string;
  loaderId: string;
  errorText?: string;
}

interface RequestWillBeSentEvent {
  requestId: string;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    postData?: string;
    hasPostData: boolean;
  };
  frameId: string;
  loaderId: string;
  documentURL: string;
}

interface RequestWillBeSentExtraInfoEvent {
  requestId: string;
  headers: Record<string, string>;
}

interface ResponseReceivedEvent {
  requestId: string;
  response: {
    url: string;
    status: number;
    statusText: string;
    headers: Record<string, string>;
    mimeType: string;
    fromDiskCache: boolean;
    fromServiceWorker: boolean;
    timing: {
      requestTime: number;
      proxyStart?: number;
      proxyEnd?: number;
      dnsStart?: number;
      dnsEnd?: number;
      connectStart?: number;
      connectEnd?: number;
      sslStart?: number;
      sslEnd?: number;
      sendStart?: number;
      sendEnd?: number;
      receiveHeadersEnd?: number;
    };
  };
  frameId: string;
  loaderId: string;
}

interface LoadingFailedEvent {
  requestId: string;
  errorText: string;
  canceled: boolean;
  blockedReason?: string;
}

interface ConsoleAPICalledEvent {
  type: string;
  args: Array<{ type: string; value?: unknown; description?: string; objectId?: string }>;
  timestamp: number;
  stackTrace?: { callFrames: Array<{ url: string; lineNumber: number; columnNumber: number }> };
}

interface DialogOpenedEvent {
  type: string;
  message: string;
  defaultValue?: string;
}

export class CDPPage implements Page {
  private closed = false;
  private _url = "about:blank";
  private _mainFrame: CDPFrame;
  private _frames = new Map<string, CDPFrame>();
  private _frameIdToFrame = new Map<string, CDPFrame>();
  private consoleListeners = new Set<(msg: ConsoleMessage) => void>();
  private responseListeners = new Set<(response: Response) => void>();
  private requestFailedListeners = new Set<(request: Request) => void>();
  private dialogListeners = new Set<(dialog: Dialog) => void>();
  private popupListeners = new Set<(page: Page) => void>();
  private frameNavigatedListeners = new Set<(frame: Frame) => void>();
  private loadListeners = new Set<() => void>();
  private domContentLoadedListeners = new Set<() => void>();
  private pageErrorListeners = new Set<(error: Error) => void>();
  private closeListeners = new Set<() => void>();
  private requestIdToRequest = new Map<string, CDPRequest>();
  private requestIdToResponse = new Map<string, CDPResponse>();
  private inFlightRequestIds = new Set<string>();
  private nextRequestId = 0;
  private routeHandlers = new Map<string, { url: string | RegExp | ((url: string) => boolean); handler: (route: Route) => Promise<void> }>();
  private wsRouteHandlers = new Map<string, { url: string | RegExp | ((url: string) => boolean); handler: (route: WebSocketRoute) => Promise<void> }>();
  private initScripts: Array<{ script: string; arg?: unknown }> = [];
  private extraHeaders: Record<string, string> = {};
  private offline = false;
  private _viewport: { width: number; height: number } | null = null;
  private bypassCSP = false;
  private ignoreHTTPSErrors = false;
  private javaScriptEnabled = true;
  private _keyboard: CDPKeyboard;
  private _mouse: CDPMouse;
  private _touchscreen: CDPTouchscreen;
  private _accessibility: CDPAccessibility;
  private _coverage: CDPCoverage;
  private eventWaiters = new Map<string, Array<{ resolve: (value: unknown) => void; reject: (reason: Error) => void; predicate?: (arg: unknown) => boolean; timeout: NodeJS.Timeout }>>();

  constructor(
    private readonly _context: CDPBrowserContext,
    private readonly session: CDPSession,
    private readonly options: PageOptions = {},
  ) {
    this._keyboard = new CDPKeyboard(this);
    this._mouse = new CDPMouse(this);
    this._touchscreen = new CDPTouchscreen(this);
    this._accessibility = new CDPAccessibility(this);
    this._coverage = new CDPCoverage(this);
    this._mainFrame = new CDPFrame(this, session, "");
    // Note: CDPFrame constructor expects `page` as first arg, so `this` is correct
    this._frames.set("", this._mainFrame);
    this._frameIdToFrame.set("", this._mainFrame);

    this.bypassCSP = options.bypassCSP ?? false;
    this.ignoreHTTPSErrors = options.ignoreHTTPSErrors ?? false;
    this.javaScriptEnabled = options.javaScriptEnabled ?? true;
    if (options.viewport) {
      this._viewport = options.viewport;
    }
  }

  // Method wrappers for properties to match Playwright interface
  url(): string {
    return this._url;
  }

  mainFrame(): Frame {
    return this._mainFrame;
  }

  frames(): Frame[] {
    return Array.from(this._frames.values());
  }

  get keyboard(): Keyboard {
    return this._keyboard;
  }

  get mouse(): Mouse {
    return this._mouse;
  }

  get touchscreen(): Touchscreen {
    return this._touchscreen;
  }

  get accessibility(): Accessibility {
    return this._accessibility;
  }

  get cover(): Coverage {
    return this._coverage;
  }

  context(): CDPBrowserContext {
    return this._context;
  }

  getSession(): CDPSession {
    return this.session;
  }

  async initialize(options: { skipInitialNavigation?: boolean } = {}): Promise<void> {
    const cdpSession = this.session;
    const pageSession = cdpSession.getSessionId();

    if (!pageSession) {
      throw new Error("Page session not initialized");
    }

    // Enable required domains - some targets (like Electron renderer) may not support all domains
    const domains = [
      "Runtime.enable",
      "Page.enable",
      "Network.enable",
      "DOM.enable",
      "Accessibility.enable",
      "Log.enable",
      "Console.enable",
    ];
    for (const domain of domains) {
      try {
        await cdpSession.send(domain);
      } catch (err) {
        console.warn(`[CDPPage] Failed to enable ${domain}:`, err instanceof Error ? err.message : String(err));
      }
    }
    try {
      await cdpSession.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    } catch (err) {
      console.warn(`[CDPPage] Failed to set auto-attach:`, err instanceof Error ? err.message : String(err));
    }
    try {
      await cdpSession.send("Page.setLifecycleEventsEnabled", { enabled: true });
    } catch (err) {
      console.warn(`[CDPPage] Failed to enable lifecycle events:`, err instanceof Error ? err.message : String(err));
    }

    // Set up event listeners
    this.setupEventListeners();

    // Navigate to about:blank initially (unless skipped for existing targets)
    if (!options.skipInitialNavigation) {
      await this.goto("about:blank");
    }
  }

  private setupEventListeners(): void {
    const cdpSession = this.session;

    // Frame navigation
    cdpSession.on("Page.frameNavigated", (event: any) => {
      const frame = event.params.frame;
      this.handleFrameNavigated(frame);
    });

    cdpSession.on("Page.navigatedWithinDocument", (event: any) => {
      const url = event.params?.url;
      if (typeof url === "string" && url.length > 0) {
        this._url = url;
        this._mainFrame.updateFromCDP({ id: "main", url });
        for (const listener of this.frameNavigatedListeners) {
          listener(this._mainFrame);
        }
      }
    });

    cdpSession.on("Page.frameAttached", (event: any) => {
      const { frameId, parentFrameId } = event.params;
      this.handleFrameAttached(frameId, parentFrameId);
    });

    cdpSession.on("Page.frameDetached", (event: any) => {
      const { frameId } = event.params;
      this.handleFrameDetached(frameId);
    });

    // Network events
    cdpSession.on("Network.requestWillBeSent", (event: CDPEvent) => {
      this.handleRequestWillBeSent(event.params as unknown as RequestWillBeSentEvent);
    });

    cdpSession.on("Network.requestWillBeSentExtraInfo", (event: CDPEvent) => {
      this.handleRequestWillBeSentExtraInfo(event.params as unknown as RequestWillBeSentExtraInfoEvent);
    });

    cdpSession.on("Network.responseReceived", (event: CDPEvent) => {
      this.handleResponseReceived(event.params as unknown as ResponseReceivedEvent);
    });

    cdpSession.on("Network.loadingFailed", (event: CDPEvent) => {
      this.handleLoadingFailed(event.params as unknown as LoadingFailedEvent);
    });

    cdpSession.on("Network.webSocketCreated", (event: CDPEvent) => {
      this.handleWebSocketCreated(event.params);
    });

    cdpSession.on("Fetch.requestPaused", (event: CDPEvent) => {
      const p = event.params as {
        requestId: string;
        networkId?: string;
        frameId?: string;
        resourceType?: string;
        request: { url: string; method: string; headers: Record<string, string>; postData?: string };
      };
      const req = new CDPRequest(
        this,
        p.networkId ?? p.requestId,
        { ...p.request, resourceType: p.resourceType },
        p.frameId ?? "",
      );
      req.setFetchRequestId(p.requestId);
      void this.checkRouteHandlers(req).catch(() => {
        void req.continueRequest().catch(() => {});
      });
    });

    // Console messages
    cdpSession.on("Runtime.consoleAPICalled", (event: CDPEvent) => {
      this.handleConsoleAPICalled(event.params as unknown as ConsoleAPICalledEvent);
    });

    cdpSession.on("Log.entryAdded", (event: CDPEvent) => {
      this.handleLogEntryAdded(event.params);
    });

    // Dialogs
    cdpSession.on("Page.javascriptDialogOpening", (event: CDPEvent) => {
      this.handleJavaScriptDialogOpening(event.params as unknown as DialogOpenedEvent);
    });

    // Page events
    cdpSession.on("Page.loadEventFired", () => {
      for (const listener of this.loadListeners) {
        listener();
      }
    });

    cdpSession.on("Page.domContentEventFired", () => {
      for (const listener of this.domContentLoadedListeners) {
        listener();
      }
    });

    cdpSession.on("Page.lifecycleEvent", (event: any) => {
      if (event.params.name === "load") {
        for (const listener of this.loadListeners) {
          listener();
        }
      }
    });

    // Runtime exceptions
    cdpSession.on("Runtime.exceptionThrown", (event: any) => {
      const details = event?.params?.exceptionDetails ?? event?.exceptionDetails;
      const message =
        details?.exception?.description ??
        (details?.exception?.value !== undefined ? String(details.exception.value) : undefined) ??
        details?.text ??
        "Runtime exception";
      const error = new Error(message);
      for (const listener of this.pageErrorListeners) {
        listener(error);
      }
    });

    // Target events for popups
    cdpSession.on("Target.targetCreated", async (event: any) => {
      const { targetInfo } = event.params;
      if (targetInfo.type === "page" && targetInfo.openerId) {
        // This is a popup
        try {
          const popupSession = new CDPSession(this._context.getSession().getConnection());
          await popupSession.initialize(targetInfo.targetId);
          const popupPage = new CDPPage(this._context, popupSession);
          await popupPage.initialize();
          for (const listener of this.popupListeners) {
            listener(popupPage);
          }
        } catch (err) {
          console.error("[CDP] Failed to create popup page:", err);
        }
      }
    });
  }

  private handleFrameNavigated(frame: any): void {
    const frameId = frame.id;
    let cdpFrame = this._frameIdToFrame.get(frameId);

    if (!cdpFrame) {
      cdpFrame = new CDPFrame(this, this.session, frameId);
      this._frames.set(frameId, cdpFrame);
      this._frameIdToFrame.set(frameId, cdpFrame);
    }

    cdpFrame.updateFromCDP(frame);
    this._url = cdpFrame.url();

    for (const listener of this.frameNavigatedListeners) {
      listener(cdpFrame);
    }
  }

  private handleFrameAttached(frameId: string, parentFrameId: string): void {
    const parentFrame = this._frameIdToFrame.get(parentFrameId);
    const cdpFrame = new CDPFrame(this, this.session, frameId);
    this._frames.set(frameId, cdpFrame);
    this._frameIdToFrame.set(frameId, cdpFrame);

    if (parentFrame && parentFrame instanceof CDPFrame) {
      parentFrame.addChildFrame(cdpFrame);
    }
  }

  private handleFrameDetached(frameId: string): void {
    const cdpFrame = this._frameIdToFrame.get(frameId);
    if (cdpFrame) {
      cdpFrame.detach();
      this._frames.delete(frameId);
      this._frameIdToFrame.delete(frameId);
    }
  }

  private handleRequestWillBeSent(event: RequestWillBeSentEvent): void {
    const prev = this.requestIdToRequest.get(event.requestId);
    const request = new CDPRequest(this, event.requestId, event.request, event.frameId);
    if (prev && (event as unknown as { redirectResponse?: unknown }).redirectResponse) {
      request.setRedirectedFrom(prev);
    }
    this.requestIdToRequest.set(event.requestId, request);
    this.inFlightRequestIds.add(event.requestId);
  }

  private handleRequestWillBeSentExtraInfo(event: RequestWillBeSentExtraInfoEvent): void {
    const request = this.requestIdToRequest.get(event.requestId);
    if (request) {
      request.updateHeaders(event.headers);
    }
  }

  private handleResponseReceived(event: ResponseReceivedEvent): void {
    this.inFlightRequestIds.delete(event.requestId);
    const request = this.requestIdToRequest.get(event.requestId);
    if (!request) return;

    const response = new CDPResponse(this, event.requestId, event.response, request);
    this.requestIdToResponse.set(event.requestId, response);
    request.setResponse(response);

    for (const listener of this.responseListeners) {
      listener(response as unknown as Response);
    }
  }

  private handleLoadingFailed(event: LoadingFailedEvent): void {
    this.inFlightRequestIds.delete(event.requestId);
    const request = this.requestIdToRequest.get(event.requestId);
    if (!request) return;

    request.setFailure(event.errorText, event.canceled, event.blockedReason);

    for (const listener of this.requestFailedListeners) {
      listener(request as unknown as Request);
    }
  }

  private handleWebSocketCreated(event: any): void {
    // Handle WebSocket routes
  }

  private handleConsoleAPICalled(event: ConsoleAPICalledEvent): void {
    const args: JSHandle[] = event.args.map((arg) => {
      const objectId = arg.objectId || "";
      return new CDPJSHandle(this.session, objectId);
    });

    const validTypes = ["log", "debug", "info", "error", "warning", "dir", "dirxml", "table", "trace", "clear", "startGroup", "startGroupCollapsed", "endGroup", "assert"] as const;
    const msgType = validTypes.includes(event.type as any) ? event.type : "log";

    const argText = (event.args as Array<{ value?: unknown; description?: string }>)
      .map((arg) => (arg.value !== undefined ? String(arg.value) : (arg.description ?? "")))
      .join(" ");

    const msg: ConsoleMessage = {
      type: () => msgType as "log" | "debug" | "info" | "error" | "warning" | "dir" | "dirxml" | "table" | "trace" | "clear" | "startGroup" | "startGroupCollapsed" | "endGroup" | "assert",
      text: () => argText,
      args: () => args,
      location: () => event.stackTrace ? {
        url: event.stackTrace.callFrames[0]?.url || "",
        lineNumber: event.stackTrace.callFrames[0]?.lineNumber || 0,
        columnNumber: event.stackTrace.callFrames[0]?.columnNumber || 0,
      } : null,
    };

    for (const listener of this.consoleListeners) {
      listener(msg);
    }
  }

  private handleLogEntryAdded(event: any): void {
    const entry = event?.entry ?? event?.params?.entry;
    if (!entry) return;
    if (entry.source === "javascript" && entry.level === "error") {
      const error = new Error(entry.text);
      for (const listener of this.pageErrorListeners) {
        listener(error);
      }
    }
  }

  private handleJavaScriptDialogOpening(event: DialogOpenedEvent): void {
    const dialog = new CDPDialog(this.session, event.type, event.message, event.defaultValue);
    for (const listener of this.dialogListeners) {
      listener(dialog);
    }
  }

  private async checkRouteHandlers(request: CDPRequest): Promise<void> {
    const url = request.url();

    for (const [key, handler] of this.routeHandlers.entries()) {
      let matches = false;
      if (typeof handler.url === "string") {
        matches =
          handler.url === "**/*" ||
          handler.url === "*" ||
          url === handler.url ||
          url.includes(handler.url);
      } else if (handler.url instanceof RegExp) {
        matches = handler.url.test(url);
      } else if (typeof handler.url === "function") {
        matches = handler.url(url);
      }

      if (matches) {
        const route = new CDPRoute(this.session, request, url);
        try {
          await handler.handler(route);
        } catch (err) {
          console.error("[CDP] Route handler error:", err);
        }
        return;
      }
    }

    // Continue request normally if no handler matched
    await request.continueRequest();
  }

  async goto(url: string, options: NavigateOptions = {}): Promise<Response | null> {
    if (this.closed) {
      throw new Error("Page is closed");
    }

    let finalUrl = url;
    try {
      finalUrl = new URL(url).toString();
    } catch {
      const current = this._url && this._url !== "about:blank" ? this._url : undefined;
      if (current) {
        finalUrl = new URL(url, current).toString();
      }
    }

    const waitUntil = options.waitUntil || "load";
    const timeout = options.timeout || 30000;

    try {
      const waitPromise =
        waitUntil === "domcontentloaded"
          ? this.waitForEvent("domcontentloaded", { timeout })
          : waitUntil === "load"
            ? this.waitForEvent("load", { timeout })
            : Promise.resolve();

      const result = await this.session.send("Page.navigate", {
        url: finalUrl,
        referer: options.referer,
      }, timeout);

      if (result.error) {
        throw new Error(`Navigation failed: ${result.error.message}`);
      }

      const navResult = result.result as { errorText?: string } | undefined;
      if (navResult?.errorText) {
        throw new Error(`page.goto: ${navResult.errorText} at ${finalUrl}`);
      }

      this._url = finalUrl;

      await waitPromise;

      const responses = Array.from(this.requestIdToResponse.values());
      const matched = [...responses].reverse().find((r) => r.url() === finalUrl || r.url() === this._url);
      return matched ?? responses[responses.length - 1] ?? null;
    } catch (err) {
      if (err instanceof Error && err.message.includes("net::ERR_")) {
        throw err;
      }
      throw err;
    }
  }

  async waitForLoadState(state: "load" | "domcontentloaded" | "networkidle" | "commit", options: { timeout?: number } = {}): Promise<void> {
    const timeout = options.timeout || 30000;

    if (state === "commit") {
      return;
    }

    const readyState = await this.evaluate<string>("document.readyState").catch(() => "");
    if (state === "domcontentloaded" && (readyState === "interactive" || readyState === "complete")) {
      return;
    }
    if (state === "load" && readyState === "complete") {
      return;
    }

    if (state === "load") {
      await this.waitForEvent("load", { timeout });
    } else if (state === "domcontentloaded") {
      await this.waitForEvent("domcontentloaded", { timeout });
    } else if (state === "networkidle") {
      // Wait for no network activity for 500ms
      let idleTimer: NodeJS.Timeout | null = null;
      let requestCount = 0;

      const checkIdle = () => {
        if (requestCount === 0) {
          if (!idleTimer) {
            idleTimer = setTimeout(() => {
              idleTimer = null;
            }, 500);
          }
        } else {
          if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
          }
        }
      };

      this.on("response", () => {
        requestCount++;
        checkIdle();
      });

      this.on("requestfailed", () => {
        requestCount = Math.max(0, requestCount - 1);
        checkIdle();
      });

      await new Promise<void>((resolve, reject) => {
        const timeoutHandle = setTimeout(() => {
          reject(new Error("Timeout waiting for network idle"));
        }, timeout);

        const checkComplete = setInterval(() => {
          if (idleTimer && requestCount === 0) {
            clearInterval(checkComplete);
            clearTimeout(timeoutHandle);
            resolve();
          }
        }, 100);
      });
    }
  }

  async waitForTimeout(timeout: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, timeout));
  }

  async close(options: { runBeforeUnload?: boolean } = {}): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    if (options.runBeforeUnload) {
      await this.session.send("Page.close", { runBeforeUnload: true });
    } else {
      await this.session.send("Page.close");
    }

    await this.session.detach();
    this._context.removePage(this);

    // Emit close event for waitForEvent
    this.emit("close", undefined);
  }

  isClosed(): boolean {
    return this.closed;
  }

  locator(selector: string, options?: LocatorOptions): CDPLocator {
    return new CDPLocator(this, this._mainFrame, selector, options);
  }

  getByTestId(testId: string): CDPLocator {
    return new CDPLocator(this, this._mainFrame, `[data-testid="${testId}"]`);
  }

  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean; level?: number; includeHidden?: boolean }): CDPLocator {
    if (options?.name) {
      return new CDPLocator(
        this,
        this._mainFrame,
        `__dp_role=${JSON.stringify({ role, name: options.name, exact: options.exact === true })}`,
      );
    }
    return new CDPLocator(this, this._mainFrame, `[role="${role}"]`);
  }

  getByLabel(text: string, options?: { exact?: boolean }): CDPLocator {
    return new CDPLocator(
      this,
      this._mainFrame,
      `__dp_label=${JSON.stringify({ text, exact: options?.exact === true })}`,
    );
  }

  getByText(text: string, options?: { exact?: boolean }): CDPLocator {
    return new CDPLocator(
      this,
      this._mainFrame,
      `__dp_text=${JSON.stringify({ text, exact: options?.exact === true })}`,
    );
  }

  getByPlaceholder(text: string, options?: { exact?: boolean }): CDPLocator {
    const selector = `[placeholder="${text}"]`;
    return new CDPLocator(this, this._mainFrame, selector);
  }

  getByAltText(text: string, options?: { exact?: boolean }): CDPLocator {
    const selector = `[alt="${text}"]`;
    return new CDPLocator(this, this._mainFrame, selector);
  }

  getByTitle(text: string, options?: { exact?: boolean }): CDPLocator {
    const selector = `[title="${text}"]`;
    return new CDPLocator(this, this._mainFrame, selector);
  }

  async evaluate<T = unknown>(expression: string, arg?: unknown, options?: EvaluateOptions): Promise<T> {
    const trimmed = expression.trim();
    const isFunctionLike =
      /^(async\s+)?function\b/.test(trimmed) ||
      /^(async\s+)?\([^)]*\)\s*=>/.test(trimmed) ||
      /^(async\s+)?[a-zA-Z_$][\w$]*\s*=>/.test(trimmed);
    const wrappedExpression = isFunctionLike
      ? `(() => { const __dpVal = (${trimmed}); return typeof __dpVal === "function" ? __dpVal(${arg !== undefined ? JSON.stringify(arg) : ""}) : __dpVal; })()`
      : expression;

    const result = await this.session.send("Runtime.evaluate", {
      expression: wrappedExpression,
      returnByValue: true,
      awaitPromise: true,
      timeout: options?.timeout,
    });

    if (result.error) {
      throw new Error(`Evaluation failed: ${result.error.message}`);
    }
    const exc = (result.result as { exceptionDetails?: { text?: string; exception?: { description?: string } } } | undefined)?.exceptionDetails;
    if (exc) {
      throw new Error(`Evaluation failed: ${exc.exception?.description ?? exc.text ?? "Runtime exception"}`);
    }

    return (result.result?.result as any)?.value as T;
  }

  async evaluateHandle(expression: string, arg?: unknown): Promise<JSHandle> {
    const result = await this.session.send("Runtime.evaluate", {
      expression,
      arguments: arg ? [{ value: arg }] : undefined,
      returnByValue: false,
      awaitPromise: true,
    });

    if (result.error) {
      throw new Error(`Evaluation failed: ${result.error.message}`);
    }

    const objectId = (result.result as any)?.result?.objectId;
    if (!objectId) {
      throw new Error("No object ID returned");
    }

    return new CDPJSHandle(this.session, objectId);
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    const format = options.type === "jpeg" ? "jpeg" : "png";
    const quality = options.quality ?? 80;

    const masks = options.mask ?? [];
    if (masks.length > 0 && format !== "png") {
      throw new Error("Masked screenshots require PNG; refusing to capture an unredacted JPEG.");
    }
    const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (const locator of masks) {
      for (const element of await locator.elementHandles()) {
        const rect = await element.evaluate<{ x: number; y: number; width: number; height: number }>(
          "function() { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }",
        );
        if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
          throw new Error("Screenshot mask bounds could not be resolved safely.");
        }
        if (rect.width > 0 && rect.height > 0) rects.push(rect);
      }
    }
    const metrics = rects.length > 0
      ? await this.evaluate<{ scrollX: number; scrollY: number; documentWidth: number }>(
          "() => ({ scrollX: window.scrollX, scrollY: window.scrollY, documentWidth: document.documentElement.scrollWidth })",
        )
      : null;

    const result = await this.session.send("Page.captureScreenshot", {
      format,
      quality: options.type === "jpeg" ? quality : undefined,
      clip: options.clip,
      fromSurface: true,
      captureBeyondViewport: options.fullPage,
    });

    const base64 = result.result?.data as string;
    const bytes = Buffer.from(base64, "base64");
    if (rects.length === 0) return bytes;

    const png = PNG.sync.read(bytes);
    const cssWidth = options.clip?.width ?? (options.fullPage ? metrics!.documentWidth : this._viewport?.width ?? png.width);
    if (!Number.isFinite(cssWidth) || cssWidth <= 0) throw new Error("Screenshot mask scale could not be resolved safely.");
    const scale = png.width / cssWidth;
    for (const rect of rects) {
      const x = rect.x + (options.fullPage ? metrics!.scrollX : 0) - (options.clip?.x ?? 0);
      const y = rect.y + (options.fullPage ? metrics!.scrollY : 0) - (options.clip?.y ?? 0);
      const left = Math.max(0, Math.floor(x * scale));
      const top = Math.max(0, Math.floor(y * scale));
      const right = Math.min(png.width, Math.ceil((x + rect.width) * scale));
      const bottom = Math.min(png.height, Math.ceil((y + rect.height) * scale));
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) {
          const offset = (row * png.width + col) * 4;
          png.data[offset] = 0;
          png.data[offset + 1] = 0;
          png.data[offset + 2] = 0;
          png.data[offset + 3] = 255;
        }
      }
    }
    return PNG.sync.write(png);
  }

  viewportSize(): { width: number; height: number } | null {
    return this._viewport;
  }

  async setViewportSize(viewportSize: { width: number; height: number }): Promise<void> {
    this._viewport = viewportSize;
    await this.session.send("Emulation.setDeviceMetricsOverride", {
      width: viewportSize.width,
      height: viewportSize.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async addInitScript(script: string, arg?: unknown): Promise<void> {
    this.initScripts.push({ script, arg });
    const trimmed = script.trim();
    const isFunctionSource =
      /^(async\s+)?function\b/.test(trimmed) ||
      /^\(\s*function\b/.test(trimmed) ||
      /^(async\s+)?\([^)]*\)\s*=>/.test(trimmed);
    const source =
      arg !== undefined && isFunctionSource
        ? `(${trimmed})(${JSON.stringify(arg)});`
        : script;
    try {
      await this.session.send("Page.addScriptToEvaluateOnNewDocument", {
        source,
      });
    } catch (err) {
      console.warn(`[CDPPage] Failed to add init script:`, err instanceof Error ? err.message : String(err));
    }
  }

  // Playwright-compatible methods
  async $(selector: string): Promise<ElementHandle | null> {
    const locator = this.locator(selector);
    const count = await locator.count();
    if (count === 0) return null;
    return locator.elementHandle();
  }

  async $$(selector: string): Promise<ElementHandle[]> {
    const locator = this.locator(selector);
    return locator.elementHandles();
  }

  async $eval<R>(selector: string, pageFunction: (element: Element, ...args: unknown[]) => R, ...args: unknown[]): Promise<R> {
    const element = await this.$(selector);
    if (!element) throw new Error(`No element found for selector: ${selector}`);
    return element.evaluate(pageFunction as any, ...args);
  }

  async $$eval<R>(selector: string, pageFunction: (elements: Element[], ...args: unknown[]) => R, ...args: unknown[]): Promise<R> {
    const elements = await this.$$(selector);
    return pageFunction(elements as any, ...args);
  }

  on(
    event:
      | "pageerror"
      | "console"
      | "response"
      | "requestfailed"
      | "dialog"
      | "popup"
      | "framenavigated"
      | "load"
      | "domcontentloaded"
      | "close",
    listener:
      | ((error: Error) => void)
      | ((msg: ConsoleMessage) => void)
      | ((response: Response) => void)
      | ((request: Request) => void)
      | ((dialog: Dialog) => void)
      | ((page: Page) => void)
      | ((frame: Frame) => void)
      | (() => void),
  ): this {
    switch (event) {
      case "pageerror":
        this.pageErrorListeners.add(listener as (error: Error) => void);
        break;
      case "console":
        this.consoleListeners.add(listener as (msg: ConsoleMessage) => void);
        break;
      case "response":
        this.responseListeners.add(listener as (response: Response) => void);
        break;
      case "requestfailed":
        this.requestFailedListeners.add(listener as (request: Request) => void);
        break;
      case "dialog":
        this.dialogListeners.add(listener as (dialog: Dialog) => void);
        break;
      case "popup":
        this.popupListeners.add(listener as (page: Page) => void);
        break;
      case "framenavigated":
        this.frameNavigatedListeners.add(listener as (frame: Frame) => void);
        break;
      case "load":
        this.loadListeners.add(listener as () => void);
        break;
      case "domcontentloaded":
        this.domContentLoadedListeners.add(listener as () => void);
        break;
      case "close":
        this.closeListeners.add(listener as () => void);
        break;
    }
    return this;
  }

  private emit(event: string, arg?: unknown): void {
    switch (event) {
      case "pageerror":
        for (const listener of this.pageErrorListeners) listener(arg as Error);
        break;
      case "console":
        for (const listener of this.consoleListeners) listener(arg as ConsoleMessage);
        break;
      case "response":
        for (const listener of this.responseListeners) listener(arg as Response);
        break;
      case "requestfailed":
        for (const listener of this.requestFailedListeners) listener(arg as Request);
        break;
      case "dialog":
        for (const listener of this.dialogListeners) listener(arg as Dialog);
        break;
      case "popup":
        for (const listener of this.popupListeners) listener(arg as Page);
        break;
      case "framenavigated":
        for (const listener of this.frameNavigatedListeners) listener(arg as Frame);
        break;
      case "load":
        for (const listener of this.loadListeners) listener();
        break;
      case "domcontentloaded":
        for (const listener of this.domContentLoadedListeners) listener();
        break;
      case "close":
        for (const listener of this.closeListeners) listener();
        break;
    }
  }

  off(
    event:
      | "pageerror"
      | "console"
      | "response"
      | "requestfailed"
      | "dialog"
      | "popup"
      | "framenavigated"
      | "load"
      | "domcontentloaded"
      | "close",
    listener:
      | ((error: Error) => void)
      | ((msg: ConsoleMessage) => void)
      | ((response: Response) => void)
      | ((request: Request) => void)
      | ((dialog: Dialog) => void)
      | ((page: Page) => void)
      | ((frame: Frame) => void)
      | (() => void),
  ): this {
    switch (event) {
      case "pageerror":
        this.pageErrorListeners.delete(listener as (error: Error) => void);
        break;
      case "console":
        this.consoleListeners.delete(listener as (msg: ConsoleMessage) => void);
        break;
      case "response":
        this.responseListeners.delete(listener as (response: Response) => void);
        break;
      case "requestfailed":
        this.requestFailedListeners.delete(listener as (request: Request) => void);
        break;
      case "dialog":
        this.dialogListeners.delete(listener as (dialog: Dialog) => void);
        break;
      case "popup":
        this.popupListeners.delete(listener as (page: Page) => void);
        break;
      case "framenavigated":
        this.frameNavigatedListeners.delete(listener as (frame: Frame) => void);
        break;
      case "load":
        this.loadListeners.delete(listener as () => void);
        break;
      case "domcontentloaded":
        this.domContentLoadedListeners.delete(listener as () => void);
        break;
      case "close":
        this.closeListeners.delete(listener as () => void);
        break;
    }
    return this;
  }

  async waitForEvent(event: "load" | "domcontentloaded" | "console" | "response" | "requestfailed" | "dialog" | "popup" | "close", options: { timeout?: number; predicate?: (arg: unknown) => boolean } = {}): Promise<unknown> {
    const timeout = options.timeout || 30000;

    return new Promise((resolve, reject) => {
      const timeoutHandle = setTimeout(() => {
        reject(new Error(`Timeout waiting for event: ${event}`));
      }, timeout);

      const checkPredicate = (arg: unknown) => {
        if (!options.predicate || options.predicate(arg)) {
          clearTimeout(timeoutHandle);
          resolve(arg);
          return true;
        }
        return false;
      };

      const listener = (arg: unknown) => {
        if (checkPredicate(arg)) {
          this.off(event, listener as any);
        }
      };

      this.on(event, listener as any);
    });
  }

  // Missing Page methods
  async waitForFunction(expression: string, options: { polling?: string | number; timeout?: number; arg?: unknown } = {}): Promise<JSHandle> {
    const timeout = options.timeout || 30000;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      try {
        const result = await this.evaluate(expression, options.arg);
        if (result) {
          const objectId = "waitForFunction-result";
          return new CDPJSHandle(this.session, objectId);
        }
      } catch {
        // Ignore errors, keep polling
      }
      await new Promise(r => setTimeout(r, typeof options.polling === "number" ? options.polling : 100));
    }

    throw new Error(`Timeout waiting for function: ${expression}`);
  }

  async waitForSelector(selector: string, options: WaitForSelectorOptions = {}): Promise<ElementHandle | null> {
    const timeout = options.timeout || 30000;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      try {
        const element = await this.$(selector);
        if (element) {
          if (options.state === "visible") {
            const isVisible = await element.isVisible();
            if (!isVisible) {
              await new Promise(r => setTimeout(r, 100));
              continue;
            }
          } else if (options.state === "hidden") {
            const isVisible = await element.isVisible();
            if (isVisible) {
              await new Promise(r => setTimeout(r, 100));
              continue;
            }
          } else if (options.state === "attached") {
            // Already found
          } else if (options.state === "detached") {
            const isAttached = await element.evaluate("e => e.isConnected");
            if (isAttached) {
              await new Promise(r => setTimeout(r, 100));
              continue;
            }
          }
          return element;
        }
      } catch {
        // Ignore
      }
      await new Promise(r => setTimeout(r, 100));
    }

    return null;
  }

  async exposeBinding(name: string, binding: (call: BindingCall) => unknown): Promise<void> {
    // Not implemented for CDP
  }

  removeAllListeners(event?: string): this {
    if (event) {
      // Remove specific event listeners
      if (event === "pageerror") this.pageErrorListeners.clear();
      else if (event === "console") this.consoleListeners.clear();
      else if (event === "response") this.responseListeners.clear();
      else if (event === "requestfailed") this.requestFailedListeners.clear();
      else if (event === "dialog") this.dialogListeners.clear();
      else if (event === "popup") this.popupListeners.clear();
      else if (event === "framenavigated") this.frameNavigatedListeners.clear();
      else if (event === "load") this.loadListeners.clear();
      else if (event === "domcontentloaded") this.domContentLoadedListeners.clear();
    } else {
      this.pageErrorListeners.clear();
      this.consoleListeners.clear();
      this.responseListeners.clear();
      this.requestFailedListeners.clear();
      this.dialogListeners.clear();
      this.popupListeners.clear();
      this.frameNavigatedListeners.clear();
      this.loadListeners.clear();
      this.domContentLoadedListeners.clear();
    }
    return this;
  }

  // Missing Page methods
  opener(): Page | null {
    return null;
  }

  getInFlightRequestCount(): number {
    return this.inFlightRequestIds.size;
  }

  async bringToFront(): Promise<void> {
    await this.session.send("Page.bringToFront");
  }

  async dragAndDrop(source: string, target: string, options?: { timeout?: number; force?: boolean }): Promise<void> {
    // Not fully implemented
    await this.locator(source).dragTo(this.locator(target), options);
  }

  async tap(selector: string, options?: { timeout?: number; force?: boolean }): Promise<void> {
    await this.locator(selector).click({ force: options?.force ?? false });
  }

  async waitForNavigation(options?: { timeout?: number; waitUntil?: "load" | "domcontentloaded" | "networkidle" }): Promise<Response | null> {
    const waitUntil = options?.waitUntil || "load";
    const timeout = options?.timeout || 30000;
    await this.waitForLoadState(waitUntil, { timeout });
    return null;
  }

  async waitForURL(url: string | RegExp | ((url: string) => boolean), options?: { timeout?: number; waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit" }): Promise<void> {
    const timeout = options?.timeout || 30000;
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      const currentUrl = this.url();
      let matches = false;
      if (typeof url === "string") {
        matches = currentUrl === url;
      } else if (url instanceof RegExp) {
        matches = url.test(currentUrl);
      } else if (typeof url === "function") {
        matches = url(currentUrl);
      }
      if (matches) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Timeout waiting for URL: ${url}`);
  }

  // Context-level methods
  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    this.extraHeaders = { ...this.extraHeaders, ...headers };
    await this.session.send("Network.setExtraHTTPHeaders", { headers: this.extraHeaders });
  }

  async setOffline(offline: boolean): Promise<void> {
    this.offline = offline;
    await this.session.send("Network.setOffline", { offline });
  }

  async setGeolocation(geolocation: { latitude: number; longitude: number }): Promise<void> {
    await this.session.send("Emulation.setGeolocationOverride", geolocation);
  }

  async getCookies(urls?: string | string[]): Promise<Cookie[]> {
    const result = await this.session.send("Network.getCookies", { ...(urls ? { urls: typeof urls === "string" ? [urls] : urls } : {}) });
    return (result.result?.cookies as Cookie[]) || [];
  }

  async addCookies(cookies: Cookie[]): Promise<void> {
    await this.session.send("Network.setCookies", { cookies });
  }

  async clearCookies(): Promise<void> {
    await this.session.send("Network.clearBrowserCookies");
  }

  async grantPermissions(permissions: string[], options?: { origin?: string }): Promise<void> {
    await this.session.send("Browser.grantPermissions", {
      permissions,
      origin: options?.origin,
    });
  }

  async clearPermissions(): Promise<void> {
    await this.session.send("Browser.resetPermissions");
  }

  async route(url: string | RegExp | ((url: string) => boolean), handler: (route: Route) => Promise<void>): Promise<void> {
    const wasEmpty = this.routeHandlers.size === 0;
    const key = typeof url === "string" ? url : url.toString();
    this.routeHandlers.set(key, { url, handler });
    if (wasEmpty) {
      await this.session.send("Fetch.enable", {
        patterns: [{ urlPattern: "*", requestStage: "Request" }],
      }).catch(() => {});
    }
  }

  async unroute(url: string | RegExp | ((url: string) => boolean), handler?: (route: Route) => Promise<void>): Promise<void> {
    const key = typeof url === "string" ? url : url.toString();
    this.routeHandlers.delete(key);
    if (this.routeHandlers.size === 0) {
      await this.session.send("Fetch.disable").catch(() => {});
    }
  }

  async routeWebSocket(url: string | RegExp | ((url: string) => boolean), handler: (route: WebSocketRoute) => Promise<void>): Promise<void> {
    const key = typeof url === "string" ? url : url.toString();
    this.wsRouteHandlers.set(key, { url, handler });
  }

  async storageState(options?: { path?: string }): Promise<object> {
    const cookies = await this.getCookies();
    const originState = await this.evaluate<{ origin: string; localStorage: { name: string; value: string }[] } | null>(`() => {
      if (!/^https?:$/.test(location.protocol)) return null;
      return { origin: location.origin, localStorage: Object.keys(localStorage).map(name => ({ name, value: localStorage.getItem(name) })) };
    }`);
    const state = { cookies, origins: originState ? [originState] : [] };
    if (options?.path) {
      const { writeSecretAuthFile } = await import("../auth.js");
      writeSecretAuthFile(options.path, JSON.stringify(state, null, 2));
    }
    return state;
  }
}

/**
 * CDP Route Implementation
 */
class CDPRoute implements Route {
  constructor(
    private readonly session: CDPSession,
    private readonly _request: CDPRequest,
    private readonly url: string,
  ) {}

  request(): Request {
    return this._request;
  }

  async continue(options?: RouteContinueOptions): Promise<void> {
    await this._request.continueRequest(options);
  }

  async fulfill(options?: RouteFulfillOptions): Promise<void> {
    await this._request.fulfill(options);
  }

  async abort(errorCode?: string): Promise<void> {
    await this._request.abort(errorCode);
  }
}
