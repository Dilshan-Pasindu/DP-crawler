import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitChangedFile,
  GitImpactAnalysisResult,
  GitImpactedArea,
} from "../shared/types.js";

const execFileAsync = promisify(execFile);
const GITHUB_API = "https://api.github.com";
const MAX_GITHUB_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_GITHUB_FILES = 300;

export interface GitImpactOptions {
  readonly repoPath?: string;
  readonly baseRef?: string;
  readonly headRef?: string;
  readonly pullRequestNumber?: number;
  readonly includeUncommitted?: boolean;
}

export class GitImpactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitImpactError";
  }
}

async function runGit(args: readonly string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", [...args], {
      cwd,
      timeout: 10_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new GitImpactError(message);
  }
}

function parseGitHubRepo(value: string): { owner: string; repo: string; url: string } | null {
  if (!/^https?:\/\//i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new GitImpactError("Enter a valid GitHub repository URL or a local repository path on the API machine.");
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.search || url.hash) {
    throw new GitImpactError("Only public https://github.com/OWNER/REPO repository URLs are supported.");
  }
  const segments = url.pathname.replace(/\/$/, "").split("/").filter(Boolean);
  if (segments.length !== 2) {
    throw new GitImpactError("Use the repository URL, for example https://github.com/OWNER/REPO, without a file or branch path.");
  }
  const [owner, rawRepo] = segments;
  const repo = rawRepo!.replace(/\.git$/, "");
  if (!/^[a-zA-Z0-9-]+$/.test(owner!) || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
    throw new GitImpactError("The GitHub repository owner or name is invalid.");
  }
  return { owner: owner!, repo, url: `https://github.com/${owner}/${repo}` };
}

async function githubJson(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "dp-crawler-git-impact" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GitImpactError("Could not reach GitHub from the API machine. Check its network connection and try again.");
  }
  if (!response.ok) {
    if (response.status === 404) throw new GitImpactError("GitHub repository or ref was not found. This feature supports public repositories only.");
    if (response.status === 403 || response.status === 429) throw new GitImpactError("GitHub API rate limit or access restriction reached. Try again later or analyze a local checkout.");
    throw new GitImpactError(`GitHub analysis failed with HTTP ${response.status}.`);
  }
  if (!response.body) throw new GitImpactError("GitHub returned an empty response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_GITHUB_RESPONSE_BYTES) {
        await reader.cancel();
        throw new GitImpactError("GitHub response is too large; choose a narrower commit range.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new GitImpactError("GitHub returned an invalid response.");
  }
}

function githubFiles(value: unknown): GitChangedFile[] {
  if (!Array.isArray(value)) throw new GitImpactError("GitHub did not return a changed-file list.");
  return value.map((file: unknown) => {
    if (typeof file !== "object" || file === null || !("filename" in file) || typeof file.filename !== "string" ||
      !("status" in file) || typeof file.status !== "string") {
      throw new GitImpactError("GitHub returned an invalid changed-file record.");
    }
    const status: GitChangedFile["status"] = file.status === "removed" ? "deleted" :
      file.status === "added" || file.status === "modified" || file.status === "renamed" ? file.status : "other";
    return { path: file.filename, status, source: "commit-range" };
  });
}

function githubRef(ref: string): string {
  if (!/^[a-zA-Z0-9._/-]+$/.test(ref) || ref.startsWith("-") || ref.includes("..") || ref.endsWith("/")) {
    throw new GitImpactError("For GitHub URLs, use a branch, tag, or commit SHA as the base/head ref.");
  }
  return encodeURIComponent(ref);
}

