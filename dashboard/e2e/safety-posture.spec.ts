import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

let url: string;
let projectId: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dp-posture-ui-"));
  const { app } = await createDashboardServer({
    dataDir,
    staticDistDir: path.resolve(process.cwd(), "dist"),
  });
  const created = await app.inject({
    method: "POST",
    url: "/api/projects",
    payload: {
      name: "Safety posture fixture",
      platform: "web",
      adapter: "cdp",
      entryPoint: "http://127.0.0.1:3000/",
      environment: "test",
    },
  });
  projectId = created.json().data.id;
  url = await app.listen({ host: "127.0.0.1", port: 0 });
  close = async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  };
});

test.afterAll(async () => { await close?.(); });

test("launch confirmation follows current safety checkbox values", async ({ page }) => {
  await page.goto(`${url}/crawls/new?projectId=${projectId}`);
  await page.getByRole("button", { name: /4\. Safety/ }).click();
  await page.getByRole("checkbox", { name: "Allow form submissions" }).check();
  await page.getByRole("checkbox", { name: /I confirm this target/ }).check();
  await expect(page.getByText("Safety Posture: Elevated (Loosened Restrictions)")).toBeVisible();

  await page.getByRole("button", { name: /5\. Review & Launch/ }).click();
  await page.getByRole("button", { name: "Launch Crawl" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm Crawl Launch" });
  await expect(dialog).toContainText('posture "elevated"');
  await expect(dialog.getByRole("button", { name: "Start Crawl" })).toBeDisabled();
  await expect(dialog.getByPlaceholder("LAUNCH")).toBeVisible();
});

test("review errors clear when the test environment is confirmed", async ({ page }) => {
  await page.goto(`${url}/crawls/new?projectId=${projectId}`);
  await page.getByRole("button", { name: /5\. Review & Launch/ }).click();
  await page.getByRole("button", { name: "Launch Crawl" }).click();
  await expect(page.getByText("Resolve these configuration errors before launch:")).toBeVisible();
  await expect(page.getByText(/safety\.testEnvironmentConfirmed:/)).toBeVisible();

  await page.getByRole("button", { name: /4\. Safety/ }).click();
  await page.getByRole("checkbox", { name: /I confirm this target/ }).check();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /5\. Review & Launch/ }).click();
  await expect(page.getByText("Resolve these configuration errors before launch:")).toHaveCount(0);
  await page.getByRole("button", { name: "Launch Crawl" }).click();
  await expect(page.getByRole("dialog", { name: "Confirm Crawl Launch" })).toBeVisible();
});
