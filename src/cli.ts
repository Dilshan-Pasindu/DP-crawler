#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { Option, Command } from "commander";
import { pino } from "pino";
import { createDefaultRegistry, type AdapterRegistry } from "./adapters/registry.js";
import { TOOL_VERSION } from "./brain/crawler.js";
import { runAcceptCommand } from "./commands/accept.js";
import { runAuthCommand } from "./commands/auth.js";
import { runDoctorCommand } from "./commands/doctor.js";
import { runEnrichCommand } from "./commands/enrich.js";
import { runInspectCommand } from "./commands/inspect.js";
import { evaluateFailOnPolicy, runCrawlCommand, type FailOnPolicy } from "./commands/run.js";
import { runScenarioCommand } from "./commands/scenario.js";
import type { EnrichmentProviderKind } from "./enrichment/types.js";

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
    .addOption(
      new Option("--fail-on <policy>", "Fail with exit code 1 when matching findings occur")
        .choices(["none", "new", "any", "high", "critical"])
        .default("none"),
    )
    .action(async (opts: { config: string; profile: string; out?: string; failOn: FailOnPolicy }) => {
      const { report, outputDir } = await runCrawlCommand({
        configPath: opts.config,
        profileName: opts.profile,
        registry,
        ...(opts.out !== undefined ? { outputDirOverride: opts.out } : {}),
      });
      const gate = evaluateFailOnPolicy(report, opts.failOn);
      process.stdout.write(
        `${JSON.stringify(
          {
            status: report.completionStatus,
            findings: report.findings.length,
            outputDir,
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
    });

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
        .choices(["deterministic", "openai-compatible"])
        .default("deterministic"),
    )
    .option("--out <file>", "Output report.enriched.json path")
    .option("--md <file>", "Output bugs.enriched.md path")
    .option("--endpoint <url>", "OpenAI-compatible chat completions endpoint")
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
