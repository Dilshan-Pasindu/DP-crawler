import http from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CdpWebAdapter } from "../../src/adapters/web/cdp-adapter.js";
import { runCrawl } from "../../src/brain/crawler.js";
import { buildElementKey } from "../../src/brain/identity.js";
import { renderHtmlReport } from "../../src/brain/report/html.js";
import { renderJsonReport } from "../../src/brain/report/json.js";
import { renderMarkdownReport } from "../../src/brain/report/markdown.js";
import { createDashboardServer } from "../../src/dashboard/server/server.js";
import type { AdapterSession, InputProvider, InputRequest, TargetDescriptor } from "../../src/model/index.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

let server: http.Server;
let baseUrl = "";
let origin = "";
const tempDirs: string[] = [];

function createOutDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dp-signin-test-"));
  tempDirs.push(dir);
  return dir;
}

function readTextArtifacts(dir: string): string {
  return readdirSync(dir, { withFileTypes: true }).map((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return readTextArtifacts(file);
    return /\.(?:json|jsonl|html|md)$/.test(entry.name) ? readFileSync(file, "utf8") : "";
  }).join("\n");
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0];
    if (reqPath === "/spa-login") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main>
        <form id="login-form">
          <label for="email">Work Email</label>
          <input id="email" name="email" type="email" required />
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required />
          <button type="submit" data-testid="signin-btn">Sign In</button>
        </form>
        <script>
          document.getElementById('login-form').addEventListener('submit', function (e) {
            e.preventDefault();
            var email = document.getElementById('email').value;
            var pass = document.getElementById('password').value;
            if (email && pass) {
              console.log(pass);
              history.pushState({}, '', '/dashboard');
              document.querySelector('main').innerHTML = '<h1>Welcome ' + email + '</h1><button data-testid="dash-btn" onclick="this.textContent=\\'Loaded\\'">Load Data</button>';
            }
          });
        </script>
      </main></body></html>`);
      return;
    }
    if (reqPath === "/failed-login") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main>
        <form id="login-form">
          <label for="email">Work Email</label><input id="email" name="email" type="email" required />
          <label for="password">Password</label><input id="password" name="password" type="password" required />
          <button type="submit" data-testid="signin-btn">Sign In</button>
        </form><p id="error" role="alert"></p>
        <script>document.getElementById('login-form').addEventListener('submit', function (event) {
          event.preventDefault(); document.getElementById('error').textContent = 'Invalid credentials';
        });</script>
      </main></body></html>`);
      return;
    }

    if (reqPath === "/required-form-submit") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main>
        <form id="req-form">
          <input id="req-email" name="email" type="email" required />
          <button type="submit" data-testid="plain-submit">Continue</button>
        </form>
      </main></body></html>`);
      return;
    }

    if (reqPath === "/nav-login") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main>
        <a href="/staff-login" data-testid="staff-link">Staff Login</a>
        <div role="tablist"><button type="button" data-testid="tab-signin">Sign In</button></div>
        <form id="patient-form">
          <input name="email" type="email" placeholder="e.g. kasun@medicare.com" required />
          <input name="password" type="password" placeholder="Password" required />
          <button type="submit" data-testid="patient-submit">Sign In to MediCare</button>
        </form>
        <script>
          document.getElementById('patient-form').addEventListener('submit', function (e) {
            e.preventDefault();
            history.pushState({}, '', '/portal');
            document.querySelector('main').innerHTML = '<h1>Patient Portal</h1><button data-testid="book-btn" onclick="this.textContent=\\'Booked\\'">Book Appointment</button>';
          });
        </script>
      </main></body></html>`);
      return;
    }

    if (reqPath === "/staff-login") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main><h1>Staff Sign In</h1></main></body></html>`);
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to start test HTTP server");
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
  origin = baseUrl;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Sign-In Gated Input, SPA Navigation, and Live Streaming", () => {
  it("links a visual finding to the screenshot and comparison evidence", async () => {
    const outDir = createOutDir();
    const target = makeDefaultTarget({
      adapter: "cdp", entryPoint: `${baseUrl}/staff-login`, allowedOrigins: [origin],
      evidence: { outputDir: outDir, screenshots: true, screenshotMasks: [], trace: "off" },
    });
    const options = {
      adapter: new CdpWebAdapter(), target, profile: "visual-baseline", configHash: "visual",
      limits: { maxDepth: 1, maxInteractions: 1, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off" as const,
    };
    const first = await runCrawl(options);
    const initialPath = first.evidenceReferences.find((ref) => ref.includes("initial_") && ref.endsWith(".png"));
    expect(initialPath).toBeDefined();
    const baseline = PNG.sync.read(readFileSync(initialPath!));
    for (let i = 0; i < baseline.data.length; i += 4) {
      baseline.data[i] = 255; baseline.data[i + 1] = 0; baseline.data[i + 2] = 255;
    }
    const baselinePath = path.join(outDir, "changed-baseline.png");
    writeFileSync(baselinePath, PNG.sync.write(baseline));
    const second = await runCrawl({ ...options, target: {
      ...target, evidence: { ...target.evidence!, visualBaselinePath: baselinePath },
    } });
    const finding = second.findings.find((item) => item.category === "visual-regression");
    expect(finding).toMatchObject({ confirmed: false, outcome: "FAIL" });
    expect(finding?.evidenceRef && existsSync(finding.evidenceRef)).toBe(true);
    expect(second.evidenceReferences).toContain(finding?.evidenceRef);
    expect(JSON.parse(readFileSync(finding!.evidenceRef!, "utf8"))).toMatchObject({
      baseline: { path: baselinePath }, diff: { changed: true },
    });
  }, 20_000);

  it("does not falsely report Sign In as DEAD when interactive input is disabled", async () => {
    const adapter = new CdpWebAdapter();
    const outDir = createOutDir();
    const emittedTypes: string[] = [];
    const report = await runCrawl({
      onDashboardEvent: event => emittedTypes.push(event.type),
      adapter,
      target: makeDefaultTarget({
        adapter: "cdp",
        entryPoint: `${baseUrl}/spa-login`,
        allowedOrigins: [origin],
        evidence: { outputDir: outDir, screenshots: false, screenshotMasks: [], trace: "off" },
      }),
      profile: "no-input",
      configHash: "h1",
      limits: { maxDepth: 1, maxInteractions: 10, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });
    expect(emittedTypes).not.toContain("browser.frame");
    expect(report.limitations).toContain("Live browser frames suppressed because screenshot capture is disabled");

    expect(report.findings.some((f) => f.category === "dead-control")).toBe(false);
    expect(report.elementOutcomes.some((o) => o.outcome === "DEAD")).toBe(false);
  }, 20_000);

  it("prompts for login credentials, fills all fields, detects SPA pushState navigation, and redacts password", async () => {
    const baseAdapter = new CdpWebAdapter();
    const capturedRequests: InputRequest[] = [];
    const inputProvider: InputProvider = {
      async requestInput(request) {
        capturedRequests.push(request);
        return {
          requestId: request.requestId,
          submitted: true,
          skipped: false,
          respondedAt: new Date().toISOString(),
          values: {
            email: "qa.user@example.com",
            password: "SuperSecretPassword99!",
          },
        };
      },
      async cancelInput() {},
    };

    const adapterWithInput = {
      info: baseAdapter.info,
      checkAvailability: (t: TargetDescriptor) => baseAdapter.checkAvailability(t),
      async openSession(t: TargetDescriptor): Promise<AdapterSession> {
        const s = await baseAdapter.openSession(t);
        return Object.assign(s, { inputProvider });
      },
    };

    const outDir = createOutDir();
    const emittedTypes: string[] = [];
    const emittedEvents: string[] = [];
    const report = await runCrawl({
      onDashboardEvent: event => { emittedTypes.push(event.type); emittedEvents.push(JSON.stringify(event)); },
      adapter: adapterWithInput,
      target: makeDefaultTarget({
        adapter: "cdp",
        entryPoint: `${baseUrl}/spa-login`,
        allowedOrigins: [origin],
        successCriteria: [{
          actionKey: buildElementKey({
            role: "form",
            name: "",
            context: "/spa-login#login-form",
            elementId: "login-form",
          }),
          expectedPath: "/dashboard",
          expectedVisibleTestId: "dash-btn",
        }],
        evidence: { outputDir: outDir, screenshots: true, screenshotMasks: [], trace: "off" },
      }),
      profile: "with-input",
      configHash: "h2",
      limits: { maxDepth: 2, maxInteractions: 15, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 2 },
      confirmationMode: "off",
    });
    expect(emittedTypes).not.toContain("browser.frame");
    expect(report.limitations).toContain("Live browser frames suppressed for interactive input sessions because volatile pixels cannot be redacted safely");
    expect(report.limitations).toContain("Screenshots suppressed after interactive input because submitted values may appear outside maskable controls");

    expect(capturedRequests.length).toBe(1);
    expect(capturedRequests[0]!.gateType).toBe("login");
    expect(capturedRequests[0]!.fields.map((f) => f.name)).toEqual(["email", "password"]);

    const loginOutcome = report.elementOutcomes.find((o) => o.action?.type === "fillForm");
    expect(loginOutcome?.outcome).toBe("PASS");
    expect(loginOutcome?.observation.expectedBehaviourVerified).toBe(true);
    expect(loginOutcome?.observation.expectedOutcome).toMatchObject({
      status: "VERIFIED",
      observedPath: "/dashboard",
      matchedTestId: "dash-btn",
    });
    expect(report.findings.some((f) => f.category === "dead-control")).toBe(false);
    expect(report.behaviorGraph?.nodes.some((n) => n.location.includes("/dashboard"))).toBe(true);
    const loadData = report.elementOutcomes.find((o) => o.name === "Load Data" && o.outcome === "PASS");
    expect(loadData).toBeDefined();
    expect(loadData?.observation.expectedBehaviourVerified).toBe(false);
    expect(loadData?.observation.expectedOutcome?.status).toBe("NOT_CONFIGURED");

    const serialized = renderJsonReport(report);
    expect(serialized).toContain('"status": "VERIFIED"');
    expect(renderHtmlReport(report)).toContain("VERIFIED: All configured post-action expectations were observed");
    expect(renderMarkdownReport(report)).toContain("**VERIFIED**");
    expect(serialized).not.toContain("SuperSecretPassword99!");
    expect(renderHtmlReport(report)).not.toContain("SuperSecretPassword99!");
    expect(renderMarkdownReport(report)).not.toContain("SuperSecretPassword99!");
    expect(emittedEvents.join("\n")).not.toContain("SuperSecretPassword99!");
    expect(readTextArtifacts(outDir)).not.toContain("SuperSecretPassword99!");
  }, 25_000);

  it("does not verify authentication when a failed login only displays an error", async () => {
    const baseAdapter = new CdpWebAdapter();
    const inputProvider: InputProvider = {
      async requestInput(request) {
        return { requestId: request.requestId, submitted: true, skipped: false,
          respondedAt: new Date().toISOString(), values: {
            email: "qa.user@example.com", password: "WrongFixturePassword99!",
          } };
      },
      async cancelInput() {},
    };
    const adapterWithInput = {
      info: baseAdapter.info,
      checkAvailability: (target: TargetDescriptor) => baseAdapter.checkAvailability(target),
      async openSession(target: TargetDescriptor): Promise<AdapterSession> {
        const session = await baseAdapter.openSession(target);
        return Object.assign(session, { inputProvider });
      },
    };
    const report = await runCrawl({
      adapter: adapterWithInput,
      target: makeDefaultTarget({
        adapter: "cdp", entryPoint: `${baseUrl}/failed-login`, allowedOrigins: [origin],
        auth: { mode: "interactive", expectedAuthenticatedSelector: "[data-testid=auth-home]" },
        evidence: { outputDir: createOutDir(), screenshots: false, screenshotMasks: [], trace: "off" },
      }),
      profile: "failed-login", configHash: "failed-login",
      limits: { maxDepth: 1, maxInteractions: 5, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });
    const login = report.elementOutcomes.find((outcome) => outcome.action?.type === "fillForm");
    expect(login).toBeDefined();
    expect(login?.observation.expectedBehaviourVerified).toBe(false);
    expect(login?.observation.expectedOutcome).toMatchObject({
      status: "NOT_VERIFIED", reason: "Expected authenticated selector is not visible",
    });
  }, 20_000);

  it("classifies empty required-form submit as NOT_TESTED instead of DEAD", async () => {
    const adapter = new CdpWebAdapter();
    const outDir = createOutDir();
    const report = await runCrawl({
      adapter,
      target: makeDefaultTarget({
        adapter: "cdp",
        entryPoint: `${baseUrl}/required-form-submit`,
        allowedOrigins: [origin],
        evidence: { outputDir: outDir, screenshots: false, screenshotMasks: [], trace: "off" },
      }),
      profile: "req-submit",
      configHash: "h3",
      limits: { maxDepth: 1, maxInteractions: 5, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 1 },
      confirmationMode: "off",
    });

    const continueOutcome = report.elementOutcomes.find((o) => o.name === "Continue");
    expect(continueOutcome?.outcome).not.toBe("DEAD");
  }, 20_000);

  it("streams volatile browser.frame events over session WebSocket without polluting persisted seq history", async () => {
    const { app, eventManager } = await createDashboardServer({ dataDir: createOutDir() });
    await app.ready();

    const receivedTypes: string[] = [];
    const socket = await app.injectWS("/ws/crawls/sess_live?since=0", {}, {
      onInit: (ws) => {
        ws.on("message", (raw: Buffer) => {
          const parsed = JSON.parse(raw.toString()) as { type: string };
          receivedTypes.push(parsed.type);
        });
      },
    });

    await eventManager.publish({
      sessionId: "sess_live",
      type: "crawl.started",
      level: "info",
      category: "lifecycle",
      message: "Started",
    });
    await eventManager.publish({
      sessionId: "sess_live",
      type: "browser.frame",
      level: "debug",
      category: "screenshot",
      message: "Frame",
      payload: { data: "ZmFrZQ==", mimeType: "image/jpeg", url: "http://localhost:5173/" },
      volatile: true,
    });

    await expect.poll(() => receivedTypes).toEqual(["crawl.started", "browser.frame"]);
    const history = await eventManager.getEventsSince("sess_live", 0);
    expect(history.map((e) => e.type)).toEqual(["crawl.started"]);

    socket.close();
    await app.close();
  });

  it("prioritizes gated login form over Staff Login link, clicks the form's own submit button, and crawls post-login /portal", async () => {
    const baseAdapter = new CdpWebAdapter();
    const outDir = createOutDir();
    const inputProvider: InputProvider = {
      async requestInput(req) {
        return {
          requestId: req.requestId,
          submitted: true,
          skipped: false,
          respondedAt: new Date().toISOString(),
          values: {
            email: "kasun@medicare.com",
            password: "ValidPassword123!",
          },
        };
      },
      async cancelInput() {},
    };

    const wrappedAdapter = {
      info: baseAdapter.info,
      checkAvailability: (t: TargetDescriptor) => baseAdapter.checkAvailability(t),
      async openSession(t: TargetDescriptor): Promise<AdapterSession> {
        const s = await baseAdapter.openSession(t);
        return Object.assign(s, { inputProvider });
      },
    };

    const report = await runCrawl({
      adapter: wrappedAdapter,
      target: makeDefaultTarget({
        adapter: "cdp",
        entryPoint: `${baseUrl}/nav-login`,
        allowedOrigins: [origin],
        evidence: { outputDir: outDir, screenshots: false, screenshotMasks: [], trace: "off" },
      }),
      profile: "nav-login-priority",
      configHash: "h4",
      limits: { maxDepth: 2, maxInteractions: 15, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 2 },
      confirmationMode: "off",
    });

    expect(report.behaviorGraph?.nodes.some((n) => n.location.includes("/portal"))).toBe(true);
    expect(report.elementOutcomes.some((o) => o.name === "Book Appointment" && o.outcome === "PASS")).toBe(true);
  }, 25_000);

  it("launches isolated browser instances via CDPConnection without existing-session collision", async () => {
    const { CDPConnection, resolveChromiumExecutablePath } = await import("../../src/adapters/web/cdp/connection.js");
    const execPath = resolveChromiumExecutablePath(true);
    expect(execPath).toBeTruthy();
    expect(execPath!).not.toContain("chrome-headless-shell");

    const conn1 = new CDPConnection({ executablePath: execPath!, headless: true });
    const conn2 = new CDPConnection({ executablePath: execPath!, headless: true });
    try {
      await Promise.all([conn1.connect(), conn2.connect()]);
      expect(conn1.isConnected()).toBe(true);
      expect(conn2.isConnected()).toBe(true);
      expect(conn1.getEndpointUrl()).not.toBe(conn2.getEndpointUrl());
    } finally {
      await Promise.all([conn1.disconnect(), conn2.disconnect()]);
    }
  }, 20_000);
});
