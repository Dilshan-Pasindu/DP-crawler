#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { Option, Command } from "commander";
import { pino } from "pino";
import { createDefaultRegistry, type AdapterRegistry } from "./adapters/registry.js";
import { TOOL_VERSION } from "./brain/crawler.js";
import { runAcceptCommand } from "./commands/accept.js";
import { runAnalyzeCommand } from "./commands/analyze.js";
import { runAuthCommand } from "./commands/auth.js";
import { runCapabilitiesCommand } from "./commands/capabilities.js";
import { runCompareCommand } from "./commands/compare.js";
import { runDoctorCommand } from "./commands/doctor.js";
import { runEnrichCommand } from "./commands/enrich.js";
import { runInspectCommand } from "./commands/inspect.js";
import { evaluateFailOnPolicy, runCrawlCommand, type FailOnPolicy } from "./commands/run.js";
import { runReportCommand } from "./commands/report.js";
import { runScenarioCommand } from "./commands/scenario.js";
import { runValidateCommand } from "./commands/validate.js";
import { analyzeGitImpact } from "./dashboard/server/git-impact.js";
import type { EnrichmentProviderKind } from "./enrichment/types.js";
import type { FeatureScopeConfig } from "./model/index.js";

const logger = pino({
  name: "dpcrawl",
  redact: {
    paths: ["*.password", "*.token", "*.authorization", "*.cookie", "*.cookies"],
    censor: "[REDACTED]",
  },
});

/**
 * Builds the `dpcrawl` CLI program with an injectable AdapterRegistry for testability.
 */
