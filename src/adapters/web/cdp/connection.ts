/**
 * CDP Connection - Low-level WebSocket communication with Chrome DevTools Protocol
 */

import type { CDPMessage, CDPResponse, CDPEvent, LaunchOptions } from "./types.js";
import { WebSocket } from "ws";
import { spawn, ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Resolves a Chrome/Chromium executable path from env vars, the local Playwright
 * browser cache (preferred for clean automation), or standard OS install paths.
 */
export function resolveChromiumExecutablePath(preferHeaded = false): string | null {
  const envCandidates = [
    process.env.CHROMIUM_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_PATH,
  ].filter((p): p is string => typeof p === "string" && p.length > 0);

  for (const candidate of envCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(os.homedir(), ".cache", "ms-playwright"),
    ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, "ms-playwright")] : []),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);

  const headlessShellFallbacks: string[] = [];

  for (const cacheRoot of cacheRoots) {
    if (!existsSync(cacheRoot)) continue;
    try {
      const dirs = readdirSync(cacheRoot).filter((d) => d.startsWith("chromium")).sort().reverse();
      for (const dir of dirs) {
        const base = path.join(cacheRoot, dir);
        const guiCandidates = [
          path.join(base, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          path.join(base, "chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          path.join(base, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          path.join(base, "chrome-linux", "chrome"),
          path.join(base, "chrome-linux64", "chrome"),
          path.join(base, "chrome-win", "chrome.exe"),
          path.join(base, "chrome-win64", "chrome.exe"),
        ];
        for (const sub of guiCandidates) {
          if (existsSync(sub)) return sub;
        }
        const shellCandidates = [
          path.join(base, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
          path.join(base, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
          path.join(base, "chrome-headless-shell-linux64", "chrome-headless-shell"),
          path.join(base, "chrome-headless-shell-win64", "chrome-headless-shell.exe"),
        ];
        for (const sub of shellCandidates) {
          if (existsSync(sub)) headlessShellFallbacks.push(sub);
        }
      }
    } catch {
      // Ignore unreadable cache dirs
    }
  }

  const systemCandidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/snap/bin/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ...(process.env.USERNAME
      ? [`C:\\Users\\${process.env.USERNAME}\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe`]
      : []),
  ];

  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  if (!preferHeaded && headlessShellFallbacks.length > 0) {
    return headlessShellFallbacks[0]!;
  }
  return headlessShellFallbacks[0] ?? null;
}

interface PendingRequest {
  resolve: (value: CDPResponse) => void;
  reject: (reason: Error) => void;
  timeout: NodeJS.Timeout;
}

export class CDPConnection {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, PendingRequest>();
  private eventListeners = new Map<string, Set<(event: CDPEvent) => void>>();
  private disconnected = false;
  private intentionalDisconnect = false;
  private process: ChildProcess | null = null;
  private endpointUrl: string | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private maxReconnectAttempts = 3;
  private tempUserDataDir: string | null = null;

  constructor(private readonly options: LaunchOptions = {}) {}

  async connect(endpointUrl?: string): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) {
      return;
    }

    if (endpointUrl) {
      this.endpointUrl = endpointUrl;
      await this.connectToEndpoint(endpointUrl);
    } else {
      await this.launchAndConnect();
    }
  }

  private async launchAndConnect(): Promise<void> {
    const preferHeaded = this.options.headless === false;
    const executablePath = this.options.executablePath ?? await this.findChromium(preferHeaded);
    const customArgs = this.options.args ?? [];
    const hasUserDataDir = customArgs.some(
      (a) => a === "--user-data-dir" || a.startsWith("--user-data-dir="),
    );
    const args = [
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-default-apps",
      "--disable-popup-blocking",
      "--disable-translate",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-features=TranslateUI,BlinkGenPropertyTrees",
      "--disable-ipc-flooding-protection",
      ...customArgs,
    ];

    if (!hasUserDataDir) {
      this.tempUserDataDir = mkdtempSync(path.join(os.tmpdir(), "dp-crawler-cdp-"));
      args.push(`--user-data-dir=${this.tempUserDataDir}`);
    }

    if (this.options.headless !== false) {
      args.push("--headless=new");
    }

    const env = {
      ...process.env,
      ...(this.options.env ?? {}),
    };

    return new Promise((resolve, reject) => {
      this.process = spawn(executablePath, args, {
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.process.once("exit", () => {
        this.cleanupTempUserDataDir();
      });

      let settled = false;
      let outputBuf = "";
      let timeoutHandle: NodeJS.Timeout | null = null;

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (this.process && !this.process.killed) {
          this.process.kill("SIGTERM");
        }
        this.cleanupTempUserDataDir();
        reject(err);
      };

      const onOutput = (data: Buffer) => {
        const chunk = data.toString("utf8");
        outputBuf += chunk;
        if (settled) return;
        const match = outputBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match?.[1]) {
          settled = true;
          if (timeoutHandle) clearTimeout(timeoutHandle);
          this.endpointUrl = match[1];
          this.connectToEndpoint(match[1]).then(resolve).catch(reject);
        }
      };

      this.process.stdout?.on("data", onOutput);
      this.process.stderr?.on("data", onOutput);

      this.process.on("error", (err) => {
        finishReject(new Error(`Failed to launch browser: ${err.message}`));
      });

      this.process.on("exit", (code) => {
        if (!settled) {
          finishReject(new Error(`Browser process exited with code ${String(code)}: ${outputBuf.slice(-500)}`));
        }
      });

      timeoutHandle = setTimeout(() => {
        finishReject(new Error(`Timed out waiting for browser to start: ${outputBuf.slice(-500)}`));
      }, 30_000);
    });
  }

  private async findChromium(preferHeaded = false): Promise<string> {
    const resolved = resolveChromiumExecutablePath(preferHeaded);
    if (resolved) {
      return resolved;
    }
    throw new Error("Chromium not found. Set CHROMIUM_PATH or install Chromium.");
  }

  private async connectToEndpoint(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.ws = new WebSocket(url);

        this.ws.on("open", () => {
          this.reconnectAttempts = 0;
          this.setupMessageHandler();
          resolve();
        });

        this.ws.on("error", (err: Error) => {
          if (this.ws?.readyState !== WebSocket.OPEN) {
            reject(err);
          }
        });

        this.ws.on("close", () => {
          this.handleDisconnect();
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  private setupMessageHandler(): void {
    if (!this.ws) return;

    this.ws.on("message", (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString()) as CDPResponse | CDPEvent;

        if ("id" in message) {
          // Response to a command
          const pending = this.pendingRequests.get(message.id);
          if (pending) {
            clearTimeout(pending.timeout);
            this.pendingRequests.delete(message.id);
            if (message.error) {
              pending.reject(new Error(`CDP Error ${message.error.code}: ${message.error.message}`));
            } else {
              pending.resolve(message);
            }
          }
        } else {
          // Event
          this.emitEvent(message);
        }
      } catch (err: unknown) {
        console.error("[CDP] Failed to parse message:", err);
      }
    });
  }

  private emitEvent(event: CDPEvent): void {
    const listeners = this.eventListeners.get(event.method);
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(event);
        } catch (err: unknown) {
          console.error(`[CDP] Event listener error for ${event.method}:`, err);
        }
      }
    }
  }

  private handleDisconnect(): void {
    this.disconnected = true;
    // Reject all pending requests
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("CDP connection closed"));
    }
    this.pendingRequests.clear();

    // Emit disconnected event
    this.emitEvent({ method: "disconnected", params: {} });

    // Attempt reconnect if not intentional
    if (!this.intentionalDisconnect && this.reconnectAttempts < this.maxReconnectAttempts && this.endpointUrl) {
      this.reconnectAttempts++;
      const targetUrl = this.endpointUrl;
      this.reconnectTimer = setTimeout(() => {
        if (this.intentionalDisconnect) return;
        this.connectToEndpoint(targetUrl).catch(() => {});
      }, 1000 * this.reconnectAttempts);
    }
  }

  async send(
    method: string,
    params: Record<string, unknown> = {},
    timeout = 30000,
    sessionId?: string,
  ): Promise<CDPResponse> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("CDP connection not open");
    }

    const id = ++this.messageId;
    const message: CDPMessage = {
      id,
      method,
      params,
      ...(sessionId !== undefined ? { sessionId } : {}),
    };

    return new Promise((resolve, reject) => {
      const timeoutHandle = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`CDP command timeout: ${method}`));
      }, timeout);

      this.pendingRequests.set(id, { resolve, reject, timeout: timeoutHandle });

      try {
        this.ws!.send(JSON.stringify(message));
      } catch (err: unknown) {
        clearTimeout(timeoutHandle);
        this.pendingRequests.delete(id);
        reject(err as Error);
      }
    });
  }

  on(event: string, listener: (event: CDPEvent) => void): this {
    const listeners = this.eventListeners.get(event) ?? new Set();
    listeners.add(listener);
    this.eventListeners.set(event, listeners);
    return this;
  }

  off(event: string, listener: (event: CDPEvent) => void): this {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.delete(listener);
    }
    return this;
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  async disconnect(): Promise<void> {
    this.intentionalDisconnect = true;
    this.maxReconnectAttempts = 0; // Prevent reconnection
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
    this.cleanupTempUserDataDir();
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("CDP connection disconnected"));
    }
    this.pendingRequests.clear();
    this.eventListeners.clear();
  }

  private cleanupTempUserDataDir(): void {
    const dir = this.tempUserDataDir;
    if (!dir) return;
    this.tempUserDataDir = null;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup; OS may still hold lock briefly while Chrome exits
    }
  }

  getEndpointUrl(): string | null {
    return this.endpointUrl;
  }
}

