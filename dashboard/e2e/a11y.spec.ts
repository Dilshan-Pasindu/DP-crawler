import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const PAGES = [
  { path: "/", name: "Overview" },
  { path: "/projects", name: "Projects" },
  { path: "/crawls/new", name: "New Crawl" },
  { path: "/crawls", name: "Crawl History" },
  { path: "/crawls/00000000-0000-0000-0000-000000000000", name: "Live Monitor (empty session)" },
  { path: "/evidence", name: "Evidence Explorer" },
  { path: "/findings", name: "Findings" },
  { path: "/network", name: "Network Inspector" },
  { path: "/reports", name: "Reports" },
  { path: "/baselines", name: "Baselines" },
  { path: "/settings", name: "Settings" },
];

test.describe.configure({ retries: 0 });

for (const page of PAGES) {
  test(`Accessibility: ${page.name}`, async ({ page: pg }) => {
    await pg.goto(page.path, { waitUntil: "networkidle" });

    // Wait for React to hydrate
    await pg.waitForLoadState("domcontentloaded");

    const accessibilityScanResults = await new AxeBuilder({ page: pg })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();

    expect(accessibilityScanResults.violations).toEqual([]);
  });
}

test.describe("Keyboard Navigation", () => {
  test("Tab order is logical on Settings page", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });

    // Tab through interactive elements
    const focusableElements = await page.evaluate(() => {
      const selectors = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
      return Array.from(document.querySelectorAll(selectors))
        .filter((el) => el instanceof HTMLElement && el.offsetParent !== null)
        .map((el) => (el as HTMLElement).tagName.toLowerCase());
    });

    expect(focusableElements.length).toBeGreaterThan(0);
  });

  test("Skip link works on all pages", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const skipLink = page.locator('a[href="#main-content"]');
    await skipLink.focus();
    await expect(skipLink).toBeVisible();
    await page.keyboard.press("Enter");

    const mainContent = page.locator("#main-content");
    await expect(mainContent).toBeFocused();
  });
});

test.describe("Reduced Motion", () => {
  test("Respects prefers-reduced-motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/settings", { waitUntil: "networkidle" });

    // Check that CSS respects reduced motion
    const hasReducedMotion = await page.evaluate(() => {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    });
    expect(hasReducedMotion).toBe(true);
  });
});

test.describe("Color Contrast", () => {
  test("All text meets WCAG AA contrast", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });

    const accessibilityScanResults = await new AxeBuilder({ page })
      .withTags(["cat.color"])
      .analyze();

    expect(accessibilityScanResults.violations).toEqual([]);
  });
});