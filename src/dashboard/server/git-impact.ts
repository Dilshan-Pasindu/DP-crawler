import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitChangedFile,
  GitImpactAnalysisResult,
  GitImpactedArea,
} from "../shared/types.js";

const execFileAsync = promisify(execFile);

export interface GitImpactOptions {
  readonly repoPath?: string;
  readonly baseRef?: string;
  readonly headRef?: string;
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

  // 4. Dashboard server / brain / adapters modules
  const srcMatch = normalized.match(/^(?:src|dashboard\/src)\/([^/]+)\//);
  if (srcMatch) {
    return {
      area: srcMatch[1]!,
      suggestedPaths: [],
      confidence: "inferred",
    };
  }

  const topDir = normalized.split("/")[0] || "root";
  return {
    area: topDir,
    suggestedPaths: [],
    confidence: "inferred",
  };
}

/**
 * Inspects git commit-range diffs and/or working-tree changes to suggest a feature-scoped crawl.
 */
export async function analyzeGitImpact(options: GitImpactOptions = {}): Promise<GitImpactAnalysisResult> {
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
  const notes: string[] = [];

  if (options.baseRef) {
    const head = options.headRef ?? "HEAD";
    const diffOut = await runGit(
      ["diff", "--name-status", `${options.baseRef}..${head}`],
      repoRoot
    );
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

  const includeUncommitted = options.includeUncommitted ?? !options.baseRef;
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
    for (const p of mapping.suggestedPaths) {
      existing.suggestedPaths.add(p);
    }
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

  const includePaths = Array.from(
    new Set(impactedAreas.flatMap((a) => a.suggestedPaths))
  ).sort();

  const featureLabel =
    changedFiles.length === 0
      ? "No Git Changes Detected"
      : impactedAreas.length === 1
        ? `Feature: ${impactedAreas[0]!.area}`
        : `Git Impact (${impactedAreas.slice(0, 2).map((a) => a.area).join(", ")})`;

  if (changedFiles.length === 0) {
    notes.push("No modified files were found for the selected Git scope.");
  } else if (includePaths.length === 0) {
    notes.push(
      "Changed files did not match standard UI route/feature conventions; review impacted areas and enter includePaths manually if needed."
    );
  } else {
    notes.push(
      "Suggested includePaths are inferred from changed file paths and route/feature directory conventions."
    );
  }

  return {
    repoRoot,
    branch,
    baseRef: options.baseRef,
    headRef: options.baseRef ? (options.headRef ?? "HEAD") : undefined,
    changedFiles,
    impactedAreas,
    suggestedFeatureScope: {
      featureLabel,
      includePaths,
      excludePaths: [],
    },
    notes,
  };
}
