import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDashboardServer } from "../dashboard/server/server.js";

export interface ServeOptions {
  readonly host: string;
  readonly port: number;
  readonly dataDir?: string;
  readonly uiDir?: string;
  /** Open the dashboard in the default browser once the server is listening. */
  readonly open: boolean;
  /** Start the local worker so jobs for this machine's adapters run without a second command. */
  readonly worker: boolean;
  readonly log?: (line: string) => void;
}

export interface ServeHandle {
  readonly url: string;
  readonly uiDir: string | undefined;
  readonly workerStarted: boolean;
  close(): Promise<void>;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function hasIndexHtml(dir: string): boolean {
  return existsSync(path.join(dir, "index.html"));
}

/**
 * Locate the built dashboard. Works from an installed package (`dist/cli.js` next to
 * `dashboard/dist`), from a source checkout, and from the current directory.
 * An explicit path that is invalid is an error rather than a silent fallback.
 */
export function resolveDashboardUiDir(
  explicit?: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const requested = explicit ?? env.DPCRAWL_UI_DIR;
  if (requested !== undefined && requested !== "") {
    const resolved = path.resolve(requested);
    if (!hasIndexHtml(resolved)) {
      throw new Error(`Dashboard UI directory "${resolved}" does not contain index.html.`);
    }
    return resolved;
  }
  const candidates = [
    path.resolve(MODULE_DIR, "../dashboard/dist"),
    path.resolve(MODULE_DIR, "../../dashboard/dist"),
    path.resolve(MODULE_DIR, "../../../dashboard/dist"),
    path.resolve("dashboard/dist"),
  ];
  return candidates.find(hasIndexHtml);
}

function resolveWorkerEntry(): string | undefined {
  const entry = path.join(MODULE_DIR, "local-worker.js");
  return existsSync(entry) ? entry : undefined;
}

function openBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined); // best effort: the URL is also printed
    child.unref();
  } catch {
    // best effort
  }
}

function displayUrl(host: string, port: number): string {
  const shown = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  return `http://${shown.includes(":") ? `[${shown}]` : shown}:${port}`;
}

/** Start the API, serve the built dashboard, and (optionally) the local worker and browser. */
export async function runServeCommand(options: ServeOptions): Promise<ServeHandle> {
  const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const uiDir = resolveDashboardUiDir(options.uiDir);

  const { app } = await createDashboardServer({
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
    ...(uiDir !== undefined ? { staticDistDir: uiDir } : {}),
  });

  try {
    await app.listen({ host: options.host, port: options.port });
  } catch (error) {
    await app.close().catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(`Port ${options.port} is already in use. Choose another with --port.`);
    }
    throw error;
  }

  const address = app.server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port;
  const url = displayUrl(options.host, port);

  log(`DP Crawler running at ${url}`);
  if (uiDir === undefined) {
    log("Dashboard UI not found: serving the API only. Build it with `npm --prefix dashboard run build`.");
  }
  if (!LOOPBACK_HOSTS.has(options.host)) {
    log(`Warning: listening on ${options.host}. The dashboard API has no user authentication; expose it only on trusted networks.`);
  }

  let worker: ChildProcess | undefined;
  if (options.worker) {
    const entry = resolveWorkerEntry();
    if (entry === undefined) {
      log("Local worker not started: build output (dist/local-worker.js) not found.");
    } else {
      worker = spawn(process.execPath, [entry], {
        stdio: ["ignore", "inherit", "inherit"],
        env: { ...process.env, DPCRAWL_SERVER_URL: url },
      });
      worker.on("exit", (code, signal) => {
        if (code !== 0 && signal === null) log(`Local worker exited with code ${code ?? "unknown"}.`);
      });
    }
  }

  if (options.open && uiDir !== undefined && !process.env.CI) openBrowser(url);

  return {
    url,
    uiDir,
    workerStarted: worker !== undefined,
    async close() {
      if (worker !== undefined && worker.exitCode === null) worker.kill();
      await app.close();
    },
  };
}
