import { readFile } from "node:fs/promises";
import { generateAcceptSuggestion, type SuggestedAcceptanceOutput } from "../brain/baseline.js";
import type { CrawlReport } from "../model/index.js";

/**
 * Generates suggested baseline acceptance configuration from a report for human review.
 * Never mutates baseline files automatically.
 */
export async function runAcceptCommand(
  reportPath: string,
  generatedAt: string = new Date().toISOString(),
): Promise<SuggestedAcceptanceOutput> {
  const raw = await readFile(reportPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in report file "${reportPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    !("findings" in parsed) ||
    !Array.isArray((parsed as { findings?: unknown }).findings)
  ) {
    throw new Error(`Invalid report structure in "${reportPath}": missing "findings" array.`);
  }
  const report = parsed as CrawlReport;
  return generateAcceptSuggestion(report.findings, generatedAt);
}