export function createCli(registry: AdapterRegistry = createDefaultRegistry()): Command {
  const program = new Command();

  program
    .name("dpcrawl")
    .description(
      "A safety-first, cross-platform UI crawler that discovers interactive elements, explores application behaviour, and produces evidence-backed diagnostic reports.",
    )
    .version(TOOL_VERSION);

  program
    .command("doctor")
    .description("Validate configuration, runtime dependencies, permissions, and safety capabilities")
    .requiredOption("--config <file>", "Path to configuration file")
    .requiredOption("--profile <name>", "Profile name")
    .action(async (opts: { config: string; profile: string }) => {
      const res = await runDoctorCommand({
        configPath: opts.config,
        profileName: opts.profile,
        registry,
      });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!res.ok) process.exitCode = 1;
    });

  program
    .command("inspect")
    .description("Perform discovery-only inspection without clicking elements")
    .requiredOption("--config <file>", "Path to configuration file")
    .requiredOption("--profile <name>", "Profile name")
    .option("--out <file>", "Output discovery.json path")
    .action(async (opts: { config: string; profile: string; out?: string }) => {
      const res = await runInspectCommand({
        configPath: opts.config,
        profileName: opts.profile,
        registry,
        ...(opts.out !== undefined ? { outputFile: opts.out } : {}),
      });
      process.stdout.write(`${JSON.stringify({ targetId: res.targetId, nodes: res.snapshot.nodes.length }, null, 2)}\n`);
    });

  program
    .command("run")
    .description("Execute a controlled, safety-gated UI crawl")
    .requiredOption("--config <file>", "Path to configuration file")
    .requiredOption("--profile <name>", "Profile name")
    .option("--out <dir>", "Override output directory for reports and evidence")
    .option("--feature-label <label>", "Label for a functionwise / feature-scoped crawl")
    .option("--include-path <paths...>", "Route path prefixes or substrings to include")
    .option("--exclude-path <paths...>", "Route path prefixes or substrings to exclude")
    .option("--git-diff", "Automatically derive feature scope from Git changes")
    .option("--git-repo <dir>", "Repository path for --git-diff (defaults to cwd)")
    .option("--base-ref <ref>", "Base Git ref for --git-diff (e.g. HEAD~1 or main)")
    .option("--head-ref <ref>", "Head Git ref for --git-diff (defaults to HEAD)")
    .option("--headed", "Launch a visible browser window during crawl execution")
    .addOption(
      new Option("--fail-on <policy>", "Fail with exit code 1 when matching findings occur")
        .choices(["none", "new", "any", "high", "critical"])
        .default("none"),
    )
    .action(
      async (opts: {
        config: string;
        profile: string;
        out?: string;
        featureLabel?: string;
        includePath?: string[];
        excludePath?: string[];
        gitDiff?: boolean;
        gitRepo?: string;
        baseRef?: string;
        headRef?: string;
        headed?: boolean;
        failOn: FailOnPolicy;
      }) => {
        const splitPaths = (items?: string[]) =>
          (items ?? [])
            .flatMap((item) => item.split(","))
            .map((s) => s.trim())
            .filter(Boolean);
        const includePaths = splitPaths(opts.includePath);
        const excludePaths = splitPaths(opts.excludePath);
        const hasManualScope =
          opts.featureLabel !== undefined || includePaths.length > 0 || excludePaths.length > 0;
        const featureScope: FeatureScopeConfig | undefined = hasManualScope
          ? {
              ...(opts.featureLabel !== undefined ? { featureLabel: opts.featureLabel } : {}),
              ...(includePaths.length > 0 ? { includePaths } : {}),
              ...(excludePaths.length > 0 ? { excludePaths } : {}),
            }
          : undefined;

        const { report, outputDir, resolvedFeatureScope } = await runCrawlCommand({
          configPath: opts.config,
          profileName: opts.profile,
          registry,
          ...(opts.out !== undefined ? { outputDirOverride: opts.out } : {}),
          ...(opts.headed ? { headed: true } : {}),
          ...(featureScope !== undefined ? { featureScope } : {}),
          ...(opts.gitDiff || opts.baseRef !== undefined
            ? {
                gitDiff: {
                  ...(opts.gitRepo !== undefined ? { repoPath: opts.gitRepo } : {}),
                  ...(opts.baseRef !== undefined ? { baseRef: opts.baseRef } : {}),
                  ...(opts.headRef !== undefined ? { headRef: opts.headRef } : {}),
                },
              }
            : {}),
        });
        const gate = evaluateFailOnPolicy(report, opts.failOn);
        process.stdout.write(
          `${JSON.stringify(
            {
              status: report.completionStatus,
              findings: report.findings.length,
              outputDir,
              ...(resolvedFeatureScope !== undefined ? { featureScope: resolvedFeatureScope } : {}),
              ...(gate.failed ? { failOnTriggered: gate.reason } : {}),
            },
            null,
            2,
          )}\n`,
        );
        if (report.completionStatus === "RUN_BLOCKED") {
          process.exitCode = 2;
        } else if (gate.failed) {
          process.exitCode = 1;
        }
      },
    );

  program
    .command("auth")
    .description("Manage supported authentication workflows")
    .requiredOption("--config <file>", "Path to configuration file")
    .requiredOption("--profile <name>", "Profile name")
    .action(async (opts: { config: string; profile: string }) => {
      const res = await runAuthCommand({
        configPath: opts.config,
        profileName: opts.profile,
      });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    });

  program
    .command("accept")
    .description("Print suggested baseline acceptance block for human review")
    .requiredOption("--from-report <report.json>", "Path to authoritative report.json")
    .action(async (opts: { fromReport: string }) => {
      const suggestion = await runAcceptCommand(opts.fromReport);
      process.stdout.write(`${JSON.stringify(suggestion, null, 2)}\n`);
    });

  program
    .command("scenario")
    .description("Execute a deterministic multi-step scenario gated by the safety engine")
    .requiredOption("--config <file>", "Path to configuration file")
    .requiredOption("--profile <name>", "Profile name")
    .requiredOption("--scenario <file>", "Path to scenario JSON file")
    .action(async (opts: { config: string; profile: string; scenario: string }) => {
      const res = await runScenarioCommand({
        configPath: opts.config,
        profileName: opts.profile,
        scenarioPath: opts.scenario,
        registry,
      });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (res.status === "RUN_BLOCKED") {
        process.exitCode = 2;
      } else if (res.status === "FAILED") {
        process.exitCode = 1;
      }
    });

  program
    .command("enrich")
    .description("Optional post-crawl AI/cluster enrichment reading authoritative report.json")
    .argument("<report.json>", "Path to authoritative report.json")
    .addOption(
      new Option("--provider <kind>", "Enrichment provider")
        .choices(["deterministic", "openai-compatible", "openrouter-free"])
        .default("deterministic"),
    )
    .option("--out <file>", "Output report.enriched.json path")
    .option("--md <file>", "Output bugs.enriched.md path")
    .option("--endpoint <url>", "Custom OpenAI-compatible endpoint; unavailable with openrouter-free")
    .option("--model <name>", "Model name for external enrichment")
    .option("--api-key-env <name>", "Environment variable holding external AI API key")
    .action(
      async (
        reportPath: string,
        opts: {
          provider: EnrichmentProviderKind;
          out?: string;
          md?: string;
          endpoint?: string;
          model?: string;
          apiKeyEnv?: string;
        },
      ) => {
        const res = await runEnrichCommand({
          reportPath,
          provider: opts.provider,
          ...(opts.out !== undefined ? { outJsonPath: opts.out } : {}),
          ...(opts.md !== undefined ? { outMarkdownPath: opts.md } : {}),
          ...(opts.endpoint !== undefined ? { endpoint: opts.endpoint } : {}),
          ...(opts.model !== undefined ? { model: opts.model } : {}),
          ...(opts.apiKeyEnv !== undefined ? { apiKeyEnvVar: opts.apiKeyEnv } : {}),
        });
        process.stdout.write(
          `${JSON.stringify(
            {
              provider: res.enriched.provider,
              model: res.enriched.model,
              enrichments: res.enriched.enrichments.length,
              clusters: res.enriched.clusters.length,
              outJsonPath: res.outJsonPath,
              outMarkdownPath: res.outMarkdownPath,
            },
            null,
            2,
          )}\n`,
        );
      },
    );

  program
    .command("validate")
    .description("Validate configuration file without running a crawl")
    .requiredOption("--config <file>", "Path to configuration file")
    .action(async (opts: { config: string }) => {
      const res = await runValidateCommand(opts.config);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!res.ok) process.exitCode = 1;
    });

  program
    .command("capabilities")
    .description("Inspect supported adapter capabilities and availability")
    .option("--adapter <kind>", "Specific adapter to check")
    .action(async (opts: { adapter?: string }) => {
      const res = await runCapabilitiesCommand(registry, opts.adapter as any);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (res.adapters.some((a) => !a.available)) process.exitCode = 1;
    });

  program
    .command("serve")
    .description("Start the dashboard API, UI and local worker with one command")
    .option("--host <host>", "Interface to listen on", process.env.DPCRAWL_API_HOST ?? "127.0.0.1")
    .option("--port <port>", "Port to listen on", process.env.DPCRAWL_API_PORT ?? "4170")
    .option("--data-dir <dir>", "Directory for dashboard data and crawl output")
    .option("--ui-dir <dir>", "Directory containing the built dashboard (defaults to the bundled UI)")
    .option("--no-open", "Do not open the dashboard in a browser")
    .option("--no-worker", "Do not start the local worker")
    .action(
      async (opts: { host: string; port: string; dataDir?: string; uiDir?: string; open: boolean; worker: boolean }) => {
        const port = Number(opts.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error(`Invalid --port "${opts.port}".`);
        }
        // Match `pnpm api:dev`, which loads .env; existing environment variables win.
        if (existsSync(".env")) process.loadEnvFile(".env");
        const { runServeCommand } = await import("./commands/serve.js");
        const handle = await runServeCommand({
          host: opts.host,
          port,
          open: opts.open,
          worker: opts.worker,
          ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}),
          ...(opts.uiDir !== undefined ? { uiDir: opts.uiDir } : {}),
        });
        const shutdown = () => {
          void handle.close().finally(() => process.exit(0));
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      },
    );

  program
    .command("report")
    .description("Regenerate HTML/JSON reports from saved evidence")
    .requiredOption("--run <dir>", "Path to run evidence directory")
    .option("--out <dir>", "Output directory for regenerated reports")
    .option("--format <formats...>", "Output formats", ["html", "json", "markdown"])
    .action(async (opts: { run: string; out?: string; format: string[] }) => {
      const res = await runReportCommand(opts.run, opts.out, opts.format as any);
      process.stdout.write(`${JSON.stringify({ ok: res.ok, outputDir: res.outputDir, errors: res.errors }, null, 2)}\n`);
      if (!res.ok) process.exitCode = 1;
    });

  program
    .command("analyze")
    .description("Re-run Level 1/2 analysis on saved evidence")
    .requiredOption("--run <dir>", "Path to run evidence directory")
    .requiredOption("--out <dir>", "Output directory for analysis results")
    .option("--level <levels...>", "Analysis levels to run", ["level1"])
    .action(async (opts: { run: string; out: string; level: string[] }) => {
      const res = await runAnalyzeCommand(opts.run, opts.out, opts.level as any);
      process.stdout.write(`${JSON.stringify({ ok: res.ok, outputDir: res.outputDir, errors: res.errors }, null, 2)}\n`);
      if (!res.ok) process.exitCode = 1;
    });

  program
    .command("compare")
    .description("Compare two runs (baseline vs current) for regressions")
    .requiredOption("--baseline <dir>", "Path to baseline run evidence directory")
    .requiredOption("--current <dir>", "Path to current run evidence directory")
    .requiredOption("--out <dir>", "Output directory for comparison results")
    .action(async (opts: { baseline: string; current: string; out: string }) => {
      const res = await runCompareCommand(opts.baseline, opts.current, opts.out);
      process.stdout.write(`${JSON.stringify({ ok: res.ok, outputDir: res.outputDir, summary: res.summary, errors: res.errors }, null, 2)}\n`);
      if (!res.ok) process.exitCode = 1;
    });

  program
    .command("git-impact")
    .description("Analyze Git changes and suggest feature-scoped crawl paths")
    .option("--repo <dir>", "Repository path (defaults to cwd)")
    .option("--base-ref <ref>", "Base Git ref (e.g. HEAD~1 or main)")
    .option("--head-ref <ref>", "Head Git ref (defaults to HEAD)")
    .option("--no-uncommitted", "Ignore uncommitted working-tree changes")
    .action(
      async (opts: { repo?: string; baseRef?: string; headRef?: string; uncommitted: boolean }) => {
        const res = await analyzeGitImpact({
          ...(opts.repo !== undefined ? { repoPath: opts.repo } : {}),
          ...(opts.baseRef !== undefined ? { baseRef: opts.baseRef } : {}),
          ...(opts.headRef !== undefined ? { headRef: opts.headRef } : {}),
          includeUncommitted: opts.uncommitted,
        });
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      },
    );

  return program;
}

const resolvedArgv1 = (() => {
  if (process.argv[1] === undefined) return undefined;
  try {
    return realpathSync(process.argv[1]);
  } catch {
    return process.argv[1];
  }
})();

const isMain =
  resolvedArgv1 !== undefined &&
  (resolvedArgv1.endsWith("/cli.mjs") ||
    resolvedArgv1.endsWith("/cli.js") ||
    resolvedArgv1.endsWith("/cli.ts") ||
    resolvedArgv1.endsWith("\\cli.js") ||
    resolvedArgv1.endsWith("\\cli.ts"));

if (isMain) {
  createCli()
    .parseAsync(process.argv)
    .catch((err: unknown) => {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, "Command failed");
      process.exitCode = 1;
    });
}
