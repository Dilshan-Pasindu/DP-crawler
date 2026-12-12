/**
 * CDP JS Handle Implementation
 */

import type { JSHandle, ElementHandle } from "./types.js";
import { CDPSession } from "./connection.js";
import { CDPElementHandle } from "./element-handle.js";

export class CDPJSHandle implements JSHandle {
  constructor(
    private readonly session: CDPSession,
    private readonly objectId: string,
  ) {}

  async evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T> {
    const result = await this.session.send("Runtime.callFunctionOn", {
      objectId: this.objectId,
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

  async getProperty(name: string): Promise<JSHandle> {
    const result = await this.session.send("Runtime.getProperties", {
      objectId: this.objectId,
      ownProperties: true,
    });

    const props = (result.result?.result as any[]) || [];
    const prop = props.find((p) => p.name === name);
    if (prop && prop.value.objectId) {
      return new CDPJSHandle(this.session, prop.value.objectId);
    }

    return new CDPJSHandle(this.session, "");
  }

  asElement(): ElementHandle | null {
    // Check if this object is an element
    return null;
  }

  async dispose(): Promise<void> {
    if (this.objectId) {
      await this.session.send("Runtime.releaseObject", {
        objectId: this.objectId,
      });
    }
  }

  async jsonValue<T = unknown>(): Promise<T> {
    const result = await this.session.send("Runtime.callFunctionOn", {
      objectId: this.objectId,
      functionDeclaration: "function() { return this; }",
      returnByValue: true,
      awaitPromise: true,
    });

    const value = (result.result as any)?.result?.value;
    return (value as T) ?? (undefined as T);
  }
}