/**
 * CDP Session - Represents a single CDP session (for a page or context)
 */
export class CDPSession {
  private sessionId: string | null = null;
  private targetId: string | null = null;

  constructor(
    private readonly connection: CDPConnection,
    private readonly autoDetach = true,
  ) {}

  static fromAttached(connection: CDPConnection, sessionId: string, targetId: string): CDPSession {
    const session = new CDPSession(connection, false);
    session.sessionId = sessionId;
    session.targetId = targetId;
    return session;
  }

  async initialize(targetId?: string): Promise<void> {
    if (targetId) {
      this.targetId = targetId;
      const result = await this.connection.send("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      this.sessionId = result.result?.sessionId as string;
    } else {
      const result = await this.connection.send("Target.createTarget", {
        url: "about:blank",
      });
      this.targetId = result.result?.targetId as string;
      const attachResult = await this.connection.send("Target.attachToTarget", {
        targetId: this.targetId,
        flatten: true,
      });
      this.sessionId = attachResult.result?.sessionId as string;
    }

    // Enable domains - some targets (like Electron renderer) may not support all domains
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
        await this.send(domain);
      } catch (err) {
        console.warn(`[CDPSession] Failed to enable ${domain}:`, err instanceof Error ? err.message : String(err));
      }
    }
    try {
      await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    } catch (err) {
      console.warn(`[CDPSession] Failed to set auto-attach:`, err instanceof Error ? err.message : String(err));
    }
  }

  async send(method: string, params?: Record<string, unknown>, timeout?: number): Promise<CDPResponse> {
    if (!this.sessionId) {
      throw new Error("Session not initialized");
    }
    return this.connection.send(method, params, timeout, this.sessionId);
  }

  on(event: string, listener: (event: CDPEvent) => void): this {
    // Filter events by top-level flattened sessionId (or params.sessionId fallback)
    this.connection.on(event, (evt) => {
      const evtSessionId = evt.sessionId ?? (evt.params?.sessionId as string | undefined);
      if (evtSessionId === this.sessionId) {
        listener(evt);
      }
    });
    return this;
  }

  off(event: string, listener: (event: CDPEvent) => void): this {
    this.connection.off(event, listener);
    return this;
  }

  async detach(): Promise<void> {
    if (this.sessionId && this.targetId) {
      try {
        await this.connection.send("Target.detachFromTarget", { targetId: this.targetId, sessionId: this.sessionId });
      } catch (err) {
        // Page.close can detach the target before this explicit cleanup arrives.
        if (!(err instanceof Error) || !err.message.includes("No session with given id")) throw err;
      } finally {
        this.sessionId = null;
      }
    }
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  getTargetId(): string | null {
    return this.targetId;
  }

  getConnection(): CDPConnection {
    return this.connection;
  }
}

/**
 * Helper to generate unique IDs
 */
export function generateId(): string {
  return createHash("sha256").update(`${Date.now()}-${Math.random()}`).digest("hex").slice(0, 16);
}