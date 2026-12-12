#!/usr/bin/env node
/**
 * Electron CDP Diagnostics
 * Tests CDP capabilities of Electron renderer target
 */

import { WebSocket } from "ws";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";

interface CDPMessage {
  id?: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

interface CDPResponse {
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface CDPEvent {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

class CDPConnection {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, { resolve: (v: CDPResponse) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }>();
  private eventListeners = new Map<string, Set<(event: CDPEvent) => void>>();

  async connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("open", () => {
        this.setupMessageHandler();
        resolve();
      });
      this.ws.on("error", (err) => reject(err));
      this.ws.on("close", () => console.log("[Diag] WebSocket closed"));
    });
  }

  private setupMessageHandler(): void {
    this.ws!.on("message", (data: Buffer) => {
      try {
        const msg = JSON.parse(data.toString()) as CDPResponse | CDPEvent;
        if ("id" in msg) {
          const pending = this.pendingRequests.get(msg.id);
          if (pending) {
            clearTimeout(pending.timeout);
            this.pendingRequests.delete(msg.id);
            if (msg.error) pending.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
            else pending.resolve(msg);
          }
        } else {
          this.emitEvent(msg);
        }
      } catch (e) {
        console.error("[Diag] Parse error:", e);
      }
    });
  }

  private emitEvent(event: CDPEvent): void {
    const listeners = this.eventListeners.get(event.method);
    if (listeners) for (const l of listeners) l(event);
  }

  on(event: string, listener: (e: CDPEvent) => void): this {
    const set = this.eventListeners.get(event) || new Set();
    set.add(listener);
    this.eventListeners.set(event, set);
    return this;
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeout = 10000): Promise<CDPResponse> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("Not connected");
    const id = ++this.messageId;
    const msg: CDPMessage = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pendingRequests.delete(id); reject(new Error(`Timeout: ${method}`)); }, timeout);
      this.pendingRequests.set(id, { resolve, reject, timeout: t });
      this.ws!.send(JSON.stringify(msg));
    });
  }

  async disconnect(): Promise<void> {
    this.ws?.close();
  }
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function launchFixture(): Promise<{ wsEndpoint: string; proc: ChildProcess }> {
  const fixtureDir = path.resolve(process.cwd(), "fixtures/electron");
  const electronBin = path.join(fixtureDir, "node_modules", ".bin", "electron");
  const mainCjs = path.join(fixtureDir, "main.cjs");

  if (!existsSync(electronBin)) throw new Error(`Electron not found at ${electronBin}`);

  const env = { ...process.env, DP_ELECTRON_HEADLESS: "1" };
  delete env.ELECTRON_RUN_AS_NODE;

  const args = [mainCjs, "--remote-debugging-port=0", "--disable-gpu", "--disable-software-rasterizer", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check"];
  if (process.platform === "linux") args.push("--no-sandbox");

  const proc = spawn(electronBin, args, { env, stdio: ["ignore", "pipe", "pipe"] });

  let wsEndpoint = "";
  let stdoutBuf = "", stderrBuf = "";

  const endpointPromise = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout waiting for wsEndpoint")), 15000);
    const onData = (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      stdoutBuf += s; stderrBuf += s;
      const m = s.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("exit", (code) => { clearTimeout(timer); if (!wsEndpoint) reject(new Error(`Exited ${code}: ${stdoutBuf}\n${stderrBuf}`)); });
  });

  wsEndpoint = await endpointPromise;
  return { wsEndpoint, proc };
}

async function testDomains(conn: CDPConnection, sessionId: string | undefined, label: string): Promise<Record<string, { supported: boolean; error?: string }>> {
  const domains = [
    "Runtime.enable",
    "Runtime.evaluate",
    "Page.enable",
    "Page.captureScreenshot",
    "Page.getFrameTree",
    "DOM.enable",
    "DOM.getDocument",
    "DOM.querySelector",
    "Network.enable",
    "Accessibility.enable",
    "Accessibility.getFullAXTree",
    "Log.enable",
    "Console.enable",
    "Target.setAutoAttach",
    "Target.getTargets",
    "Input.dispatchMouseEvent",
    "Input.dispatchKeyEvent",
  ];

  const results: Record<string, { supported: boolean; error?: string }> = {};

  for (const domain of domains) {
    try {
      const [method, ...rest] = domain.split(".");
      const params = rest.length ? {} : undefined;
      await conn.send(method, params || {}, sessionId, 5000);
      results[domain] = { supported: true };
      console.log(`  ✅ ${label}: ${domain}`);
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      results[domain] = { supported: false, error: err };
      console.log(`  ❌ ${label}: ${domain} - ${err}`);
    }
  }
  return results;
}

