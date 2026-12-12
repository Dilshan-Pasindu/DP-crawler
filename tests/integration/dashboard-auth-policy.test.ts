import http from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { createDashboardServer } from "../../src/dashboard/server/server.js";
import { loadRunEvidence } from "../../src/evidence/store.js";
import type { CrawlReport } from "../../src/model/index.js";

it.each([false, true])("dashboard login HTTP exception permitted=%s", async permitted => {
  let loginPosts = 0;
  let unrelatedPosts = 0;
  const targetServer = http.createServer((req, res) => {
    if (req.url === "/api/auth/login" && req.method === "POST") {
      loginPosts++;
      res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": "session=fixture; Path=/; SameSite=Lax" });
      res.end('{"authenticated":true}');
      return;
    }
    if (req.method === "POST") { unrelatedPosts++; res.end("unexpected"); return; }
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><html><body><main>
      <form id="login"><label>Email<input name="email" type="email" required></label>
      <label>Password<input name="password" type="password" required></label>
      <button type="submit" data-testid="login-submit">Sign in</button></form><p id="message"></p>
      <script>document.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        try {
          const response = await fetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: document.querySelector('[name=email]').value, password: document.querySelector('[name=password]').value }) });
          if (!response.ok) throw new Error('Authentication rejected');
          history.pushState({}, '', '/dashboard');
          document.querySelector('main').innerHTML = '<h1 id="account">Account</h1><button data-testid="inspect-workspace">Inspect workspace</button>';
          document.querySelector('button').onclick = function() { this.textContent = "Workspace inspected"; };
        } catch { document.getElementById('message').textContent = 'Login could not complete'; }
      };</script></main></body></html>`);
  });
  await new Promise<void>(resolve => targetServer.listen(0, "127.0.0.1", resolve));
  const address = targetServer.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  const origin = `http://127.0.0.1:${address.port}`;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dp-dashboard-login-"));
  const { app, storage, crawlManager } = await createDashboardServer({ dataDir });
  let sessionId: string | undefined;
  try {
    const projectResponse = await app.inject({ method: "POST", url: "/api/projects", payload: { name: "Authentication fixture", platform: "web", adapter: "cdp", entryPoint: `${origin}/login`, environment: "test" } });
    expect(projectResponse.statusCode).toBe(201);
    const config = {
      name: "Controlled login", target: { platform: "web", adapter: "cdp", entryPoint: `${origin}/login` },
      scope: { maxDepth: 2, maxInteractions: 8, maxRunMinutes: 1, maxElementRetries: 0, maxRediscoveryPerState: 2 },
      capture: { screenshots: false, showLiveBrowser: false, enableInteractiveInput: true },
      safety: { testEnvironmentConfirmed: true, allowedOrigins: [origin], verificationLevel: "MEDIUM", httpMutationPolicy: permitted ? "allow" : "block",
        allowHttpMutations: [{ method: "POST", endpoint: "/api/auth/login", reason: "Isolated local login fixture" }] },
    };
    const launched = await app.inject({ method: "POST", url: "/api/crawls", payload: { projectId: projectResponse.json().data.id, config, confirmedElevated: true } });
    expect(launched.statusCode).toBe(201);
    sessionId = launched.json().data.id;
    let request: { requestId: string; fields: { name: string; type: string }[] } | undefined;
    await expect.poll(async () => {
      const response = await app.inject({ method: "GET", url: `/api/crawls/${sessionId}/input-requests` });
      request = response.json().data.items.find((item: { status: string }) => item.status === "pending");
      return Boolean(request);
    }, { timeout: 15_000 }).toBe(true);
    const values = Object.fromEntries(request!.fields.map(field => [field.name, field.type === "password" ? "fixture-secret-value" : "test@example.com"]));
    const submitted = await app.inject({ method: "POST", url: `/api/crawls/${sessionId}/input-requests/${request!.requestId}/respond`, payload: { values } });
    expect(submitted.statusCode).toBe(200);
    await expect.poll(async () => (await storage.listSessions()).find(session => session.id === sessionId)?.state, { timeout: 20_000 }).toBe("completed");
    const session = (await storage.listSessions()).find(item => item.id === sessionId)!;
    const rawReport = await readFile(path.join(session.outputDir, "report.json"), "utf8");
    const report = JSON.parse(rawReport) as CrawlReport;
    expect(rawReport).not.toContain("fixture-secret-value");
    const evidenceDir = path.join(session.outputDir, session.runId);
    const manifest = JSON.parse(await readFile(path.join(evidenceDir, "manifest.json"), "utf8"));
    const normalizedText = await readFile(path.join(evidenceDir, "evidence/normalized-events.jsonl"), "utf8");
    const correlationText = await readFile(path.join(evidenceDir, "evidence/correlations.jsonl"), "utf8");
    expect(manifest.evidence.normalizedEvents.count).toBeGreaterThan(0);
    expect(manifest.evidence.normalizedEvents.count).toBe(normalizedText.trim().split("\n").length);
    expect(manifest.evidence.normalizedEvents.sha256).toBe(createHash("sha256").update(normalizedText).digest("hex"));
    expect(manifest.evidence.correlations.count).toBe(correlationText.trim().split("\n").length);
    expect(manifest.evidence.correlations.sha256).toBe(createHash("sha256").update(correlationText).digest("hex"));
    const rawProtocolText = await readFile(path.join(evidenceDir, "evidence/raw-cdp.jsonl"), "utf8");
    expect(manifest.evidence.rawCdpEvents.count).toBeGreaterThan(0);
    expect(manifest.evidence.rawCdpEvents.count).toBe(rawProtocolText.trim().split("\n").length);
    expect(manifest.evidence.rawCdpEvents.sha256).toBe(createHash("sha256").update(rawProtocolText).digest("hex"));
    expect(rawProtocolText).not.toContain("fixture-secret-value");
    expect(rawProtocolText).not.toContain("test@example.com");
    expect(rawProtocolText).not.toContain("postData");
    expect(manifest.evidence.correlations.count).toBeGreaterThan(0);
    expect(normalizedText).not.toContain("fixture-secret-value");
    expect(correlationText).not.toContain("fixture-secret-value");
    if (!permitted) {
      expect(normalizedText).toContain("safety-policy-blocked");
      const networkText = await readFile(path.join(evidenceDir, "evidence/network-requests.jsonl"), "utf8");
      expect(networkText).toContain("blocked-by-policy");
    }
    const outcomes = JSON.stringify(report.elementOutcomes.map(({ name, outcome, reason }) => ({ name, outcome, reason })));
    expect(loginPosts, outcomes).toBe(permitted ? 1 : 0);
    expect(unrelatedPosts).toBe(0);
    if (permitted) {
      expect(report.elementOutcomes.some(outcome => outcome.name === "Inspect workspace" && outcome.outcome === "PASS")).toBe(true);
    } else {
      expect(report.elementOutcomes.some(outcome => outcome.outcome === "BLOCKED" && outcome.reason?.includes("HTTP mutation blocked")), outcomes).toBe(true);
      const events = await storage.loadSessionEvents(session.id);
      expect(events.some(event => event.type === "network.failure" && event.payload.blockedBySafetyGuard === true)).toBe(true);
    }
    await writeFile(path.join(evidenceDir, "evidence/normalized-events.jsonl"), normalizedText.replace("application", "tampered"));
    await expect(loadRunEvidence(session.outputDir)).rejects.toThrow("Finalized evidence integrity mismatch: normalized-events.jsonl");
    await writeFile(path.join(evidenceDir, "evidence/normalized-events.jsonl"), "{broken-json}\n");
    await expect(loadRunEvidence(session.outputDir)).rejects.toThrow("Corrupt finalized evidence stream: normalized-events.jsonl");
  } finally {
    if (sessionId) await crawlManager.cancelCrawl(sessionId);
    await app.close();
    await new Promise<void>(resolve => targetServer.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
}, 45_000);
