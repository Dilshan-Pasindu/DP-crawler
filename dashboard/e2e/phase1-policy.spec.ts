import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

let url: string;
let close: () => Promise<void>;
test.beforeAll(async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dp-policy-ui-"));
  const { app } = await createDashboardServer({ dataDir, staticDistDir: path.resolve(process.cwd(), "dist") });
  await app.inject({ method: "POST", url: "/api/projects", payload: {
    name: "Policy fixture", platform: "web", adapter: "cdp", entryPoint: "http://127.0.0.1:3000/login", environment: "test",
  } });
  url = await app.listen({ host: "127.0.0.1", port: 0 });
  close = async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); };
});
test.afterAll(async () => { await close?.(); });

for (const theme of ["dark", "light"]) for (const width of [1440, 1280, 1024]) {
  test(`authentication and exact request policy: ${theme} ${width}`, async ({ page }, testInfo) => {
    await page.addInitScript(theme => localStorage.setItem("dp-crawler-theme", theme), theme);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${url}/crawls/new`);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    await page.getByRole("combobox", { name: "Authentication mode" }).click();
    await page.getByRole("option", { name: "Replay saved authentication" }).click();
    await page.getByLabel("Saved authentication state path").fill("auth/test-account.json");
    await expect(page.getByLabel("Session storage path (optional)")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("authentication.png"), fullPage: true });
    expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    await page.getByRole("button", { name: /4\. Safety/ }).click();
    await page.getByRole("combobox", { name: "HTTP mutation policy" }).click();
    await page.getByRole("option", { name: "Permit listed exceptions only" }).click();
    await expect(page.getByText("Mutations remain blocked until the environment is verified.")).toBeVisible();
    await page.getByRole("combobox", { name: "Environment verification" }).click();
    await page.getByRole("option", { name: "Medium — isolated test environment" }).click();
    await page.getByRole("button", { name: "Add endpoint exception" }).click();
    await page.getByLabel("Exception 1 path").fill("/api/auth/login");
    await page.getByLabel("Exception 1 reason").fill("Isolated test account login");
    await page.getByLabel("Test request method").selectOption("POST");
    await page.getByLabel("Test request URL").fill("http://127.0.0.1:3000/api/auth/login");
    await page.getByRole("button", { name: "Evaluate", exact: true }).click();
    await expect(page.getByText(/^ALLOWED:/)).toBeVisible();
    await page.getByLabel("Test request URL").fill("http://127.0.0.1:3000/api/auth/login-extra");
    await page.getByRole("button", { name: "Evaluate", exact: true }).click();
    await expect(page.getByText(/^BLOCKED:/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("request-policy.png"), fullPage: true });
    await page.getByRole("button", { name: /1\. Target/ }).click();
    await page.getByRole("button", { name: /^Electron/ }).click();
    await expect(page.getByLabel("CDP endpoint")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Authentication mode" })).toHaveCount(0);
  });
}
