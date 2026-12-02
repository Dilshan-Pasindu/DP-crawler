/**
 * CDP Frame Implementation
 */

import type {
  Frame,
  LocatorOptions,
  AriaRole,
  EvaluateOptions,
} from "./types.js";
import { CDPPage } from "./page.js";
import { CDPSession } from "./connection.js";
import { CDPLocator } from "./locator.js";

export class CDPFrame implements Frame {
  private _childFrames: CDPFrame[] = [];
  private _parentFrame: CDPFrame | null = null;
  private _url = "about:blank";
  private _name = "";
  private detached = false;

  constructor(
    private readonly page: CDPPage,
    private readonly session: CDPSession,
    private readonly frameId: string,
  ) {}

  updateFromCDP(frame: any): void {
    this._url = frame.url || "about:blank";
    this._name = frame.name || "";
  }

  addChildFrame(frame: CDPFrame): void {
    frame._parentFrame = this;
    this._childFrames.push(frame);
  }

  detach(): void {
    this.detached = true;
    this._parentFrame = null;
  }

  url(): string {
    return this._url;
  }

  name(): string {
    return this._name;
  }

  parentFrame(): Frame | null {
    return this._parentFrame;
  }

  childFrames(): Frame[] {
    return this._childFrames;
  }

  async evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T> {
    const result = await this.session.send("Runtime.evaluate", {
      expression,
      arguments: arg ? [{ value: arg }] : undefined,
      returnByValue: true,
      awaitPromise: true,
    });

    if (result.error) {
      throw new Error(`Evaluation failed: ${result.error.message}`);
    }

    const value = (result.result as any)?.result?.value;
    return (value as T) ?? (undefined as T);
  }

  async waitForLoadState(state: "load" | "domcontentloaded" | "networkidle", options?: { timeout?: number }): Promise<void> {
    return this.page.waitForLoadState(state, options);
  }

  locator(selector: string, options?: LocatorOptions): CDPLocator {
    return new CDPLocator(this.page, this, selector, options);
  }

  getByTestId(testId: string): CDPLocator {
    return new CDPLocator(this.page, this, `[data-testid="${testId}"]`);
  }

  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean }): CDPLocator {
    let selector = `[role="${role}"]`;
    if (options?.name) {
      if (options.exact) {
        selector += `[aria-label="${options.name}"]`;
      } else {
        selector += `[aria-label*="${options.name}"]`;
      }
    }
    return new CDPLocator(this.page, this, selector);
  }
}