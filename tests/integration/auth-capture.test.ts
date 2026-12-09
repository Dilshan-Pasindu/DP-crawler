import http from "node:http";
import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { CDPBrowser } from "../../src/adapters/web/cdp/browser.js";
import { applySessionStorageReplay, buildContextOptions, captureInteractiveWebAuth } from "../../src/adapters/web/auth.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

it("captures live authentication and replays cookies/local/session storage in a fresh browser", async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end('<main id="app">Account</main>');
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  const origin = `http://127.0.0.1:${address.port}`;
  const dir = await mkdtemp(path.join(os.tmpdir(), "dp-auth-roundtrip-"));
  const storageStateOut = path.join(dir, "state.json");
  const sessionStorageOut = path.join(dir, "session.json");
  const browser = await CDPBrowser.launch({ headless: true });
  try {
    await captureInteractiveWebAuth({
      browser, target: makeDefaultTarget({ entryPoint: origin, allowedOrigins: [origin], auth: { mode: "interactive", expectedAuthenticatedSelector: "#app" } }),
      storageStateOut, sessionStorageOut,
      waitForReady: async page => {
        await page.evaluate(`() => {
          document.cookie = 'session=fixture-cookie; Path=/; SameSite=Lax';
          localStorage.setItem('account', 'fixture-account');
          sessionStorage.setItem('workspace', 'fixture-workspace');
        }`);
      },
    });
    await browser.close();
    const replayBrowser = await CDPBrowser.launch({ headless: true });
    try {
      const target = makeDefaultTarget({ entryPoint: origin, allowedOrigins: [origin], auth: { mode: "replay", storageStatePath: storageStateOut, sessionStoragePath: sessionStorageOut } });
      const context = await replayBrowser.newContext(buildContextOptions(target));
      await applySessionStorageReplay(context, target);
      const page = await context.newPage();
      await page.goto(origin);
      expect(await page.evaluate('() => localStorage.getItem("account")')).toBe("fixture-account");
      expect(await page.evaluate('() => sessionStorage.getItem("workspace")')).toBe("fixture-workspace");
      expect(await page.evaluate('() => document.cookie')).toContain("session=fixture-cookie");
      await page.goto(origin.replace("127.0.0.1", "localhost"));
      expect(await page.evaluate('() => localStorage.getItem("account")')).toBeNull();
      expect(await page.evaluate('() => sessionStorage.getItem("workspace")')).toBeNull();
      expect(await page.evaluate('() => document.cookie')).not.toContain("session=fixture-cookie");
      await context.tracing.start();
      await page.evaluate('() => document.body.dataset.traced = "yes"');
      const tracePath = path.join(dir, "trace.json");
      await context.tracing.stop({ path: tracePath });
      const trace = JSON.parse(await readFile(tracePath, "utf8"));
      expect(Array.isArray(trace.traceEvents)).toBe(true);
      expect(trace.traceEvents.length).toBeGreaterThan(0);
    } finally { await replayBrowser.close(); }
  } finally {
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

it.each(["closed window", "missing account selector"])("does not save invalid authentication: %s", async failure => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dp-auth-invalid-"));
  const browser = await CDPBrowser.launch({ headless: true });
  const storageStateOut = path.join(dir, "state.json");
  const sessionStorageOut = path.join(dir, "session.json");
  try {
    await expect(captureInteractiveWebAuth({
      browser,
      target: makeDefaultTarget({ entryPoint: "about:blank", auth: { mode: "interactive", expectedAuthenticatedSelector: "#signed-in-account" } }),
      storageStateOut, sessionStorageOut,
      waitForReady: async page => { if (failure === "closed window") await page.close(); },
    })).rejects.toThrow(failure === "closed window" ? "Keep the authentication window open" : "expected authenticated UI selector is missing");
    await expect(access(storageStateOut)).rejects.toThrow();
    await expect(access(sessionStorageOut)).rejects.toThrow();
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 15_000);
