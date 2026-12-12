/**
 * Validate Command
 * Validates configuration file without running a crawl
 */

import { loadConfigFile, parseConfig } from "../config.js";
import type { CrawlerConfig } from "../config.js";

export interface ValidateResult {
  readonly ok: boolean;
  readonly config?: CrawlerConfig;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly profiles: readonly string[];
}

export async function runValidateCommand(configPath: string): Promise<ValidateResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const config = await loadConfigFile(configPath);

    // Check for empty profiles
    const profileNames = Object.keys(config.profiles);
    if (profileNames.length === 0) {
      warnings.push("Configuration has no profiles defined");
    }

    // Validate each profile
    for (const [name, profile] of Object.entries(config.profiles)) {
      if (!profile.target.startUrl && !profile.target.entryPoint) {
        errors.push(`Profile "${name}": must specify either startUrl or entryPoint`);
      }

      if (profile.target.startUrl) {
        try {
          new URL(profile.target.startUrl);
        } catch {
          errors.push(`Profile "${name}": invalid startUrl`);
        }
      }

      // Check safety config
      if (profile.safety.verificationLevel === "NONE" && profile.safety.allowMutationsOnVerifiedEnv) {
        warnings.push(`Profile "${name}": allowMutationsOnVerifiedEnv requires verificationLevel HIGH or MEDIUM`);
      }

      // Check evidence output dir
      if (!profile.evidence.outputDir) {
        warnings.push(`Profile "${name}": evidence.outputDir not specified, using default`);
      }

      // Check for baseline path existence (warn only)
      if (profile.baselinePath) {
        try {
          const { readFile } = await import("node:fs/promises");
          await readFile(profile.baselinePath, "utf8");
        } catch {
          warnings.push(`Profile "${name}": baseline file not found at "${profile.baselinePath}"`);
        }
      }
    }

    return {
      ok: errors.length === 0,
      config,
      errors,
      warnings,
      profiles: profileNames,
    };
  } catch (err) {
    return {
      ok: false,
      errors: [`Configuration validation failed: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
      profiles: [],
    };
  }
}