async function analyzeGitHubChanges(
  repo: { owner: string; repo: string; url: string },
  options: GitImpactOptions,
): Promise<{ branch: string; baseRef?: string; headRef: string; pullRequestNumber?: number; changedFiles: GitChangedFile[] }> {
  if (options.includeUncommitted) throw new GitImpactError("Uncommitted changes are available only from a local repository path on the API machine.");
  const apiRoot = `${GITHUB_API}/repos/${repo.owner}/${repo.repo}`;
  const metadata = await githubJson(apiRoot) as { default_branch?: unknown };
  if (typeof metadata.default_branch !== "string") throw new GitImpactError("GitHub did not return a default branch.");
  const branch = metadata.default_branch;
  if (options.pullRequestNumber !== undefined) {
    if (options.baseRef || options.headRef) throw new GitImpactError("Select either a pull request number or base/head refs, not both.");
    const number = options.pullRequestNumber;
    if (!Number.isSafeInteger(number) || number < 1 || number > 1_000_000_000) {
      throw new GitImpactError("Enter a valid positive pull request number.");
    }
    const pull = await githubJson(`${apiRoot}/pulls/${number}`) as {
      base?: { sha?: unknown; ref?: unknown };
      head?: { sha?: unknown };
    };
    if (typeof pull.base?.sha !== "string" || typeof pull.head?.sha !== "string") {
      throw new GitImpactError("GitHub did not return the pull request's base and head commits.");
    }
    const changedFiles: GitChangedFile[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const files = githubFiles(await githubJson(`${apiRoot}/pulls/${number}/files?per_page=100&page=${page}`));
      changedFiles.push(...files);
      if (files.length < 100) break;
      if (page === 3) throw new GitImpactError("The pull request has at least 300 changed files; choose a narrower commit range or a local checkout.");
    }
    return {
      branch: typeof pull.base.ref === "string" ? pull.base.ref : branch,
      baseRef: pull.base.sha,
      headRef: pull.head.sha,
      pullRequestNumber: number,
      changedFiles,
    };
  }
  const headRef = options.headRef ?? branch;
  if (options.baseRef) {
    const comparison = await githubJson(`${apiRoot}/compare/${githubRef(options.baseRef)}...${githubRef(headRef)}`) as { files?: unknown };
    const changedFiles = githubFiles(comparison.files);
    if (changedFiles.length >= MAX_GITHUB_FILES) throw new GitImpactError("GitHub comparisons expose at most 300 files; choose a narrower range to avoid incomplete scope.");
    return { branch, baseRef: options.baseRef, headRef, changedFiles };
  }
  let commitSha = "";
  let parents: unknown[] = [];
  const changedFiles: GitChangedFile[] = [];
  for (let page = 1; page <= 3; page += 1) {
    const commit = await githubJson(`${apiRoot}/commits/${githubRef(headRef)}?per_page=100&page=${page}`) as { sha?: unknown; parents?: unknown; files?: unknown };
    if (typeof commit.sha !== "string" || (commitSha && commit.sha !== commitSha)) {
      throw new GitImpactError("GitHub did not return a consistent commit SHA.");
    }
    commitSha = commit.sha;
    if (page === 1) parents = Array.isArray(commit.parents) ? commit.parents : [];
    const pageFiles = githubFiles(commit.files);
    changedFiles.push(...pageFiles);
    if (pageFiles.length < 100) break;
    if (page === 3) throw new GitImpactError("The commit has at least 300 changed files; use a narrower range or a local checkout.");
  }
  const firstParent = parents[0] as { sha?: unknown } | undefined;
  return {
    branch,
    ...(typeof firstParent?.sha === "string" ? { baseRef: firstParent.sha } : {}),
    headRef: commitSha,
    changedFiles,
  };
}

function mapGitStatusCode(code: string): GitChangedFile["status"] {
  const c = code.trim()[0]?.toUpperCase();
  if (c === "A") return "added";
  if (c === "M") return "modified";
  if (c === "D") return "deleted";
  if (c === "R") return "renamed";
  if (c === "?") return "untracked";
  return "other";
}

