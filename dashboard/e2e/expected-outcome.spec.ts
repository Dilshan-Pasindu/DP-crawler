import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

let url: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dp-expected-ui-"));
  const { app } = await createDashboardServer({
    dataDir,
    staticDistDir: path.resolve(process.cwd(), "dist"),
  });
  await app.inject({
    method: "POST",
    url: "/api/projects",
    payload: {
      name: "Expected result fixture",
      platform: "web",
      adapter: "cdp",
      entryPoint: "http://127.0.0.1:3000/login",
      environment: "test",
    },
  });
  url = await app.listen({ host: "127.0.0.1", port: 0 });
  close = async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  };
});

test.afterAll(async () => { await close?.(); });

for (const theme of ["dark", "light"]) for (const width of [1440, 1280, 1024]) {
  test(`expected result editor: ${theme} ${width}`, async ({ page }, testInfo) => {
    await page.addInitScript((selected) => localStorage.setItem("dp-crawler-theme", selected), theme);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${url}/crawls/new`);
    await page.getByRole("button", { name: /5\. Review & Launch/ }).click();
    await page.getByRole("button", { name: "Add expected result" }).click();
    await page.getByLabel("Action key").fill("el_0123456789abcdef");
    await page.getByLabel("Expected URL path").fill("/dashboard");
    await page.getByLabel("Visible data-testid").fill("dashboard-home");
    await expect(page.getByLabel("Expected URL path")).toHaveValue("/dashboard");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const violations = (await new AxeBuilder({ page }).analyze()).violations
      .filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    expect(violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("expected-result.png"), fullPage: true });
  });
}
