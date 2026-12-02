/**
 * CDP Tracing Implementation
 */

import type { Tracing, TracingOptions } from "./types.js";
import { CDPBrowserContext } from "./context.js";
import { CDPSession } from "./connection.js";

export class CDPTracing implements Tracing {
  private recording = false;
  private tracePath: string | null = null;

  constructor(private readonly context: CDPBrowserContext) {}

  async start(options?: TracingOptions): Promise<void> {
    if (this.recording) {
      throw new Error("Tracing already started");
    }

    const session = this.context.getSession();
    await session.send("Tracing.start", {
      categories: "devtools.timeline,devtools.timeline.frame,blink.user_timing,v8,blink.console,blink.netlog",
      transferMode: "ReturnAsStream",
    });

    this.recording = true;
  }

  async stop(options?: { path?: string }): Promise<void> {
    if (!this.recording) {
      throw new Error("Tracing not started");
    }

    const session = this.context.getSession();
    await session.send("Tracing.end");
    this.recording = false;

    if (options?.path) {
      this.tracePath = options.path;
      // Trace data would be streamed via Tracing.dataCollected events
    }
  }

  async export(options?: { path?: string }): Promise<void> {
    if (this.recording) {
      await this.stop(options);
    }
  }
}