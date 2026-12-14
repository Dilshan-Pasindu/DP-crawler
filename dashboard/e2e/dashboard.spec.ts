import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { InputRequest, InputResponse } from "../../src/dashboard/shared/types.js";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

test.describe("DP Crawler Dashboard E2E & Accessibility", () => {
  let dashboardUrl = "";
  let targetUrl = "";
  let requestInput: (request: InputRequest) => Promise<InputResponse>;
  let closeAll: (() => Promise<void>) | null = null;

  test.beforeAll(async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "dp-dash-e2e-"));
    const targetServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        `<!doctype html><html><head><title>E2E Target</title></head><body><h1>Fixture</h1><button id="ok" onclick="document.body.dataset.ok='1'">Inspect Item</button></body></html>`
      );
    });
    await new Promise<void>((resolve) => targetServer.listen(0, "127.0.0.1", resolve));
    const targetAddr = targetServer.address() as { port: number };
    targetUrl = `http://127.0.0.1:${targetAddr.port}`;

    const { app, crawlManager } = await createDashboardServer({
      dataDir,
      staticDistDir: path.resolve(process.cwd(), "dist"),
    });
    requestInput = (request) => crawlManager["inputRequestManager"].requestInput(request);
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    dashboardUrl = address;

    closeAll = async () => {
      await app.close();
      targetServer.closeAllConnections?.();
      targetServer.close();
      rmSync(dataDir, { recursive: true, force: true });
    };
  });

  test.afterAll(async () => {
    await closeAll?.();
  });

  test("creates project, launches real crawl, inspects live monitor & reports, and passes axe checks", async ({
    page,
  }) => {
    await page.goto(dashboardUrl);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

    // Axe check on Overview
    const overviewAxe = await new AxeBuilder({ page }).analyze();
    expect(overviewAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    // Navigate to Projects & create one
    await page.getByRole("link", { name: "Projects", exact: true }).click();
    await page.getByRole("button", { name: "Create Project" }).first().click();
    await page.getByPlaceholder("My Web App").fill("E2E Local App");
    await page.getByPlaceholder("http://localhost:5173").fill(targetUrl);
    await page.getByRole("dialog").getByRole("button", { name: "Create Project" }).click();
    await expect(page.getByRole("heading", { name: "E2E Local App" })).toBeVisible();

    // Go to New Crawl wizard
    await page.getByRole("link", { name: "New Crawl", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "New Crawl" })).toBeVisible();

    // Step 4: Safety confirmation
    await page.getByRole("button", { name: /4\. Safety/ }).click();
    await page.getByLabel(/I confirm this target is a safe/).check();

    // Step 5: Review & Launch
    await page.getByRole("button", { name: /5\. Review/ }).click();
    await page.getByRole("button", { name: "Run Pre-flight Checks" }).click();
    await expect(page.getByText(/Adapter host availability/i)).toBeVisible();
    await page.getByRole("button", { name: "Launch Crawl" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start Crawl" }).click();

    // Live Monitor opens and crawl completes
    await expect(page.getByText("Completed", { exact: true })).toBeVisible({ timeout: 25000 });

    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    const screenshot = page.getByAltText(/Latest captured screenshot|Live browser viewport/).first();
    await expect(screenshot).toBeVisible();
    await expect.poll(() => screenshot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await page.getByRole("tab", { name: /^Logs/ }).click();
    await expect(page.getByText(/Crawl completed \(.*findings/).first()).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: /^Logs/ }).click();
    await expect(page.getByText(/Crawl completed \(.*findings/).first()).toBeVisible();
    await page.screenshot({ path: "test-results/live-monitor.png", fullPage: true });
    const monitorAxe = await new AxeBuilder({ page }).analyze();
    expect(monitorAxe.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);

    const sessionId = new URL(page.url()).pathname.split("/").at(-1)!;
    const response = requestInput({ requestId: "input_e2e", sessionId, elementKey: "fixture", gateType: "custom", prompt: "Enter fixture value", fields: [{ name: "value", label: "Fixture value", type: "text", required: true, sensitive: false }], timeoutMs: 30000, allowSkip: true, createdAt: new Date().toISOString(), status: "pending" });
    await expect(page.getByLabel("Fixture value", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Input Center/ }).click();
    await page.getByRole("button", { name: "Address Request" }).click({ timeout: 5000 });
    await page.getByLabel("Fixture value", { exact: false }).fill("fixture-value", { timeout: 5000 });
    const submitted = page.waitForResponse((res) => res.url().endsWith("/input-requests/input_e2e/respond") && res.request().method() === "POST", { timeout: 5000 });
    await page.getByRole("button", { name: /Submit/ }).click();
    expect((await submitted).status()).toBe(200);
    expect((await response).values.value).toBe("fixture-value");
    await page.getByRole("button", { name: "Close Input Center" }).click({ timeout: 5000 });

    // Check Settings Capability Matrix & Theme toggle
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings & Capabilities" })).toBeVisible();
    await page.getByRole("button", { name: "light", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/light/);

    // Responsive check at 1024 and 768
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.setViewportSize({ width: 768, height: 768 });

    // Command palette keyboard shortcut
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByPlaceholder(/Search projects, crawls/)).toBeVisible();
  });
});
