/**
 * CDP Coverage Implementation
 */

import type { Coverage, CSSCoverage, JSCoverage } from "./types.js";
import { CDPPage } from "./page.js";

export class CDPCoverage implements Coverage {
  private cssCoverageStarted = false;
  private jsCoverageStarted = false;
  private resetOnNavigation = false;

  constructor(private readonly page: CDPPage) {}

  async startCSSCoverage(options?: { resetOnNavigation?: boolean }): Promise<void> {
    if (this.cssCoverageStarted) return;

    this.resetOnNavigation = options?.resetOnNavigation ?? false;

    await this.page.getSession().send("CSS.startRuleUsageTracking");
    this.cssCoverageStarted = true;
  }

  async stopCSSCoverage(): Promise<CSSCoverage[]> {
    if (!this.cssCoverageStarted) return [];

    const result = await this.page.getSession().send("CSS.stopRuleUsageTracking");
    this.cssCoverageStarted = false;

    const ruleUsage = (result.result?.ruleUsage as any[]) || [];
    const coverageMap = new Map<string, CSSCoverage>();

    for (const rule of ruleUsage) {
      const styleSheetId = rule.styleSheetId;
      let coverage = coverageMap.get(styleSheetId);

      if (!coverage) {
        // Get stylesheet text
        const sheetResult = await this.page.getSession().send("CSS.getStyleSheetText", {
          styleSheetId,
        });
        coverage = {
          url: "",
          ranges: [],
          text: (sheetResult.result?.text as string) || "",
        };
        coverageMap.set(styleSheetId, coverage);
      }

      const coverageEntry = coverageMap.get(styleSheetId);
      if (coverageEntry) {
        coverageEntry.ranges.push({
          start: rule.startOffset,
          end: rule.endOffset,
          text: coverageEntry.text.substring(rule.startOffset, rule.endOffset),
        });
      }
    }

    return Array.from(coverageMap.values());
  }

  async startJSCoverage(options?: { resetOnNavigation?: boolean }): Promise<void> {
    if (this.jsCoverageStarted) return;

    this.resetOnNavigation = options?.resetOnNavigation ?? false;

    await this.page.getSession().send("Profiler.enable");
    await this.page.getSession().send("Profiler.startPreciseCoverage", {
      callCount: true,
      detailed: true,
    });

    this.jsCoverageStarted = true;
  }

  async stopJSCoverage(): Promise<JSCoverage[]> {
    if (!this.jsCoverageStarted) return [];

    const result = await this.page.getSession().send("Profiler.takePreciseCoverage");
    await this.page.getSession().send("Profiler.stopPreciseCoverage");
    await this.page.getSession().send("Profiler.disable");

    this.jsCoverageStarted = false;

    const scripts = (result.result?.result as any[]) || [];
    const coverage: JSCoverage[] = [];

    for (const script of scripts) {
      const functions = (script.functions as any[]) || [];
      const funcCoverage = functions.map((fn: any) => ({
        functionName: fn.functionName || "(anonymous)",
        ranges: (fn.ranges as any[])?.map((r: any) => ({
          startOffset: r.startOffset,
          endOffset: r.endOffset,
          count: r.count,
        })) || [],
      }));

      coverage.push({
        url: script.url || "",
        functions: funcCoverage,
      });
    }

    return coverage;
  }
}