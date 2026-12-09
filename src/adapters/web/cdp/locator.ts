/**
 * CDP Locator Implementation
 */

import type {
  Locator,
  LocatorOptions,
  ClickOptions,
  FillOptions,
  SelectOptionOptions,
  FocusOptions,
  WaitForSelectorOptions,
  ScreenshotOptions,
  AriaRole,
  ElementHandle,
  JSHandle,
  FrameLocator,
  BoxModel,
  ComputedStyleProperty,
} from "./types.js";
import { CDPPage } from "./page.js";
import { CDPFrame } from "./frame.js";
import { CDPSession } from "./connection.js";
import { CDPElementHandle } from "./element-handle.js";
import { CDPFrameLocator } from "./frame-locator.js";

interface LocatorNode {
  objectId: string;
  backendNodeId: number;
  frameId: string;
}

export class CDPLocator implements Locator {
  private nodes: LocatorNode[] = [];
  private selector: string;
  private options: LocatorOptions;
  private strict = false;

  constructor(
    private readonly page: CDPPage,
    private readonly frame: CDPFrame,
    selector: string,
    options?: LocatorOptions,
  ) {
    this.selector = selector;
    this.options = options || {};
    this.strict = false; // strict is not in LocatorOptions
  }

  private async resolve(): Promise<LocatorNode[]> {
    if (this.nodes.length > 0) {
      return this.nodes;
    }

    const frameSession = this.frame.parentFrame()
      ? (this.frame as any).session
      : this.page.getSession();

    try {
      if (this.selector.startsWith("__dp_")) {
        return await this.resolveSemanticSelector(frameSession);
      }

      // Get document root
      const docResult = await frameSession.send("DOM.getDocument", {
        depth: -1,
        pierce: true,
      });

      const rootNodeId = docResult.result?.root?.nodeId;
      if (!rootNodeId) {
        return [];
      }

      // Query selector
      const result = await frameSession.send("DOM.querySelectorAll", {
        nodeId: rootNodeId,
        selector: this.selector,
      });

      const nodeIds = result.result?.nodeIds || [];
      const nodes: LocatorNode[] = [];

      for (const nodeId of nodeIds) {
        const resolveResult = await frameSession.send("DOM.resolveNode", {
          nodeId,
        });
        const objectId = (resolveResult.result?.object as { objectId?: string; backendNodeId?: number } | undefined)?.objectId;
        const backendNodeId =
          (resolveResult.result?.object as { objectId?: string; backendNodeId?: number } | undefined)?.backendNodeId ??
          nodeId;

        if (objectId) {
          nodes.push({
            objectId,
            backendNodeId,
            frameId: this.frame.url(),
          });
        }
      }

      this.nodes = nodes;
      return nodes;
    } catch (err) {
      console.error("[CDP] Locator resolve error:", err);
      return [];
    }
  }

