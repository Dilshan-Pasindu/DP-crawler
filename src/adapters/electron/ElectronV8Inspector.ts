/**
 * Electron V8 Inspector Connection
 * Provides main-process debugging via --inspect protocol
 */

import { WebSocket } from "ws";

export interface InspectorSession {
  readonly sessionId: string;
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  on(event: string, listener: (params: any) => void): this;
  off(event: string, listener: (params: any) => void): this;
  disconnect(): Promise<void>;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timeout: NodeJS.Timeout;
}

export class ElectronV8Inspector {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, PendingRequest>();
  private eventListeners = new Map<string, Set<(params: any) => void>>();
  private connected = false;
  private mainSessionId: string | null = null;

  constructor(private readonly endpoint: string) {}

  async connect(): Promise<void> {
    if (this.connected) return;

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.endpoint);

      this.ws.on("open", () => {
        this.connected = true;
        this.setupMessageHandler();
        resolve();
      });

      this.ws.on("error", (err) => {
        if (!this.connected) reject(err);
      });

      this.ws.on("close", () => {
        this.connected = false;
        // Reject all pending requests
        for (const pending of this.pendingRequests.values()) {
          clearTimeout(pending.timeout);
          pending.reject(new Error("V8 Inspector connection closed"));
        }
        this.pendingRequests.clear();
      });
    });
  }

  private setupMessageHandler(): void {
    this.ws!.on("message", (data: Buffer) => {
      try {
        const msg = JSON.parse(data.toString());

        if (msg.id !== undefined) {
          // Response to a command
          const pending = this.pendingRequests.get(msg.id);
          if (pending) {
            clearTimeout(pending.timeout);
            this.pendingRequests.delete(msg.id);
            if (msg.error) {
              pending.reject(new Error(`Inspector Error ${msg.error.code}: ${msg.error.message}`));
            } else {
              pending.resolve(msg.result);
            }
          }
        } else if (msg.method) {
          // Event
          this.emitEvent(msg.method, msg.params);
        }
      } catch (e) {
        console.error("[V8Inspector] Parse error:", e);
      }
    });
  }

  private emitEvent(method: string, params: any): void {
    const listeners = this.eventListeners.get(method);
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(params);
        } catch (e) {
          console.error(`[V8Inspector] Event listener error for ${method}:`, e);
        }
      }
    }
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeout = 10000): Promise<any> {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("V8 Inspector not connected");
    }

    const id = ++this.messageId;
    const message: any = { id, method, params };
    if (sessionId || this.mainSessionId) {
      message.sessionId = sessionId || this.mainSessionId;
    }

    return new Promise((resolve, reject) => {
      const timeoutHandle = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`Inspector command timeout: ${method}`));
      }, timeout);

      this.pendingRequests.set(id, { resolve, reject, timeout: timeoutHandle });

      try {
        this.ws!.send(JSON.stringify(message));
      } catch (err) {
        clearTimeout(timeoutHandle);
        this.pendingRequests.delete(id);
        reject(err);
      }
    });
  }

  // Convenience methods for common operations
  async enableRuntime(): Promise<void> {
    await this.send("Runtime.enable");
  }

  async evaluate(expression: string, options: { returnByValue?: boolean; awaitPromise?: boolean; contextId?: number } = {}): Promise<any> {
    return this.send("Runtime.evaluate", {
      expression,
      returnByValue: options.returnByValue ?? true,
      awaitPromise: options.awaitPromise ?? true,
      contextId: options.contextId,
    });
  }

  async enableDebugger(): Promise<void> {
    await this.send("Debugger.enable");
  }

  async enableConsole(): Promise<void> {
    await this.send("Console.enable");
  }

  async enableProfiler(): Promise<void> {
    await this.send("Profiler.enable");
  }

  async getMainSession(): Promise<string> {
    if (this.mainSessionId) return this.mainSessionId;

    // Get the main session by evaluating a simple expression
    const result = await this.send("Runtime.evaluate", { expression: "1", returnByValue: true });
    // The main session is usually the default (no sessionId needed)
    this.mainSessionId = "";
    return "";
  }

  on(event: string, listener: (params: any) => void): this {
    const listeners = this.eventListeners.get(event) || new Set();
    listeners.add(listener);
    this.eventListeners.set(event, listeners);
    return this;
  }

  off(event: string, listener: (params: any) => void): this {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.delete(listener);
    }
    return this;
  }

  isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  async disconnect(): Promise<void> {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.pendingRequests.clear();
    this.eventListeners.clear();
  }
}