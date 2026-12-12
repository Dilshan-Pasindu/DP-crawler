import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

for (const theme of ["dark", "light"]) {
  test(`workspace keyboard controls and 200% reflow equivalent: ${theme}`, async ({ page }) => {
    await page.addInitScript(theme => localStorage.setItem("dp-crawler-theme", theme), theme);
    // 720 CSS px is the content viewport of a 1440px browser at 200% zoom.
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.getByRole("button", { name: "Toggle navigation menu" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings & Capabilities" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByPlaceholder(/Search projects, crawls/)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Input Center", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Input Center" })).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze()).violations).toEqual([]);
    await page.getByRole("button", { name: "Close Input Center" }).click();
    await page.goto("/crawls?state=failed");
    await expect(page.getByRole("combobox")).toHaveValue("failed");
  });
}
