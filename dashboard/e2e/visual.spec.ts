import { test, expect } from "@playwright/test";

const VIEWPORTS = [
  { width: 1920, height: 1080, name: "desktop" },
  { width: 1440, height: 900, name: "laptop" },
  { width: 768, height: 1024, name: "tablet" },
  { width: 375, height: 667, name: "mobile" },
];

const PAGES = [
  { path: "/", name: "overview" },
  { path: "/projects", name: "projects" },
  { path: "/crawls/new", name: "new-crawl" },
  { path: "/crawls", name: "crawl-history" },
  { path: "/evidence", name: "evidence" },
  { path: "/findings", name: "findings" },
  { path: "/network", name: "network" },
  { path: "/reports", name: "reports" },
  { path: "/baselines", name: "baselines" },
  { path: "/settings", name: "settings" },
];

test.describe.configure({ retries: 1 });

test.beforeEach(async ({ page }) => {
  // Stabilize relative-date layout without replacing backend records.
  await page.clock.setFixedTime(new Date("2026-12-09T04:30:00Z"));
});

for (const viewport of VIEWPORTS) {
  for (const page of PAGES) {
    test(`Visual: ${page.name} @ ${viewport.name}`, async ({ page: pg }) => {
      await pg.setViewportSize({ width: viewport.width, height: viewport.height });
      await pg.goto(page.path, { waitUntil: "networkidle" });
      await expect(pg.locator("main h1")).toBeVisible();

      // Wait for animations to settle
      await pg.waitForTimeout(500);

      // Hide dynamic content that changes between runs
      await pg.addStyleTag({
        content: `
          .animate-pulse, .animate-spin, .animate-bounce { animation: none !important; }
          [data-testid="timestamp"], .relative-time { visibility: hidden !important; }
          .bg-black\\/90 { background: black !important; }
        `,
      });

      await expect(pg).toHaveScreenshot(`${page.name}-${viewport.name}.png`, {
        fullPage: true,
        mask: [pg.locator("time"), pg.locator("[data-testid=backend-uptime]"),
          ...(page.name === "new-crawl" ? [pg.getByRole("button", { name: /macOS Native/ }).locator("span[title]")] : []),
          ...(page.name === "settings" ? [pg.getByRole("row").filter({ hasText: "macos-ax" }).getByRole("cell").nth(1)] : [])],
        maxDiffPixels: 100,
        threshold: 0.2,
      });
    });
  }
}

test.describe("Theme Variations", () => {
  for (const page of PAGES) {
    for (const theme of ["light", "dark"] as const) {
      test(`Visual: ${page.name} @ ${theme} theme`, async ({ page: pg }) => {
        await pg.setViewportSize({ width: 1440, height: 900 });
        await pg.emulateMedia({ colorScheme: theme });
        await pg.addInitScript(theme => localStorage.setItem("dp-crawler-theme", theme), theme);
        await pg.goto(page.path, { waitUntil: "networkidle" });
        await expect(pg.locator("main h1")).toBeVisible();
        await pg.waitForTimeout(500);

        await pg.addStyleTag({
          content: `
            .animate-pulse, .animate-spin, .animate-bounce { animation: none !important; }
            [data-testid="timestamp"], .relative-time { visibility: hidden !important; }
          `,
        });

        await expect(pg).toHaveScreenshot(`${page.name}-${theme}.png`, {
          fullPage: true,
          mask: [pg.locator("time"), pg.locator("[data-testid=backend-uptime]"),
            ...(page.name === "new-crawl" ? [pg.getByRole("button", { name: /macOS Native/ }).locator("span[title]")] : []),
            ...(page.name === "settings" ? [pg.getByRole("row").filter({ hasText: "macos-ax" }).getByRole("cell").nth(1)] : [])],
          maxDiffPixels: 100,
          threshold: 0.2,
        });
      });
    }
  }
});

test.describe("Component States", () => {
  test("Button variants", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForTimeout(500);

    await expect(page.locator("body")).toHaveScreenshot("buttons-states.png", {
      mask: [page.locator("[data-testid=backend-uptime]"), page.getByRole("row").filter({ hasText: "macos-ax" }).getByRole("cell").nth(1)],
      maxDiffPixels: 50,
      threshold: 0.2,
    });
  });

  test("Form input states", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/crawls/new", { waitUntil: "networkidle" });
    await expect(page.locator("main h1")).toBeVisible();
    await page.waitForTimeout(500);

    // Focus an input to capture focus state
    await page.getByRole("textbox", { name: "Entry point" }).focus();
    await page.waitForTimeout(100);

    await expect(page.locator("body")).toHaveScreenshot("form-inputs-focused.png", {
      mask: [page.getByRole("button", { name: /macOS Native/ }).locator("span[title]")],
      maxDiffPixels: 50,
      threshold: 0.2,
    });
  });
});