  private async resolveSemanticSelector(frameSession: CDPSession): Promise<LocatorNode[]> {
    const eqIdx = this.selector.indexOf("=");
    const kind = this.selector.slice(0, eqIdx);
    const payload = this.selector.slice(eqIdx + 1);
    const expr = `(() => {
      const kind = ${JSON.stringify(kind)};
      const opts = ${payload};
      const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
      const matches = (candidate, target, exact) => {
        const c = norm(candidate);
        const t = norm(target);
        return exact ? c === t : c.toLowerCase().includes(t.toLowerCase());
      };
      const results = [];
      if (kind === "__dp_text") {
        const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
        let el;
        while ((el = walker.nextNode())) {
          const txt = norm(el.innerText || el.textContent);
          if (!txt) continue;
          const hasChildMatch = Array.from(el.children).some((ch) => matches(ch.innerText || ch.textContent, opts.text, opts.exact));
          if (!hasChildMatch && matches(txt, opts.text, opts.exact)) results.push(el);
        }
      } else if (kind === "__dp_label") {
        for (const label of document.querySelectorAll("label")) {
          if (!matches(label.innerText || label.textContent, opts.text, opts.exact)) continue;
          const forId = label.getAttribute("for");
          const ctrl = forId ? document.getElementById(forId) : label.querySelector("input,textarea,select,button");
          if (ctrl) results.push(ctrl);
        }
        for (const el of document.querySelectorAll("[aria-label]")) {
          if (matches(el.getAttribute("aria-label"), opts.text, opts.exact) && !results.includes(el)) results.push(el);
        }
      } else if (kind === "__dp_role") {
        const roleTagMap = {
          button: "button,input[type=button],input[type=submit],input[type=reset]",
          link: "a[href]",
          textbox: "input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url],input[type=password],textarea",
          checkbox: "input[type=checkbox]",
          combobox: "select",
          menuitem: "[role=menuitem]",
          tab: "[role=tab]",
          switch: "[role=switch]"
        };
        const css = '[role="' + opts.role + '"]' + (roleTagMap[opts.role] ? "," + roleTagMap[opts.role] : "");
        for (const el of document.querySelectorAll(css)) {
          const accName = el.getAttribute("aria-label") || el.innerText || el.textContent || el.getAttribute("value") || el.getAttribute("title") || "";
          if (matches(accName, opts.name, opts.exact)) results.push(el);
        }
      }
      return results;
    })()`;

    const evalRes = await frameSession.send("Runtime.evaluate", {
      expression: expr,
      returnByValue: false,
    });
    const arrayObjectId = (evalRes.result?.result as { objectId?: string } | undefined)?.objectId;
    if (!arrayObjectId) return [];

    const propsRes = await frameSession.send("Runtime.getProperties", {
      objectId: arrayObjectId,
      ownProperties: true,
    });
    const propList = Array.isArray(propsRes.result?.result)
      ? (propsRes.result.result as Array<{ name: string; value?: { objectId?: string } }>)
      : [];
    const nodes: LocatorNode[] = [];
    for (const prop of propList) {
      if (!/^\d+$/.test(prop.name) || !prop.value?.objectId) continue;
      const desc = await frameSession.send("DOM.describeNode", { objectId: prop.value.objectId }).catch(() => null);
      const backendNodeId = (desc?.result?.node as { backendNodeId?: number } | undefined)?.backendNodeId ?? 0;
      nodes.push({
        objectId: prop.value.objectId,
        backendNodeId,
        frameId: this.frame.url(),
      });
    }
    this.nodes = nodes;
    return nodes;
  }

  async count(): Promise<number> {
    const nodes = await this.resolve();
    return nodes.length;
  }

