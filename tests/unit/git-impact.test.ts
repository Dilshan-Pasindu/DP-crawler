import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

function githubResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("Git Intelligence & Change Impact Analysis", () => {
  it("analyzes a public GitHub URL using the latest committed change", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "https://api.github.com/repos/acme/shop") return githubResponse({ default_branch: "main" });
      if (url === "https://api.github.com/repos/acme/shop/commits/main?per_page=100&page=1") {
        return githubResponse({
          sha: "head123",
          parents: [{ sha: "base123" }],
          files: [
            { filename: "app/checkout/page.tsx", status: "modified" },
            { filename: "app/cart/page.tsx", status: "added" },
          ],
        });
      }
      throw new Error(`Unexpected GitHub API request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await analyzeGitImpact({ repoPath: "https://github.com/acme/shop.git" });
    expect(result.repoRoot).toBe("https://github.com/acme/shop");
    expect(result.baseRef).toBe("base123");
    expect(result.headRef).toBe("head123");
    expect(result.suggestedFeatureScope.includePaths).toEqual(["/cart", "/checkout"]);
    expect(result.notes).toContain("GitHub analysis uses committed changes only. This does not clone, run, or inspect the application; set the crawl target separately.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("compares GitHub refs through the dashboard API and rejects unsupported remote input", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "https://api.github.com/repos/acme/shop") return githubResponse({ default_branch: "main" });
      if (url === "https://api.github.com/repos/acme/shop/compare/main...feature%2Fcheckout") {
        return githubResponse({ files: [{ filename: "src/features/checkout/CheckoutPage.tsx", status: "modified" }] });
      }
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }));
    const { app } = await createDashboardServer({ dataDir: createTempDir("dp-dash-github-") });
    try {
      const result = await app.inject({
        method: "POST",
        url: "/api/git/impact",
        payload: { repoPath: "https://github.com/acme/shop", baseRef: "main", headRef: "feature/checkout" },
      });
      expect(result.statusCode).toBe(200);
      expect(result.json().data.suggestedFeatureScope.includePaths).toEqual(["/checkout"]);

      const badUrl = await app.inject({ method: "POST", url: "/api/git/impact", payload: { repoPath: "https://example.com/acme/shop" } });
      expect(badUrl.statusCode).toBe(400);
      expect(badUrl.json().error.message).toContain("github.com");
    } finally {
      await app.close();
    }
  });

  it("reports GitHub rate limits and refuses an incomplete route suggestion", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => githubResponse({ message: "API rate limit exceeded" }, 403)));
    await expect(analyzeGitImpact({ repoPath: "https://github.com/acme/shop" })).rejects.toThrow(/rate limit/i);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/shop")
      ? githubResponse({ default_branch: "main" })
      : githubResponse({ sha: "head123", parents: [], files: [{ filename: "README.md", status: "modified" }] })));
    const result = await analyzeGitImpact({ repoPath: "https://github.com/acme/shop" });
    expect(result.changedFiles).toHaveLength(1);
    expect(result.suggestedFeatureScope.includePaths).toEqual([]);
    expect(result.notes.some((note) => note.includes("none matched supported browser page-route conventions"))).toBe(true);
    expect(result.notes.some((note) => note.includes("screen-aware"))).toBe(false);
  });

  it("collects later commit file pages before suggesting a scope", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/shop")) return githubResponse({ default_branch: "main" });
      if (url.endsWith("page=1")) {
        return githubResponse({ sha: "head123", parents: [{ sha: "base123" }], files: Array.from({ length: 100 }, (_, index) => ({ filename: `docs/page-${index}.md`, status: "modified" })) });
      }
      return githubResponse({ sha: "head123", parents: [{ sha: "base123" }], files: [{ filename: "app/checkout/page.tsx", status: "added" }] });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await analyzeGitImpact({ repoPath: "https://github.com/acme/shop" });
    expect(result.changedFiles).toHaveLength(101);
    expect(result.suggestedFeatureScope.includePaths).toContain("/checkout");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("analyzes a selected commit SHA instead of the latest commit", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/shop")) return githubResponse({ default_branch: "main" });
      if (url.includes("/commits/abc123?")) return githubResponse({
        sha: "abc123", parents: [{ sha: "parent123" }],
        files: [{ filename: "app/orders/page.tsx", status: "modified" }],
      });
      throw new Error(`Unexpected GitHub API request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await analyzeGitImpact({ repoPath: "https://github.com/acme/shop", headRef: "abc123" });
    expect(result.headRef).toBe("abc123");
    expect(result.baseRef).toBe("parent123");
    expect(result.suggestedFeatureScope.includePaths).toEqual(["/orders"]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/commits/main?"))).toBe(false);
  });

  it("analyzes all files in a selected pull request, including later pages", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/shop")) return githubResponse({ default_branch: "main" });
      if (url.endsWith("/pulls/42")) return githubResponse({
        base: { sha: "base42", ref: "develop" }, head: { sha: "head42" },
      });
      if (url.endsWith("/pulls/42/files?per_page=100&page=1")) return githubResponse(
        Array.from({ length: 100 }, (_, index) => ({ filename: `docs/page-${index}.md`, status: "modified" })),
      );
      if (url.endsWith("/pulls/42/files?per_page=100&page=2")) return githubResponse([
        { filename: "app/checkout/page.tsx", status: "added" },
      ]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await analyzeGitImpact({ repoPath: "https://github.com/acme/shop", pullRequestNumber: 42 });
    expect(result.pullRequestNumber).toBe(42);
    expect(result.branch).toBe("develop");
    expect(result.baseRef).toBe("base42");
    expect(result.headRef).toBe("head42");
    expect(result.changedFiles).toHaveLength(101);
    expect(result.suggestedFeatureScope.includePaths).toEqual(["/checkout"]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const { app } = await createDashboardServer({ dataDir: createTempDir("dp-dash-pr-") });
    try {
      const response = await app.inject({
        method: "POST", url: "/api/git/impact",
        payload: { repoPath: "https://github.com/acme/shop", pullRequestNumber: 42 },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.pullRequestNumber).toBe(42);
      expect(response.json().data.suggestedFeatureScope.includePaths).toEqual(["/checkout"]);
    } finally {
      await app.close();
    }
  });

  it("rejects PR selection with refs or a local path", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/shop")
      ? githubResponse({ default_branch: "main" })
      : githubResponse({ base: { sha: "base" }, head: { sha: "head" } })));
    await expect(analyzeGitImpact({ repoPath: "https://github.com/acme/shop", pullRequestNumber: 42, headRef: "main" }))
      .rejects.toThrow(/either a pull request number or base\/head refs/i);
    await expect(analyzeGitImpact({ repoPath: "/tmp", pullRequestNumber: 42 }))
      .rejects.toThrow(/public GitHub repository URL/i);
  });

  it("maps route and feature file conventions accurately", () => {
    expect(mapFileToImpact("app/(shop)/checkout/page.tsx").suggestedPaths).toEqual(["/checkout"]);
    expect(mapFileToImpact("app/orders/[id]/page.tsx").suggestedPaths).toEqual(["/orders"]);
    expect(mapFileToImpact("pages/billing/invoices.tsx").suggestedPaths).toEqual(["/billing/invoices"]);
    expect(mapFileToImpact("dashboard/src/features/crawl-monitor/LiveMonitorPage.tsx").suggestedPaths).toEqual([
      "/crawl-monitor",
    ]);
    expect(mapFileToImpact("frontend/src/functions/function1-pets/screens/AddPetScreen.tsx"))
      .toEqual({ area: "function1-pets", suggestedPaths: [], confidence: "inferred" });
    expect(mapFileToImpact("backend/src/functions/function3-appointments/appointment.validation.ts").area)
      .toBe("function3-appointments");
    expect(mapFileToImpact("frontend/src/screens/auth/RegisterScreen.tsx"))
      .toEqual({ area: "auth", suggestedPaths: [], confidence: "inferred" });
    expect(mapFileToImpact("frontend/src/screens/admin/AdminManagementScreen.tsx").area).toBe("admin");
    expect(mapFileToImpact("backend/src/common/authentication/auth.service.ts").area).toBe("authentication");
  });

  it("groups a React Native PR by function and screen without inventing URL paths", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/Pet-Care")) return githubResponse({ default_branch: "main" });
      if (url.endsWith("/pulls/8")) return githubResponse({ base: { sha: "base8", ref: "main" }, head: { sha: "head8" } });
      if (url.includes("/pulls/8/files?")) return githubResponse([
        { filename: "frontend/src/functions/function1-pets/screens/AddPetScreen.tsx", status: "modified" },
        { filename: "backend/src/functions/function1-pets/pet.validation.ts", status: "modified" },
        { filename: "frontend/src/functions/function3-appointments/screens/BookAppointmentScreen.tsx", status: "modified" },
        { filename: "frontend/src/screens/auth/RegisterScreen.tsx", status: "modified" },
        { filename: "frontend/src/screens/admin/AdminManagementScreen.tsx", status: "modified" },
      ]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }));
    const result = await analyzeGitImpact({ repoPath: "https://github.com/Dilshan-Pasindu/Pet-Care", pullRequestNumber: 8 });
    expect(result.impactedAreas.map((area) => area.area)).toEqual(expect.arrayContaining([
      "function1-pets", "function3-appointments", "auth", "admin",
    ]));
    expect(result.suggestedFeatureScope.includePaths).toEqual([]);
    expect(result.notes.some((note) => note.includes("screen-aware workflow"))).toBe(true);
  });

  it("explains a crawler-engine PR without giving native-screen advice", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/DP-crawler")) return githubResponse({ default_branch: "main" });
      if (url.endsWith("/pulls/2")) return githubResponse({ base: { sha: "base2", ref: "main" }, head: { sha: "head2" } });
      if (url.includes("/pulls/2/files?")) return githubResponse([
        { filename: "src/adapters/web/cdp-adapter.ts", status: "added" },
        { filename: "src/brain/crawler.ts", status: "modified" },
        { filename: "fixtures/web/server.ts", status: "modified" },
      ]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }));
    const result = await analyzeGitImpact({ repoPath: "https://github.com/Dilshan-Pasindu/DP-crawler", pullRequestNumber: 2 });
    expect(result.suggestedFeatureScope.includePaths).toEqual([]);
    expect(result.notes.some((note) => note.includes("Matching the repository to the crawl target does not create URL paths"))).toBe(true);
    expect(result.notes.some((note) => /Expo|screen-aware/.test(note))).toBe(false);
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

    const selectedCommit = await analyzeGitImpact({ repoPath: repoDir, headRef: "HEAD~1" });
    expect(selectedCommit.headRef).toBe("HEAD~1");
    expect(selectedCommit.changedFiles.map((file) => file.path)).toEqual(["src/features/auth/LoginPage.tsx"]);
    expect(selectedCommit.suggestedFeatureScope.includePaths).toEqual(["/auth"]);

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
