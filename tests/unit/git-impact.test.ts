import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeGitImpact, GitImpactError, mapFileToImpact } from "../../src/dashboard/server/git-impact.js";
import { createDashboardServer } from "../../src/dashboard/server/server.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "dp-git-test-") {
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

describe("Git Intelligence & Change Impact Analysis", () => {
  it("maps route and feature file conventions accurately", () => {
    expect(mapFileToImpact("app/(shop)/checkout/page.tsx").suggestedPaths).toEqual(["/checkout"]);
    expect(mapFileToImpact("app/orders/[id]/page.tsx").suggestedPaths).toEqual(["/orders"]);
    expect(mapFileToImpact("pages/billing/invoices.tsx").suggestedPaths).toEqual(["/billing/invoices"]);
    expect(mapFileToImpact("dashboard/src/features/crawl-monitor/LiveMonitorPage.tsx").suggestedPaths).toEqual([
      "/crawl-monitor",
    ]);
  });

  it("analyzes commit ranges and uncommitted working-tree changes via API", async () => {
    const repoDir = createTempDir("dp-git-repo-");
    git(repoDir, "init");
    git(repoDir, "config", "user.email", "test@example.com");
    git(repoDir, "config", "user.name", "Test User");

    mkdirSync(path.join(repoDir, "src/features/auth"), { recursive: true });
    writeFileSync(path.join(repoDir, "src/features/auth/LoginPage.tsx"), "export const Login = () => null;\n");
    git(repoDir, "add", ".");
    git(repoDir, "commit", "-m", "initial commit");

    mkdirSync(path.join(repoDir, "app/checkout"), { recursive: true });
    writeFileSync(path.join(repoDir, "app/checkout/page.tsx"), "export default function Checkout() { return null; }\n");
    git(repoDir, "add", ".");
    git(repoDir, "commit", "-m", "add checkout route");

    // Also add an uncommitted feature edit
    mkdirSync(path.join(repoDir, "src/features/cart"), { recursive: true });
    writeFileSync(path.join(repoDir, "src/features/cart/CartDrawer.tsx"), "export const Cart = () => null;\n");

    const rangeOnly = await analyzeGitImpact({
      repoPath: repoDir,
      baseRef: "HEAD~1",
      headRef: "HEAD",
      includeUncommitted: false,
    });
    expect(rangeOnly.changedFiles).toHaveLength(1);
    expect(rangeOnly.changedFiles[0]?.path).toBe("app/checkout/page.tsx");
    expect(rangeOnly.suggestedFeatureScope.includePaths).toEqual(["/checkout"]);

    const { app } = await createDashboardServer({ dataDir: createTempDir("dp-dash-") });
    const res = await app.inject({
      method: "POST",
      url: "/api/git/impact",
      payload: {
        repoPath: repoDir,
        baseRef: "HEAD~1",
        includeUncommitted: true,
      },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.changedFiles.map((f: any) => f.path)).toEqual([
      "app/checkout/page.tsx",
      "src/features/cart/CartDrawer.tsx",
    ]);
    expect(data.suggestedFeatureScope.includePaths).toEqual(["/cart", "/checkout"]);

    // Reject non-git directory
    const nonGitDir = createTempDir("dp-nongit-");
    const badRepoRes = await app.inject({
      method: "POST",
      url: "/api/git/impact",
      payload: { repoPath: nonGitDir },
    });
    expect(badRepoRes.statusCode).toBe(400);
    expect(badRepoRes.json().error.code).toBe("GIT_IMPACT_ERROR");

    // Reject flag-like ref
    const badRefRes = await app.inject({
      method: "POST",
      url: "/api/git/impact",
      payload: { repoPath: repoDir, baseRef: "--exec=evil" },
    });
    expect(badRefRes.statusCode).toBe(400);

    await expect(analyzeGitImpact({ repoPath: nonGitDir })).rejects.toThrow(GitImpactError);
    await app.close();
  });
});
