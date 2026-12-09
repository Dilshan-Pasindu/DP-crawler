import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const url = process.env.DPCRAWL_REVIEW_URL ?? "http://127.0.0.1:4173";
const routes = [["overview", "/"], ["projects", "/projects"], ["new-crawl", "/crawls/new"], ["crawl-history", "/crawls"], ["live-monitor", "live"], ["evidence", "/evidence"], ["findings", "/findings"], ["network", "/network"], ["reports", "/reports"], ["baselines", "/baselines"], ["settings", "/settings"], ["input-center", "/"]];
for (const theme of ["dark", "light"]) for (const width of [1440, 1280, 1024]) {
  for (const [name, route] of routes) test(`${name} ${theme} ${width}`, async ({ page, request }, testInfo) => {
    // Keep relative-date layout stable; records still come from the real backend.
    await page.clock.setFixedTime(new Date("2026-12-09T04:30:00Z"));
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(theme => localStorage.setItem("dp-crawler-theme", theme), theme);
    let destination = route;
    if (route === "live") {
      const response = await request.get(`${url}/api/crawls`);
      expect(response.ok()).toBeTruthy();
      const sessions = (await response.json()).data.items;
      expect(sessions.length, "Run a real crawl before the populated dashboard review").toBeGreaterThan(0);
      destination = `/crawls/${sessions[0].id}`;
    }
    await page.goto(url + destination);
    await expect(page.locator("main h1")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    if (name === "input-center") await page.getByRole("button", { name: /Input Center/ }).first().click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(scan.violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`${name}-${theme}-${width}.png`), fullPage: true });
    await expect(page).toHaveScreenshot(`${name}-${theme}-${width}.png`, { animations: "disabled", mask: [page.locator("time"), page.locator("[role=timer]"), page.locator("[data-testid=backend-uptime]")] });
  });
}
