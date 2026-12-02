/**
 * CDP Dialog Implementation
 */

import type { Dialog } from "./types.js";
import { CDPSession } from "./connection.js";

export class CDPDialog implements Dialog {
  private handled = false;

  constructor(
    private readonly session: CDPSession,
    private readonly dialogType: string,
    private readonly _message: string,
    private readonly _defaultValue: string = "",
  ) {}

  type(): "alert" | "beforeunload" | "confirm" | "prompt" {
    const t = this.dialogType;
    if (t === "alert" || t === "beforeunload" || t === "confirm" || t === "prompt") {
      return t;
    }
    return "alert";
  }

  message(): string {
    return this._message;
  }

  defaultValue(): string {
    return this._defaultValue;
  }

  async accept(promptText?: string): Promise<void> {
    if (this.handled) {
      throw new Error("Dialog already handled");
    }
    this.handled = true;

    await this.session.send("Page.handleJavaScriptDialog", {
      accept: true,
      promptText,
    });
  }

  async dismiss(): Promise<void> {
    if (this.handled) {
      throw new Error("Dialog already handled");
    }
    this.handled = true;

    await this.session.send("Page.handleJavaScriptDialog", {
      accept: false,
    });
  }
}