async function main() {
  console.log("=".repeat(60));
  console.log("ELECTRON CDP DIAGNOSTICS");
  console.log("=".repeat(60));

  const { wsEndpoint, proc } = await launchFixture();
  console.log(`\n[Diag] Connected to: ${wsEndpoint}`);

  const conn = new CDPConnection();
  await conn.connect(wsEndpoint);

  // 1. Get targets from browser connection
  console.log("\n--- Browser-level Target.getTargets ---");
  const targetsResp = await conn.send("Target.getTargets");
  console.log("[Diag] Targets:", JSON.stringify(targetsResp.result, null, 2));

  const targetInfos = (targetsResp.result as any)?.targetInfos || [];
  const pageTarget = targetInfos.find((t: any) => t.type === "page" && t.url && !t.url.startsWith("devtools://"));
  const browserTarget = targetInfos.find((t: any) => t.type === "browser");
  const devtoolsTarget = targetInfos.find((t: any) => t.type === "page" && t.url?.startsWith("devtools://"));

  console.log(`\n[Diag] Page target: ${pageTarget?.targetId} (${pageTarget?.url})`);
  console.log(`[Diag] Browser target: ${browserTarget?.targetId}`);
  console.log(`[Diag] DevTools target: ${devtoolsTarget?.targetId}`);

  // 2. Test browser-level domains
  console.log("\n--- Testing browser-level connection (no sessionId) ---");
  await testDomains(conn, undefined, "browser");

  // 3. Test attaching to page target with flatten=true
  if (pageTarget) {
    console.log(`\n--- Attaching to page target ${pageTarget.targetId} with flatten=true ---`);
    try {
      const attachResp = await conn.send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
      const sessionId = (attachResp.result as any)?.sessionId;
      console.log(`[Diag] Attached sessionId: ${sessionId}`);

      if (sessionId) {
        console.log("\n--- Testing flattened session (renderer) ---");
        await testDomains(conn, sessionId, "renderer(flat)");

        // Detach
        await conn.send("Target.detachFromTarget", { targetId: pageTarget.targetId, sessionId });
        console.log("[Diag] Detached from page target");
      }
    } catch (e) {
      console.error("[Diag] Attach failed:", e);
    }
  }

  // 4. Test attaching to browser target
  if (browserTarget) {
    console.log(`\n--- Attaching to browser target ${browserTarget.targetId} ---`);
    try {
      const attachResp = await conn.send("Target.attachToTarget", { targetId: browserTarget.targetId, flatten: true });
      const sessionId = (attachResp.result as any)?.sessionId;
      console.log(`[Diag] Browser sessionId: ${sessionId}`);
      if (sessionId) {
        await testDomains(conn, sessionId, "browser(attached)");
        await conn.send("Target.detachFromTarget", { targetId: browserTarget.targetId, sessionId });
      }
    } catch (e) {
      console.error("[Diag] Browser attach failed:", e);
    }
  }

  // 5. Test direct page WebSocket connection
  if (pageTarget?.webSocketDebuggerUrl) {
    console.log(`\n--- Direct page WebSocket: ${pageTarget.webSocketDebuggerUrl} ---`);
    const pageConn = new CDPConnection();
    try {
      await pageConn.connect(pageTarget.webSocketDebuggerUrl);
      await testDomains(pageConn, undefined, "direct-page");
      await pageConn.disconnect();
    } catch (e) {
      console.error("[Diag] Direct page connect failed:", e);
    }
  } else {
    console.log("\n[Diag] No webSocketDebuggerUrl on page target");
  }

  await conn.disconnect();
  proc.kill("SIGTERM");
  await sleep(1000);
  if (!proc.killed) proc.kill("SIGKILL");

  console.log("\n" + "=".repeat(60));
  console.log("DIAGNOSTICS COMPLETE");
  console.log("=".repeat(60));
}

main().catch(e => { console.error(e); process.exit(1); });