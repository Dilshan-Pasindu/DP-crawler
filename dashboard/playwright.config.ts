import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";

const reviewPort = process.env.DPCRAWL_E2E_PORT ?? "4173";
const reviewUrl = process.env.DPCRAWL_REVIEW_URL ?? `http://127.0.0.1:${reviewPort}`;
const reviewDataDir = process.env.DPCRAWL_E2E_DATA_DIR ?? path.join(os.tmpdir(), `dp-crawler-e2e-${process.pid}`);

export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  retries: 1,
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
    baseURL: reviewUrl,
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    trace: "retain-on-failure",
  },
  expect: {
    toHaveScreenshot: {
      maxDiffPixels: 100,
      threshold: 0.2,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "Mobile Chrome",
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "Mobile Safari",
      use: { ...devices["iPhone 12"] },
    },
  ],
  webServer: {
    command: "node dist/dashboard-server.js",
    cwd: "..",
    env: { DPCRAWL_API_PORT: reviewPort, DPCRAWL_DASHBOARD_DATA_DIR: reviewDataDir },
    url: reviewUrl,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
