/**
 * CDP Frame Locator Implementation
 */

import type { FrameLocator, Locator, LocatorOptions, AriaRole } from "./types.js";
import { CDPPage } from "./page.js";
import { CDPFrame } from "./frame.js";
import { CDPLocator } from "./locator.js";

export class CDPFrameLocator implements FrameLocator {
  constructor(
    private readonly page: CDPPage,
    private readonly frame: CDPFrame,
    private readonly selector: string,
  ) {}

  locator(selector: string, options?: LocatorOptions): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} ${selector}`, options);
  }

  getByTestId(testId: string): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} [data-testid="${testId}"]`);
  }

  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean }): Locator {
    let selector = `[role="${role}"]`;
    if (options?.name) {
      if (options.exact) {
        selector += `[aria-label="${options.name}"]`;
      } else {
        selector += `[aria-label*="${options.name}"]`;
      }
    }
    return new CDPLocator(this.page, this.frame, `${this.selector} ${selector}`);
  }

  getByLabel(text: string, options?: { exact?: boolean }): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} label:has-text("${text}")`);
  }

  getByText(text: string, options?: { exact?: boolean }): Locator {
    const selector = options?.exact
      ? `:text-is("${text}")`
      : `:text("${text}")`;
    return new CDPLocator(this.page, this.frame, `${this.selector} ${selector}`);
  }

  getByPlaceholder(text: string, options?: { exact?: boolean }): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} [placeholder="${text}"]`);
  }

  getByAltText(text: string, options?: { exact?: boolean }): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} [alt="${text}"]`);
  }

  getByTitle(text: string, options?: { exact?: boolean }): Locator {
    return new CDPLocator(this.page, this.frame, `${this.selector} [title="${text}"]`);
  }
}