import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "../../src/adapters/registry.js";
import { createCli } from "../../src/cli.js";
import { runCrawlCommand } from "../../src/commands/run.js";
import { makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "dp-cli-git-") {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("CLI Git-Scoped Crawls", () => {
  it("registers git-impact command and git-scope flags on run", () => {
    const cli = createCli(new AdapterRegistry());
    const runCmd = cli.commands.find((c) => c.name() === "run");
    expect(runCmd).toBeDefined();
    const optionFlags = runCmd!.options.map((o) => o.long);
    expect(optionFlags).toContain("--git-diff");
    expect(optionFlags).toContain("--git-repo");
    expect(optionFlags).toContain("--base-ref");
    expect(optionFlags).toContain("--feature-label");
    expect(optionFlags).toContain("--include-path");
    expect(optionFlags).toContain("--exclude-path");

    const gitImpactCmd = cli.commands.find((c) => c.name() === "git-impact");
    expect(gitImpactCmd).toBeDefined();
  });

  it("resolves featureScope from gitDiff in runCrawlCommand and scopes the crawl", async () => {
    const repoDir = createTempDir("dp-cli-repo-");
    git(repoDir, "init");
    git(repoDir, "config", "user.email", "test@example.com");
    git(repoDir, "config", "user.name", "Test User");

    mkdirSync(path.join(repoDir, "src/features/home"), { recursive: true });
    writeFileSync(path.join(repoDir, "src/features/home/HomePage.tsx"), "export const Home = () => null;\n");
    git(repoDir, "add", ".");
    git(repoDir, "commit", "-m", "init");

    mkdirSync(path.join(repoDir, "app/checkout"), { recursive: true });
    writeFileSync(path.join(repoDir, "app/checkout/page.tsx"), "export default function Checkout() { return null; }\n");

    const workDir = createTempDir("dp-cli-run-");
    const outDir = path.join(workDir, "out");
    const configPath = path.join(workDir, "dpcrawl.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        profiles: {
          local: {
            target: {
              platform: "web",
              adapter: "cdp",
              startUrl: "http://localhost:5173/",
            },
            safety: {
              allowedOrigins: ["http://localhost:5173"],
            },
            confirmation: "off",
            evidence: {
              outputDir: outDir,
            },
            limits: {
              maxDepth: 2,
              maxStates: 10,
              maxActions: 10,
              maxRunMs: 10000,
              actionTimeoutMs: 2000,
            },
          },
        },
      }),
      "utf8",
    );

    const checkoutPay = makeMockNode({
      role: "button",
      name: "Pay",
      context: "http://localhost:5173/checkout",
      elementId: "pay-btn",
      supportedActions: ["invoke"],
    });
    const adminBtn = makeMockNode({
      role: "button",
      name: "Delete All",
      context: "http://localhost:5173/admin",
      elementId: "admin-btn",
      supportedActions: ["invoke"],
    });

    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "http://localhost:5173/",
        nodesByLocation: {
          "http://localhost:5173/": [checkoutPay, adminBtn],
        },
      },
    });

    (adapter as { info: unknown }).info = { ...adapter.info, kind: "cdp" };
    const registry = new AdapterRegistry();
    registry.register(adapter);

    const res = await runCrawlCommand({
      configPath,
      profileName: "local",
      registry,
      gitDiff: { repoPath: repoDir },
    });

    expect(res.resolvedFeatureScope?.includePaths).toEqual(["/checkout"]);
    expect(res.report.elementOutcomes.some((o) => o.elementKey === checkoutPay.key)).toBe(true);
    expect(res.report.elementOutcomes.some((o) => o.elementKey === adminBtn.key)).toBe(false);
  });
});
