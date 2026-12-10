import type { Locator, Page } from "./cdp/types.js";

const DEFAULT_SENSITIVE_SELECTORS = [
  'input[type="password"]',
  'input[type="credit-card"]',
  '[data-sensitive="true"]',
  '[autocomplete="cc-number"]',
  '[autocomplete="cc-exp"]',
  '[autocomplete="cc-csc"]',
  '[name*="password" i]',
  '[name*="secret" i]',
  '[name*="token" i]',
  '[name*="api" i]',
] as const;

/** Resolve and validate all DOM masks before capturing any renderer pixels. */
export async function resolveScreenshotMasks(
  page: Page,
  configuredSelectors: readonly string[] = [],
): Promise<{ readonly locators: Locator[]; readonly selectors: string[] }> {
  const locators: Locator[] = [];
  const selectors: string[] = [];
  const candidates = [...DEFAULT_SENSITIVE_SELECTORS, ...configuredSelectors];
  const counts = await page.evaluate<Array<number | null>>(
    "(selectors) => selectors.map((selector) => { try { return CSS.supports(`selector(${selector})`) ? document.querySelectorAll(selector).length : null; } catch { return null; } })",
    candidates,
  );
  if (!Array.isArray(counts) || counts.length !== candidates.length) {
    throw new Error("Screenshot masks could not be validated; capture blocked.");
  }
  for (const [index, selector] of candidates.entries()) {
    try {
      const domCount = counts[index];
      if (typeof domCount !== "number" || !Number.isInteger(domCount) || domCount < 0) {
        throw new Error("Invalid CSS selector");
      }
      if (domCount === 0) continue;
      const locator = page.locator(selector);
      if (domCount !== await locator.count()) throw new Error("Mask selector results disagree");
      locators.push(locator);
      selectors.push(selector);
    } catch {
      throw new Error(`Screenshot mask could not be resolved (${selector}); capture blocked.`);
    }
  }
  return { locators, selectors };
}
