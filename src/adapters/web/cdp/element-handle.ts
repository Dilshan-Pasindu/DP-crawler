/**
 * CDP Element Handle Implementation
 */

import type { ElementHandle, ClickOptions, FillOptions, SelectOptionOptions, FocusOptions, ScreenshotOptions, JSHandle } from "./types.js";
import { CDPPage } from "./page.js";
import { CDPSession } from "./connection.js";
import { CDPJSHandle } from "./js-handle.js";

interface ElementHandleNode {
  objectId: string;
  backendNodeId: number;
}

interface BoxModel {
  content: number[];
}

interface ComputedStyle {
  name: string;
  value: string;
}

export class CDPElementHandle implements ElementHandle {
  constructor(
    private readonly page: CDPPage,
    private readonly frame: any,
    private readonly node: ElementHandleNode,
  ) {}

  async evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T> {
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: this.node.objectId,
      functionDeclaration: expression,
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

  async click(options?: ClickOptions): Promise<void> {
    const boxModel = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: this.node.objectId,
    });

    const model = boxModel.result?.model as BoxModel | undefined;
    if (!model) {
      throw new Error("Could not get box model for element");
    }

    const content = model.content;
    const x = (content[0] ?? 0) + ((content[2] ?? 0) - (content[0] ?? 0)) / 2;
    const y = (content[1] ?? 0) + ((content[5] ?? 0) - (content[1] ?? 0)) / 2;

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: options?.button || "left",
      clickCount: options?.clickCount || 1,
    });

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: options?.button || "left",
      clickCount: options?.clickCount || 1,
    });
  }

  async fill(value: string, options?: FillOptions): Promise<void> {
    await this.page.getSession().send("DOM.focus", { objectId: this.node.objectId });

    await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: this.node.objectId,
      functionDeclaration: `(function(value) { this.value = value; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); })`,
      arguments: [{ value }],
      returnByValue: true,
      awaitPromise: true,
    });
  }

  async selectOption(values: string | string[], options?: SelectOptionOptions): Promise<void> {
    const valueArray = Array.isArray(values) ? values : [values];

    await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: this.node.objectId,
      functionDeclaration: `(function(values) {
        for (const option of this.options) {
          option.selected = values.includes(option.value);
        }
        this.dispatchEvent(new Event('change', { bubbles: true }));
      })`,
      arguments: [{ value: valueArray }],
      returnByValue: true,
      awaitPromise: true,
    });
  }

  async focus(options?: FocusOptions): Promise<void> {
    await this.page.getSession().send("DOM.focus", { objectId: this.node.objectId });
  }

  async hover(options?: { force?: boolean; timeout?: number }): Promise<void> {
    const boxModel = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: this.node.objectId,
    });

    const model = boxModel.result?.model as BoxModel | undefined;
    if (!model) return;

    const content = model.content;
    const x = (content[0] ?? 0) + ((content[2] ?? 0) - (content[0] ?? 0)) / 2;
    const y = (content[1] ?? 0) + ((content[5] ?? 0) - (content[1] ?? 0)) / 2;

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
    });
  }

  async isVisible(): Promise<boolean> {
    const result = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: this.node.objectId,
    });

    if (!result.result?.model) return false;

    const model = result.result.model as BoxModel;
    const content = model.content;
    const width = (content[2] ?? 0) - (content[0] ?? 0);
    const height = (content[5] ?? 0) - (content[1] ?? 0);

    if (width === 0 || height === 0) return false;

    const styleResult = await this.page.getSession().send("CSS.getComputedStyleForNode", {
      objectId: this.node.objectId,
    });

    const style = (styleResult.result?.computedStyle as ComputedStyle[]) || [];
    const display = style.find((s) => s.name === "display")?.value;
    const visibility = style.find((s) => s.name === "visibility")?.value;
    const opacity = style.find((s) => s.name === "opacity")?.value;

    return display !== "none" && visibility !== "hidden" && parseFloat(opacity || "1") > 0;
  }

  async isEnabled(): Promise<boolean> {
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: this.node.objectId,
      functionDeclaration: "function() { return !this.disabled; }",
      returnByValue: true,
    });

    const value = (result.result as any)?.result?.value;
    return value === true;
  }

  async boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const result = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: this.node.objectId,
    });

    const model = result.result?.model as BoxModel | undefined;
    if (!model) return null;

    const content = model.content;
    return {
      x: content[0] ?? 0,
      y: content[1] ?? 0,
      width: (content[2] ?? 0) - (content[0] ?? 0),
      height: (content[5] ?? 0) - (content[1] ?? 0),
    };
  }

  async screenshot(options?: ScreenshotOptions): Promise<Buffer> {
    const box = await this.boundingBox();
    if (!box) {
      throw new Error("Could not get bounding box");
    }

    return this.page.screenshot({ ...options, clip: box });
  }

  async getAttribute(name: string): Promise<string | null> {
    const result = await this.page.getSession().send("DOM.getAttribute", {
      nodeId: this.node.backendNodeId,
      name,
    });

    const value = result.result?.value;
    return typeof value === "string" ? value : null;
  }

  async getProperty(name: string): Promise<JSHandle> {
    const result = await this.page.getSession().send("Runtime.getProperties", {
      objectId: this.node.objectId,
      ownProperties: true,
    });

    const props = (result.result?.result as any[]) || [];
    const prop = props.find((p) => p.name === name);
    if (prop && prop.value.objectId) {
      return new CDPJSHandle(this.page.getSession(), prop.value.objectId);
    }

    return new CDPJSHandle(this.page.getSession(), "");
  }

  asElement(): ElementHandle | null {
    return this;
  }

  async dispose(): Promise<void> {
    await this.page.getSession().send("Runtime.releaseObject", {
      objectId: this.node.objectId,
    });
  }
}