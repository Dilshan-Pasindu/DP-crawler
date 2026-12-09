/** Chromium trace export. Traces contain redacted structured events, not a Playwright ZIP. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CDPEvent, Tracing, TracingOptions } from "./types.js";
import type { CDPBrowserContext } from "./context.js";
import { redactEvidenceValue } from "../../../brain/redact.js";

export class CDPTracing implements Tracing {
  private recording = false;
  constructor(private readonly context: CDPBrowserContext) {}

  async start(_options?: TracingOptions): Promise<void> {
    if (this.recording) throw new Error("Tracing already started");
    await this.context.getSession().getConnection().send("Tracing.start", {
      categories: "devtools.timeline,blink.user_timing",
      transferMode: "ReturnAsStream",
    });
    this.recording = true;
  }

  async stop(options?: { path?: string }): Promise<void> {
    if (!this.recording) throw new Error("Tracing not started");
    const connection = this.context.getSession().getConnection();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let listener: (event: CDPEvent) => void = () => {};
    const completed = new Promise<string>((resolve, reject) => {
      listener = event => {
        const stream = event.params?.stream;
        if (typeof stream === "string") resolve(stream);
        else reject(new Error("Chromium did not return a trace stream"));
      };
      connection.on("Tracing.tracingComplete", listener);
      timer = setTimeout(() => reject(new Error("Timed out exporting Chromium trace")), 30_000);
    });
    // Attach rejection handling before issuing commands to avoid orphaned rejections.
    void completed.catch(() => {});
    let stream: string | undefined;
    try {
      await connection.send("Tracing.end");
      this.recording = false;
      stream = await completed;
      const chunks: Buffer[] = [];
      let size = 0;
      const deadline = Date.now() + 30_000;
      while (true) {
        if (Date.now() > deadline) throw new Error("Trace export exceeded its time budget");
        const result = (await connection.send("IO.read", { handle: stream, size: 65536 })).result;
        const chunk = Buffer.from(String(result?.data ?? ""), result?.base64Encoded ? "base64" : "utf8");
        size += chunk.length;
        if (size > 100 * 1024 * 1024) throw new Error("Trace export exceeded 100 MiB");
        chunks.push(chunk);
        if (result?.eof) break;
      }
      if (options?.path) {
        const trace = redactEvidenceValue(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        await mkdir(path.dirname(options.path), { recursive: true });
        await writeFile(options.path, JSON.stringify(trace), { mode: 0o600 });
      }
    } finally {
      clearTimeout(timer);
      connection.off("Tracing.tracingComplete", listener);
      if (stream) await connection.send("IO.close", { handle: stream }).catch(() => {});
    }
  }

  async export(options?: { path?: string }): Promise<void> {
    if (this.recording) await this.stop(options);
  }
}