  async click(options?: ClickOptions): Promise<void> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      if (this.strict) {
        throw new Error(`Strict mode: No element found for selector: ${this.selector}`);
      }
      return;
    }

    if (nodes.length > 1 && this.strict) {
      throw new Error(`Strict mode: Multiple elements found for selector: ${this.selector}`);
    }

    const node = nodes[0];
    if (!node) return;
    await this.clickElement(node, options);
  }

  private async clickElement(node: LocatorNode, options?: ClickOptions): Promise<void> {
    const frameSession = this.page.getSession();

    // Scroll into view if needed
    if (!options?.force) {
      await this.scrollIntoViewNode(node);
    }

    // Get bounding box
    const boxModelResult = await frameSession.send("DOM.getBoxModel", {
      objectId: node.objectId,
    });

    const model = boxModelResult.result as unknown as BoxModel;
    if (!model?.model?.content) {
      throw new Error("Could not get box model for element");
    }

    // Calculate center point
    const content = model.model.content;
    const x = (content[0] ?? 0) + ((content[2] ?? 0) - (content[0] ?? 0)) / 2;
    const y = (content[1] ?? 0) + ((content[5] ?? 0) - (content[1] ?? 0)) / 2;

    // Dispatch mouse events
    await frameSession.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: options?.button || "left",
      clickCount: options?.clickCount || 1,
      modifiers: this.getModifiers(options?.modifiers),
    });

    await frameSession.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: options?.button || "left",
      clickCount: options?.clickCount || 1,
      modifiers: this.getModifiers(options?.modifiers),
    });

    if (options?.delay) {
      await new Promise(resolve => setTimeout(resolve, options.delay));
    }
  }

  async fill(value: string, options?: FillOptions): Promise<void> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      if (this.strict) {
        throw new Error(`Strict mode: No element found for selector: ${this.selector}`);
      }
      return;
    }

    if (nodes.length > 1 && this.strict) {
      throw new Error(`Strict mode: Multiple elements found for selector: ${this.selector}`);
    }

    const node = nodes[0];
    if (!node) return;
    await this.fillElement(node, value, options);
  }

  private async fillElement(node: LocatorNode, value: string, options?: FillOptions): Promise<void> {
    const frameSession = this.page.getSession();

    // Try to focus the element first (may fail for readonly/disabled elements)
    try {
      await frameSession.send("DOM.focus", { objectId: node.objectId });
    } catch {
      // Element might not be focusable (readonly, etc.), continue anyway
    }

    // Set value using the native prototype setter so React/Vue controlled inputs update reliably
    const result = await frameSession.send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: `(function(value) {
        if (this.disabled || this.readOnly) {
          return { ok: false, reason: "Element is disabled or readOnly" };
        }
        const proto = this instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
        if (descriptor && typeof descriptor.set === 'function') {
          descriptor.set.call(this, value);
        } else {
          this.value = value;
        }
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      })`,
      arguments: [{ value }],
      returnByValue: true,
      awaitPromise: true,
    });
    const val = (result.result?.result as { value?: { ok?: boolean; reason?: string } } | undefined)?.value;
    if (val && val.ok === false) {
      throw new Error(val.reason ?? "Cannot fill read-only or disabled element");
    }
  }

  async selectOption(values: string | string[], options?: SelectOptionOptions): Promise<void> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      if (this.strict) {
        throw new Error(`Strict mode: No element found for selector: ${this.selector}`);
      }
      return;
    }

    const node = nodes[0];
    if (!node) return;
    const valueArray = Array.isArray(values) ? values : [values];

    await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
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
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      if (this.strict) {
        throw new Error(`Strict mode: No element found for selector: ${this.selector}`);
      }
      return;
    }

    const node = nodes[0];
    if (!node) return;
    await this.page.getSession().send("DOM.focus", { objectId: node.objectId });
  }

  async hover(options?: { force?: boolean; timeout?: number }): Promise<void> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      if (this.strict) {
        throw new Error(`Strict mode: No element found for selector: ${this.selector}`);
      }
      return;
    }

    const node = nodes[0];
    if (!node) return;
    const boxModel = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: node.objectId,
    });

    const model = boxModel.result as unknown as BoxModel;
    if (!model?.model?.content) return;

    const content = model.model.content;
    const x = (content[0] ?? 0) + ((content[2] ?? 0) - (content[0] ?? 0)) / 2;
    const y = (content[1] ?? 0) + ((content[5] ?? 0) - (content[1] ?? 0)) / 2;

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
    });
  }

  async isVisible(): Promise<boolean> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return false;

    const node = nodes[0];
    if (!node) return false;
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: `function() {
        const rect = this.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const style = window.getComputedStyle(this);
        return style.display !== "none" && style.visibility !== "hidden" && parseFloat(style.opacity || "1") > 0;
      }`,
      returnByValue: true,
    });

    return (result.result?.result as { value?: unknown } | undefined)?.value === true;
  }

  async isEnabled(): Promise<boolean> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return false;

    const node = nodes[0];
    if (!node) return false;
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: "function() { return !this.disabled; }",
      returnByValue: true,
    });

    return (result.result?.result as any)?.value === true;
  }

  async isChecked(): Promise<boolean> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return false;

    const node = nodes[0];
    if (!node) return false;
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: "function() { return this.checked; }",
      returnByValue: true,
    });

    return (result.result?.result as any)?.value === true;
  }

  async isDisabled(): Promise<boolean> {
    return !(await this.isEnabled());
  }

  async isEditable(): Promise<boolean> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return false;

    const node = nodes[0];
    if (!node) return false;
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: "function() { return !this.readOnly && !this.disabled && (this.tagName === 'INPUT' || this.tagName === 'TEXTAREA' || this.isContentEditable); }",
      returnByValue: true,
    });

    return (result.result?.result as any)?.value === true;
  }

  async isHidden(): Promise<boolean> {
    return !(await this.isVisible());
  }

  async scrollIntoViewIfNeeded(options?: { timeout?: number }): Promise<void> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return;
    const node = nodes[0];
    if (!node) return;
    await this.scrollIntoViewNode(node);
  }

  private async scrollIntoViewNode(node: LocatorNode): Promise<void> {
    await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: "function() { this.scrollIntoViewIfNeeded({ behavior: 'auto', block: 'center', inline: 'center' }); }",
      returnByValue: true,
      awaitPromise: true,
    });
  }

  async evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      throw new Error("No element found");
    }

    const node = nodes[0];
    if (!node) throw new Error("No element found");
    const result = await this.page.getSession().send("Runtime.callFunctionOn", {
      objectId: node.objectId,
      functionDeclaration: expression,
      arguments: [{ objectId: node.objectId }, ...(arg !== undefined ? [{ value: arg }] : [])],
      returnByValue: true,
      awaitPromise: true,
    });

    if (result.error) {
      throw new Error(`Evaluation failed: ${result.error.message}`);
    }

    return (result.result?.result as any)?.value as T;
  }

  async evaluateAll<T = unknown>(expression: string, arg?: unknown): Promise<T> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      return [] as T;
    }

    const results = await Promise.all(
      nodes.map(node =>
        this.page.getSession().send("Runtime.callFunctionOn", {
          objectId: node.objectId,
          functionDeclaration: expression,
          arguments: arg ? [{ value: arg }] : undefined,
          returnByValue: true,
          awaitPromise: true,
        })
      )
    );

    return results.map(r => (r.result?.result as any)?.value) as T;
  }

  async boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return null;

    const node = nodes[0];
    if (!node) return null;
    const result = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: node.objectId,
    });

    const boxModel = result.result as unknown as BoxModel;
    if (!boxModel?.model?.content) return null;

    const content = boxModel.model.content;
    return {
      x: content[0] ?? 0,
      y: content[1] ?? 0,
      width: (content[2] ?? 0) - (content[0] ?? 0),
      height: (content[5] ?? 0) - (content[1] ?? 0),
    };
  }

  async waitFor(options?: WaitForSelectorOptions): Promise<void> {
    const timeout = options?.timeout || 30000;
    const state = options?.state || "visible";
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const nodes = await this.resolve();
      if (nodes.length === 0) {
        if (state === "attached" || state === "detached") {
          if (state === "detached") return;
        }
      } else {
        if (state === "visible") {
          if (await this.isVisible()) return;
        } else if (state === "hidden") {
          if (!(await this.isVisible())) return;
        } else if (state === "attached") {
          return;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    throw new Error(`Timeout waiting for selector: ${this.selector} (state: ${state})`);
  }

  first(): Locator {
    const newLocator = new CDPLocator(this.page, this.frame, this.selector, this.options);
    newLocator.nodes = this.nodes.slice(0, 1);
    return newLocator;
  }

  last(): Locator {
    const newLocator = new CDPLocator(this.page, this.frame, this.selector, this.options);
    newLocator.nodes = this.nodes.slice(-1);
    return newLocator;
  }

  nth(index: number): Locator {
    const newLocator = new CDPLocator(this.page, this.frame, this.selector, this.options);
    newLocator.nodes = this.nodes.slice(index, index + 1);
    return newLocator;
  }

  filter(options: { hasText?: string; hasNotText?: string; has?: Locator; hasNot?: Locator }): Locator {
    // Create a filtered locator - simplified implementation
    const newSelector = this.selector;
    const newLocator = new CDPLocator(this.page, this.frame, newSelector, this.options);
    return newLocator;
  }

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

  frameLocator(selector: string): FrameLocator {
    return new CDPFrameLocator(this.page, this.frame, selector);
  }

  async elementHandle(): Promise<ElementHandle | null> {
    const nodes = await this.resolve();
    if (nodes.length === 0) return null;
    const node = nodes[0];
    if (!node) return null;
    return new CDPElementHandle(this.page, this.frame, node);
  }

  async elementHandles(): Promise<ElementHandle[]> {
    const nodes = await this.resolve();
    return nodes.map(node => new CDPElementHandle(this.page, this.frame, node));
  }

  async screenshot(options?: ScreenshotOptions): Promise<Buffer> {
    const nodes = await this.resolve();
    if (nodes.length === 0) {
      throw new Error("No element found for screenshot");
    }

    const node = nodes[0];
    if (!node) throw new Error("No element found for screenshot");
    const boxModel = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: node.objectId,
    });

    const model = boxModel.result as unknown as BoxModel;
    if (!model?.model?.content) {
      throw new Error("Could not get box model");
    }

    const content = model.model.content!;
    const clip = {
      x: content[0] ?? 0,
      y: content[1] ?? 0,
      width: (content[2] ?? 0) - (content[0] ?? 0),
      height: (content[5] ?? 0) - (content[1] ?? 0),
    };

    return this.page.screenshot({ ...options, clip });
  }

  async press(key: string, options?: { delay?: number; timeout?: number }): Promise<void> {
    await this.focus();
    await this.page.keyboard.press(key, options);
  }

  async type(text: string, options?: { delay?: number; timeout?: number }): Promise<void> {
    await this.focus();
    await this.page.keyboard.type(text, options);
  }

  async clear(options?: { timeout?: number }): Promise<void> {
    await this.focus();
    await this.page.keyboard.down("Control");
    await this.page.keyboard.press("a");
    await this.page.keyboard.up("Control");
    await this.page.keyboard.press("Delete");
  }

  async check(options?: { force?: boolean; timeout?: number }): Promise<void> {
    const isChecked = await this.isChecked();
    if (!isChecked) {
      await this.click({ force: options?.force ?? false });
    }
  }

  async uncheck(options?: { force?: boolean; timeout?: number }): Promise<void> {
    const isChecked = await this.isChecked();
    if (isChecked) {
      await this.click({ force: options?.force ?? false });
    }
  }

  async dragTo(target: Locator, options?: { force?: boolean; timeout?: number }): Promise<void> {
    const sourceNodes = await this.resolve();
    // Cast target to CDPLocator to access resolve method
    const targetNodes = await (target as any).resolve();

    if (sourceNodes.length === 0 || targetNodes.length === 0) {
      throw new Error("Source or target element not found");
    }

    const sourceNode = sourceNodes[0];
    const targetNode = targetNodes[0];
    if (!sourceNode || !targetNode) {
      throw new Error("Source or target element not found");
    }

    const sourceBox = await this.getBoxModel(sourceNode);
    const targetBox = await this.getBoxModel(targetNode);

    if (!sourceBox || !targetBox) {
      throw new Error("Could not get box models for drag");
    }

    // Simulate drag
    await this.page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
    await this.page.mouse.down();
    await this.page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
    await this.page.mouse.up();
  }

  private getModifiers(modifiers?: ("Alt" | "Control" | "Meta" | "Shift")[]): number {
    let mod = 0;
    if (modifiers?.includes("Alt")) mod |= 1;
    if (modifiers?.includes("Control")) mod |= 2;
    if (modifiers?.includes("Meta")) mod |= 4;
    if (modifiers?.includes("Shift")) mod |= 8;
    return mod;
  }

  private async getBoxModel(node: LocatorNode): Promise<{ x: number; y: number; width: number; height: number } | null> {
    const result = await this.page.getSession().send("DOM.getBoxModel", {
      objectId: node.objectId,
    });

    const boxModel = result.result as unknown as BoxModel;
    if (!boxModel?.model?.content) return null;

    const content = boxModel.model.content!;
    return {
      x: content[0] ?? 0,
      y: content[1] ?? 0,
      width: (content[2] ?? 0) - (content[0] ?? 0),
      height: (content[5] ?? 0) - (content[1] ?? 0),
    };
  }
}