function toKebabRoute(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

function normalizeRouteSegment(segment: string): string | null {
  if (!segment) return null;
  // Strip Next.js route groups like (marketing)
  if (/^\(.*\)$/.test(segment)) return null;
  // Strip dynamic route brackets like [id] -> :id or omit suffix
  if (/^\[.*\]$/.test(segment)) return null;
  return toKebabRoute(segment);
}

interface RouteMapping {
  readonly area: string;
  readonly suggestedPaths: readonly string[];
  readonly confidence: "observed" | "inferred";
}

/**
 * Maps a repository-relative file path to an impacted feature area and likely UI route paths.
 */
export function mapFileToImpact(filePath: string): RouteMapping {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");

  // 1. Next.js / App Router conventions: app/**/page.{tsx,ts,jsx,js}
  const appRouterMatch = normalized.match(/(?:^|\/)app\/(.+)\/page\.[tj]sx?$/);
  if (appRouterMatch) {
    const segments = appRouterMatch[1]!
      .split("/")
      .map(normalizeRouteSegment)
      .filter((s): s is string => Boolean(s));
    const route = `/${segments.join("/")}`;
    return {
      area: segments[0] ?? "root",
      suggestedPaths: [route || "/"],
      confidence: "inferred",
    };
  }
  if (/(?:^|\/)app\/page\.[tj]sx?$/.test(normalized)) {
    return { area: "root", suggestedPaths: ["/"], confidence: "inferred" };
  }

  // 2. Pages / Routes conventions: pages/<route>.tsx or routes/<route>.tsx
  const pagesMatch = normalized.match(/(?:^|\/)(?:pages|routes)\/(.+)\.[tj]sx?$/);
  if (pagesMatch) {
    const raw = pagesMatch[1]!.replace(/\/index$/, "");
    if (raw === "index") {
      return { area: "root", suggestedPaths: ["/"], confidence: "inferred" };
    }
    const segments = raw
      .split("/")
      .map(normalizeRouteSegment)
      .filter((s): s is string => Boolean(s));
    if (segments.length > 0) {
      return {
        area: segments[0]!,
        suggestedPaths: [`/${segments.join("/")}`],
        confidence: "inferred",
      };
    }
  }

  // 3. Feature modules: (src|dashboard/src)/features/<feature>/**
  const featureMatch = normalized.match(/(?:^|\/)features\/([^/]+)\//);
  if (featureMatch) {
    const featureName = featureMatch[1]!;
    const route = `/${toKebabRoute(featureName)}`;
    return {
      area: featureName,
      suggestedPaths: [route],
      confidence: "inferred",
    };
  }

  // Monorepo function modules and React Native screen files identify affected
  // areas, but do not establish a browser URL that can be used as includePaths.
  const functionMatch = normalized.match(/(?:^|\/)functions\/(function\d+-[^/]+)\//i);
  if (functionMatch) {
    return { area: functionMatch[1]!, suggestedPaths: [], confidence: "inferred" };
  }
  const screenMatch = normalized.match(/(?:^|\/)screens\/(?:([^/]+)\/)?([^/]+)Screen\.[tj]sx?$/);
  if (screenMatch) {
    return { area: screenMatch[1] ?? toKebabRoute(screenMatch[2]!), suggestedPaths: [], confidence: "inferred" };
  }
  const sharedModuleMatch = normalized.match(/(?:^|\/)(?:context|services)\/([^/]+?)(?:Context|Service)\.[tj]sx?$/);
  if (sharedModuleMatch) {
    return { area: toKebabRoute(sharedModuleMatch[1]!), suggestedPaths: [], confidence: "inferred" };
  }
  const commonModuleMatch = normalized.match(/(?:^|\/)common\/([^/]+)\//);
  if (commonModuleMatch) {
    return { area: commonModuleMatch[1]!, suggestedPaths: [], confidence: "inferred" };
  }

  // 4. Dashboard server / brain / adapters modules
  const srcMatch = normalized.match(/^(?:src|dashboard\/src)\/([^/]+)\//);
  if (srcMatch) {
    return {
      area: srcMatch[1]!,
      suggestedPaths: [],
      confidence: "inferred",
    };
  }

  const monorepoSourceMatch = normalized.match(/^[^/]+\/src\/([^/]+)\//);
  if (monorepoSourceMatch) {
    return { area: monorepoSourceMatch[1]!, suggestedPaths: [], confidence: "inferred" };
  }

  const topDir = normalized.split("/")[0] || "root";
  return {
    area: topDir,
    suggestedPaths: [],
    confidence: "inferred",
  };
}

function summarizeImpact(params: {
  repoRoot: string;
  branch: string;
  baseRef?: string;
  headRef?: string;
  pullRequestNumber?: number;
  changedFiles: GitChangedFile[];
  remote?: boolean;
}): GitImpactAnalysisResult {
  const { repoRoot, branch, baseRef, headRef, pullRequestNumber, changedFiles } = params;
  const notes: string[] = [];
  const areaBuckets = new Map<
    string,
    { files: string[]; suggestedPaths: Set<string>; confidence: "observed" | "inferred" }
  >();

  for (const file of changedFiles) {
    const mapping = mapFileToImpact(file.path);
    const existing = areaBuckets.get(mapping.area) ?? {
      files: [],
      suggestedPaths: new Set<string>(),
      confidence: mapping.confidence,
    };
    existing.files.push(file.path);
    for (const p of mapping.suggestedPaths) existing.suggestedPaths.add(p);
    areaBuckets.set(mapping.area, existing);
  }

  const impactedAreas: GitImpactedArea[] = Array.from(areaBuckets.entries())
    .map(([area, bucket]) => ({
      area,
      files: bucket.files,
      suggestedPaths: Array.from(bucket.suggestedPaths).sort(),
      confidence: bucket.confidence,
    }))
    .sort((a, b) => b.files.length - a.files.length);
  const includePaths = Array.from(new Set(impactedAreas.flatMap((a) => a.suggestedPaths))).sort();
  const featureLabel = changedFiles.length === 0
    ? "No Git Changes Detected"
    : impactedAreas.length === 1
      ? `Feature: ${impactedAreas[0]!.area}`
      : `Git Impact (${impactedAreas.slice(0, 2).map((a) => a.area).join(", ")})`;

  if (changedFiles.length === 0) {
    notes.push("No modified files were found for the selected Git scope.");
  } else if (includePaths.length === 0) {
    const hasScreenFiles = changedFiles.some((file) => /(?:^|\/)screens\/(?:[^/]+\/)*[^/]+Screen\.[tj]sx?$/.test(file.path));
    if (hasScreenFiles) {
      notes.push("Changed screen files were found, but screen names are not browser URL paths. A screen-aware workflow is required to restrict a crawl to these screens.");
    } else {
      notes.push("Changed files were grouped by code area, but none matched supported browser page-route conventions. Matching the repository to the crawl target does not create URL paths; select a UI route change or enter known target paths manually.");
    }
  } else {
    notes.push("Suggested includePaths are inferred from changed file paths and route/feature directory conventions. Verify them against the running application before crawling.");
  }
  if (params.remote) {
    notes.push("GitHub analysis uses committed changes only. This does not clone, run, or inspect the application; set the crawl target separately.");
  }
  if (pullRequestNumber !== undefined) notes.push(`Analyzed GitHub pull request #${pullRequestNumber} at head commit ${headRef}.`);

  return {
    repoRoot,
    branch,
    baseRef,
    headRef,
    pullRequestNumber,
    changedFiles,
    impactedAreas,
    suggestedFeatureScope: { featureLabel, includePaths, excludePaths: [] },
    notes,
  };
}

/**
 * Inspects git commit-range diffs and/or working-tree changes to suggest a feature-scoped crawl.
 */
export async function analyzeGitImpact(options: GitImpactOptions = {}): Promise<GitImpactAnalysisResult> {
  const remoteRepo = options.repoPath ? parseGitHubRepo(options.repoPath.trim()) : null;
  if (remoteRepo) {
    const changes = await analyzeGitHubChanges(remoteRepo, options);
    return summarizeImpact({ repoRoot: remoteRepo.url, ...changes, remote: true });
  }
  if (options.repoPath && (/^[a-z][a-z0-9+.-]*:\/\//i.test(options.repoPath) || options.repoPath.startsWith("git@"))) {
    throw new GitImpactError("Use a public https://github.com/OWNER/REPO URL or a local repository path on the API machine.");
  }
  if (options.pullRequestNumber !== undefined) throw new GitImpactError("Pull request numbers require a public GitHub repository URL.");
  const targetDir = path.resolve(options.repoPath ?? process.cwd());

  let repoRoot: string;
  try {
    repoRoot = (await runGit(["rev-parse", "--show-toplevel"], targetDir)).trim();
  } catch {
    throw new GitImpactError(`"${targetDir}" is not inside a Git repository.`);
  }

  let branch = "HEAD";
  try {
    const branchOut = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot)).trim();
    if (branchOut) branch = branchOut;
  } catch {
    // Detached or empty repo
  }

  const changedMap = new Map<string, GitChangedFile>();

  if (options.baseRef || options.headRef) {
    const diffOut = options.baseRef
      ? await runGit(["diff", "--name-status", `${options.baseRef}..${options.headRef ?? "HEAD"}`], repoRoot)
      : await runGit(["show", "--format=", "--name-status", "--first-parent", options.headRef!], repoRoot);
    for (const line of diffOut.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const statusCode = parts[0] ?? "M";
      const filePath = parts[parts.length - 1]?.trim();
      if (!filePath) continue;
      changedMap.set(filePath, {
        path: filePath,
        status: mapGitStatusCode(statusCode),
        source: "commit-range",
      });
    }
  }

  const includeUncommitted = options.includeUncommitted ?? !(options.baseRef || options.headRef);
  if (includeUncommitted) {
    const statusOut = await runGit(["status", "--porcelain", "-uall"], repoRoot);
    for (const line of statusOut.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const statusCode = line.slice(0, 2);
      const rawPath = line.slice(3).trim();
      const filePath = rawPath.includes(" -> ") ? rawPath.split(" -> ").pop()!.trim() : rawPath;
      if (!filePath) continue;
      if (!changedMap.has(filePath)) {
        changedMap.set(filePath, {
          path: filePath,
          status: mapGitStatusCode(statusCode),
          source: "working-tree",
        });
      }
    }
  }

  const changedFiles = Array.from(changedMap.values()).sort((a, b) => a.path.localeCompare(b.path));
  return summarizeImpact({
    repoRoot,
    branch,
    ...(options.baseRef ? { baseRef: options.baseRef } : {}),
    ...((options.baseRef || options.headRef) ? { headRef: options.headRef ?? "HEAD" } : {}),
    changedFiles,
  });
}
