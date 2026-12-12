#!/usr/bin/env node
/**
 * Electron CDP Diagnostics - NON-HEADLESS MODE
 */

import { WebSocket } from "ws";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";

interface CDPResponse { id: number; result?: any; error?: { code: number; message: string } }
interface CDPEvent { method: string; params: any; sessionId?: string }

class CDPConnection {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, { resolve: (v: CDPResponse) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }>();
  private eventListeners = new Map<string, Set<(e: CDPEvent) => void>>();

  async connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("open", () => { this.setupHandler(); resolve(); });
      this.ws.on("error", reject);
    });
  }

  private setupHandler() {
    this.ws!.on("message", (data: Buffer) => {
      try {
        const msg = JSON.parse(data.toString());
        if ("id" in msg) {
          const p = this.pendingRequests.get(msg.id);
          if (p) { clearTimeout(p.timeout); this.pendingRequests.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg); }
        } else {
          const listeners = this.eventListeners.get(msg.method);
          if (listeners) for (const l of listeners) l(msg);
        }
      } catch (e) {}
    });
  }

  on(event: string, l: (e: CDPEvent) => void): this {
    const s = this.eventListeners.get(event) || new Set(); s.add(l); this.eventListeners.set(event, s); return this;
  }

  async send(method: string, params: any = {}, sessionId?: string, timeout = 10000): Promise<CDPResponse> {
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

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function launchFixture(headless: boolean): Promise<{ wsEndpoint: string; proc: ChildProcess }> {
  const fixtureDir = path.resolve(process.cwd(), "fixtures/electron");
  const electronBin = path.join(fixtureDir, "node_modules", ".bin", "electron");
  const mainCjs = path.join(fixtureDir, "main.cjs");

  const env = { ...process.env };
  if (headless) env.DP_ELECTRON_HEADLESS = "1";
  else delete env.DP_ELECTRON_HEADLESS;
  delete env.ELECTRON_RUN_AS_NODE;

  const args = [mainCjs, "--remote-debugging-port=0", "--disable-gpu", "--disable-software-rasterizer", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check"];
  if (process.platform === "linux") args.push("--no-sandbox");

  const proc = spawn(electronBin, args, { env, stdio: ["ignore", "pipe", "pipe"] });

  let wsEndpoint = "";
  const endpointPromise = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout")), 15000);
    const onData = (chunk: Buffer) => {
      const s = chunk.toString();
      const m = s.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    proc.stdout?.on("data", onData); proc.stderr?.on("data", onData);
    proc.on("exit", (code) => { clearTimeout(timer); if (!wsEndpoint) reject(new Error(`Exited ${code}`)); });
  });

  wsEndpoint = await endpointPromise;
  return { wsEndpoint, proc };
}

async function testConnection(conn: CDPConnection, label: string) {
  console.log(`\n--- ${label} ---`);
  // Target.getTargets
  try {
    const t = await conn.send("Target.getTargets");
    console.log("Target.getTargets:", JSON.stringify(t.result?.targetInfos?.map((x: any) => ({ id: x.targetId, type: x.type, url: x.url, attached: x.attached })), null, 2));
  } catch (e) { console.log("Target.getTargets failed:", (e as Error).message); }

  // Test domains
  const domains = ["Runtime.enable", "Page.enable", "DOM.enable", "Network.enable", "Accessibility.enable", "Target.setAutoAttach"];
  for (const d of domains) {
    try { await conn.send(d); console.log(`  ✅ ${d}`); }
    catch (e) { console.log(`  ❌ ${d}: ${(e as Error).message}`); }
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log("ELECTRON CDP DIAGNOSTICS - COMPARING HEADLESS vs NON-HEADLESS");
  console.log("=".repeat(60));

  for (const headless of [true, false]) {
    console.log(`\n\n${"=".repeat(60)}`);
    console.log(`TESTING ${headless ? "HEADLESS" : "NON-HEADLESS"} MODE`);
    console.log(`${"=".repeat(60)}`);

    const { wsEndpoint, proc } = await launchFixture(headless);
    console.log(`[Diag] ${headless ? "Headless" : "Non-headless"} endpoint: ${wsEndpoint}`);

    const conn = new CDPConnection();
    await conn.connect(wsEndpoint);

    await testConnection(conn, `Browser connection (${headless ? "headless" : "non-headless"})`);

    // Get targets and try attaching
    try {
      const targets = await conn.send("Target.getTargets");
      const pageTarget = (targets.result?.targetInfos || []).find((t: any) => t.type === "page" && t.url && !t.url.startsWith("devtools://"));
      if (pageTarget) {
        console.log(`\n--- Attaching to page ${pageTarget.targetId} (flatten=true) ---`);
        const attach = await conn.send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
        const sessionId = attach.result?.sessionId;
        if (sessionId) {
          await testConnection(conn, `Renderer session (${headless ? "headless" : "non-headless"})`);
          await conn.send("Target.detachFromTarget", { targetId: pageTarget.targetId, sessionId });
        }
      }
    } catch (e) { console.log("Attach test failed:", (e as Error).message); }

    await conn.disconnect();
    proc.kill("SIGTERM"); await sleep(1000);
    if (!proc.killed) proc.kill("SIGKILL");
  }
}

main().catch(e => { console.error(e); process.exit(1); });