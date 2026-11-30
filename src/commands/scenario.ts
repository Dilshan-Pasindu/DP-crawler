import { readFile } from "node:fs/promises";
import type { AdapterRegistry } from "../adapters/registry.js";
import { getProfile, loadConfigFile, profileToTargetDescriptor } from "../config.js";
import { runScenario, type ScenarioRunResult } from "../scenarios/runner.js";
import { ScenarioFileSchema } from "../scenarios/schema.js";

/**
 * Loads, validates, and runs a safety-gated deterministic scenario file (`dpcrawl scenario`).
 */
export async function runScenarioCommand(params: {
  readonly configPath: string;
  readonly profileName: string;
  readonly scenarioPath: string;
  readonly registry: AdapterRegistry;
}): Promise<ScenarioRunResult> {
  const config = await loadConfigFile(params.configPath);
  const profile = getProfile(config, params.profileName);
  const target = profileToTargetDescriptor(params.profileName, profile);
  const adapter = params.registry.require(target.adapter);

  const rawScenario = await readFile(params.scenarioPath, "utf8");
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawScenario);
  } catch (err) {
    throw new Error(
      `Invalid scenario JSON at "${params.scenarioPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const scenario = ScenarioFileSchema.parse(parsedJson);
  return runScenario({
    adapter,
    target,
    scenario,
    maxElementRetries: profile.limits.maxElementRetries,
  });
}
