#!/usr/bin/env node
/**
 * Electron V8 Inspector Diagnostics
 * Tests --inspect protocol for main process
 */

import { WebSocket } from "ws";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";

interface InspectorMessage {
  id?: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

class InspectorConnection {
  private ws: WebSocket | null = null;
  private messageId = 0;
  private pendingRequests = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }>();

  async connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("open", () => resolve());
      this.ws.on("error", reject);
      this.ws.on("message", (data: Buffer) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.id !== undefined) {
            const p = this.pendingRequests.get(msg.id);
            if (p) { clearTimeout(p.timeout); this.pendingRequests.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
          } else {
            console.log("[Inspector] Event:", msg.method);
          }
        } catch (e) { console.error("[Inspector] Parse:", e); }
      });
    });
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeout = 10000): Promise<any> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("Not connected");
    const id = ++this.messageId;
    const msg: InspectorMessage = { id, method, params, sessionId };
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pendingRequests.delete(id); reject(new Error(`Timeout: ${method}`)); }, timeout);
      this.pendingRequests.set(id, { resolve, reject, timeout: t });
      this.ws!.send(JSON.stringify(msg));
    });
  }

  async disconnect(): Promise<void> { this.ws?.close(); }
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function launchFixtureWithInspect(): Promise<{ wsEndpoint: string; proc: ChildProcess }> {
  const fixtureDir = path.resolve(process.cwd(), "fixtures/electron");
  const electronBin = path.join(fixtureDir, "node_modules", ".bin", "electron");
  const mainCjs = path.join(fixtureDir, "main.cjs");

  if (!existsSync(electronBin)) throw new Error(`Electron not found at ${electronBin}`);

  const env = { ...process.env, DP_ELECTRON_HEADLESS: "1" };
  delete env.ELECTRON_RUN_AS_NODE;

  const args = [mainCjs, "--inspect=0", "--remote-debugging-port=0", "--disable-gpu", "--disable-software-rasterizer", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check"];
  if (process.platform === "linux") args.push("--no-sandbox");

  const proc = spawn(electronBin, args, { env, stdio: ["ignore", "pipe", "pipe"] });

  let wsEndpoint = "";
  let stderrBuf = "";

  const endpointPromise = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout waiting for inspector wsEndpoint")), 15000);
    const onData = (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      stderrBuf += s;
      // Look for inspector WebSocket
      const m = s.match(/Debugger listening on (ws:\/\/\S+)/) || s.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("exit", (code) => { clearTimeout(timer); if (!wsEndpoint) reject(new Error(`Exited ${code}: ${stderrBuf}`)); });
  });

  wsEndpoint = await endpointPromise;
  return { wsEndpoint, proc };
}

async function main() {
  console.log("=".repeat(60));
  console.log("ELECTRON V8 INSPECTOR DIAGNOSTICS (--inspect)");
  console.log("=".repeat(60));

  const { wsEndpoint, proc } = await launchFixtureWithInspect();
  console.log(`\n[Diag] Connected to: ${wsEndpoint}`);

  const conn = new InspectorConnection();
  await conn.connect(wsEndpoint);

  // V8 Inspector protocol - list targets
  console.log("\n--- Listing targets ---");
  try {
    const targets = await conn.send("Target.getTargets");
    console.log("[Diag] Targets:", JSON.stringify(targets, null, 2));
  } catch (e) {
    console.log("[Diag] Target.getTargets failed:", e);
  }

  // Try Runtime.enable
  console.log("\n--- Testing Runtime ---");
  try {
    await conn.send("Runtime.enable");
    console.log("✅ Runtime.enable");
    const result = await conn.send("Runtime.evaluate", { expression: "1+1", returnByValue: true });
    console.log("✅ Runtime.evaluate:", result);
  } catch (e) {
    console.log("❌ Runtime:", e);
  }

  // Try Debugger
  console.log("\n--- Testing Debugger ---");
  try {
    await conn.send("Debugger.enable");
    console.log("✅ Debugger.enable");
  } catch (e) {
    console.log("❌ Debugger:", e);
  }

  // Try Console
  console.log("\n--- Testing Console ---");
  try {
    await conn.send("Console.enable");
    console.log("✅ Console.enable");
  } catch (e) {
    console.log("❌ Console:", e);
  }

  // Try Profiler
  console.log("\n--- Testing Profiler ---");
  try {
    await conn.send("Profiler.enable");
    console.log("✅ Profiler.enable");
  } catch (e) {
    console.log("❌ Profiler:", e);
  }

  await conn.disconnect();
  proc.kill("SIGTERM");
  await sleep(1000);
  if (!proc.killed) proc.kill("SIGKILL");

  console.log("\n" + "=".repeat(60));
  console.log("V8 INSPECTOR DIAGNOSTICS COMPLETE");
  console.log("=".repeat(60));
}

main().catch(e => { console.error(e); process.exit(1); });