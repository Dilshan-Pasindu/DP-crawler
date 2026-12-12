/**
 * Level 1 Deterministic Analysis Engine
 * Orchestrates all deterministic analysis rules against collected evidence
 */

import { getRuleRegistry } from "./rule-registry.js";
import { ALL_RULES } from "./rules/index.js";
import type {
  AnalysisRule,
  AnalysisEvent,
  AnalysisContext,
  AnalysisFinding,
  AnalysisResult,
  AnalysisEngineConfig,
  ConsoleErrorGroup,
  ExceptionGroup,
  NetworkCorrelation,
} from "./types.js";
import { groupConsoleErrors } from "../../../evidence/network-diagnostics.js";
import { groupExceptions } from "../../../evidence/network-diagnostics.js";
import { correlateNetworkWithDiagnostics } from "../../../evidence/network-diagnostics.js";
import type { ConsoleMessageEvidence, ExceptionEvidence, NetworkRequestEvidence, ActionContext, NormalizedEvent } from "../../../evidence/types.js";

const DEFAULT_CONFIG: Required<AnalysisEngineConfig> = {
  enabledRules: [],
  disabledRules: [],
  minConfidence: "low",
};

/**
 * Main analysis engine
 */
export class AnalysisEngine {
  private readonly config: Required<AnalysisEngineConfig>;
  private readonly registry = getRuleRegistry();

  constructor(config: AnalysisEngineConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.ensureRulesRegistered();
  }

  private ensureRulesRegistered(): void {
    for (const rule of ALL_RULES) {
      this.registry.register(rule);
    }
  }

  /**
   * Run Level 1 analysis on collected evidence
   */
  async analyze(
    events: readonly NormalizedEvent[],
    actionContexts: readonly ActionContext[],
    consoleMessages: readonly ConsoleMessageEvidence[],
    exceptions: readonly ExceptionEvidence[],
    networkRequests: readonly NetworkRequestEvidence[],
    runContext: {
      runId: string;
      targetId: string;
      configHash: string;
      profile: string;
      startedAt: string;
      finishedAt: string;
    }
  ): Promise<AnalysisResult> {
    // Pre-process: group console errors and exceptions
    const consoleGroups = groupConsoleErrors(consoleMessages);
    const exceptionGroups = groupExceptions(exceptions);
    const networkCorrelations = correlateNetworkWithDiagnostics(
      networkRequests,
      actionContexts.map((a) => {
        const obj: { actionId: string; startedAt: string; completedAt?: string } = { actionId: a.actionId, startedAt: a.startedAt };
        if (a.completedAt !== undefined) obj.completedAt = a.completedAt;
        return obj;
      }),
      exceptionGroups,
      consoleGroups
    );

    // Build analysis context
    const context: AnalysisContext = {
      runId: runContext.runId,
      targetId: runContext.targetId,
      configHash: runContext.configHash,
      profile: runContext.profile,
      actionContexts,
      consoleGroups,
      exceptionGroups,
      networkCorrelations,
      networkRequests,
      startedAt: runContext.startedAt,
      finishedAt: runContext.finishedAt,
    };

    // Build analysis events with related data
    const analysisEvents = this.buildAnalysisEvents(
      events,
      actionContexts,
      consoleMessages,
      exceptions,
      networkRequests
    );

    // Filter events by enabled/disabled rules
    const rulesToRun = this.getRulesToRun();

    // Execute rules
    const allFindings: AnalysisFinding[] = [];
    const rulesExecuted: string[] = [];

    for (const rule of rulesToRun) {
      try {
        const findings = rule.evaluate(analysisEvents, context);
        allFindings.push(...findings);
        rulesExecuted.push(rule.id);
      } catch (err) {
        console.error(`[AnalysisEngine] Rule ${rule.id} failed:`, err);
        // Continue with other rules
      }
    }

    // Filter by minimum confidence
    const filteredFindings = allFindings.filter((f) => this.meetsMinConfidence(f.confidence));

    // Deduplicate findings (same rule, same target, similar message)
    const deduplicatedFindings = this.deduplicateFindings(filteredFindings);

    return {
      findings: deduplicatedFindings,
      processedEventCount: analysisEvents.length,
      rulesExecuted,
      limitations: [
        "Analysis based on collected evidence only; unobserved issues not detected",
        "Confidence levels are qualitative, not calibrated probabilities",
        "Network response bodies not captured by default",
        "Cross-run comparison requires baseline (not performed here)",
      ],
    };
  }

  private buildAnalysisEvents(
    events: readonly NormalizedEvent[],
    actionContexts: readonly ActionContext[],
    consoleMessages: readonly ConsoleMessageEvidence[],
    exceptions: readonly ExceptionEvidence[],
    networkRequests: readonly NetworkRequestEvidence[]
  ): AnalysisEvent[] {
    // Build lookup maps
    const actionByTime = new Map<number, ActionContext>();
    for (const action of actionContexts) {
      const time = new Date(action.startedAt).getTime();
      actionByTime.set(time, action);
    }

    const consoleByTargetTime = new Map<string, ConsoleMessageEvidence[]>();
    for (const msg of consoleMessages) {
      const key = `${msg.targetId}|${new Date(msg.timestamp).getTime()}`;
      const arr = consoleByTargetTime.get(key) ?? [];
      arr.push(msg);
      consoleByTargetTime.set(key, arr);
    }

    const exceptionByTargetTime = new Map<string, ExceptionEvidence[]>();
    for (const exc of exceptions) {
      const key = `${exc.targetId}|${new Date(exc.timestamp).getTime()}`;
      const arr = exceptionByTargetTime.get(key) ?? [];
      arr.push(exc);
      exceptionByTargetTime.set(key, arr);
    }

    const networkByTargetTime = new Map<string, NetworkRequestEvidence[]>();
    for (const req of networkRequests) {
      const key = `${req.targetId}|${new Date(req.request.timestamp).getTime()}`;
      const arr = networkByTargetTime.get(key) ?? [];
      arr.push(req);
      networkByTargetTime.set(key, arr);
    }

    return events.map((event) => {
      const eventTime = new Date(event.timestamp).getTime();

      // Find related action (closest in time)
      let relatedAction: ActionContext | undefined;
      let minDiff = Infinity;
      for (const [actionTime, action] of actionByTime) {
        const diff = Math.abs(actionTime - eventTime);
        if (diff < minDiff && diff < 30000) { // Within 30 seconds
          minDiff = diff;
          relatedAction = action;
        }
      }

      // Find related console messages
      const consoleKey = `${event.targetId}|${eventTime}`;
      const relatedConsoleMessages = consoleByTargetTime.get(consoleKey) ?? [];

      // Find related exceptions
      const relatedExceptions = exceptionByTargetTime.get(consoleKey) ?? [];

      // Find related network requests
      const relatedNetworkRequests = networkByTargetTime.get(consoleKey) ?? [];

      const result: any = {
        event,
        relatedConsoleMessages,
        relatedExceptions,
        relatedNetworkRequests,
      };
      if (relatedAction !== undefined) {
        result.relatedAction = relatedAction;
      }
      return result;
    });
  }

  private getRulesToRun(): readonly AnalysisRule[] {
    const allRules = this.registry.getAll();

    if (this.config.enabledRules.length > 0) {
      return allRules.filter((r) => this.config.enabledRules.includes(r.id));
    }

    return allRules.filter((r) => !this.config.disabledRules.includes(r.id));
  }

  private meetsMinConfidence(confidence: "low" | "medium" | "high"): boolean {
    const levels = { low: 0, medium: 1, high: 2 };
    return levels[confidence] >= levels[this.config.minConfidence];
  }

  private deduplicateFindings(findings: AnalysisFinding[]): AnalysisFinding[] {
    const seen = new Map<string, AnalysisFinding>();

    for (const finding of findings) {
      // Create dedup key: rule + category + first action + normalized title
      const key = `${finding.ruleId}|${finding.category}|${finding.relatedActionIds[0] ?? "no-action"}|${this.normalizeTitle(finding.title)}`;

      const existing = seen.get(key);
      if (!existing) {
        seen.set(key, finding);
      } else {
        // Merge evidence refs and action IDs
        seen.set(key, {
          ...existing,
          evidenceRefs: [...new Set([...existing.evidenceRefs, ...finding.evidenceRefs])],
          relatedActionIds: [...new Set([...existing.relatedActionIds, ...finding.relatedActionIds])],
          relatedDiagnosticIds: [...new Set([...existing.relatedDiagnosticIds, ...finding.relatedDiagnosticIds])],
          confidence: this.maxConfidence(existing.confidence, finding.confidence),
        });
      }
    }

    return Array.from(seen.values());
  }

  private normalizeTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .slice(0, 80);
  }

  private maxConfidence(a: "low" | "medium" | "high", b: "low" | "medium" | "high"): "low" | "medium" | "high" {
    const levels = { low: 0, medium: 1, high: 2 };
    return levels[a] >= levels[b] ? a : b;
  }
}

/**
 * Convenience function to run analysis
 */
export async function runLevel1Analysis(
  events: readonly NormalizedEvent[],
  actionContexts: readonly ActionContext[],
  consoleMessages: readonly ConsoleMessageEvidence[],
  exceptions: readonly ExceptionEvidence[],
  networkRequests: readonly NetworkRequestEvidence[],
  runContext: {
    runId: string;
    targetId: string;
    configHash: string;
    profile: string;
    startedAt: string;
    finishedAt: string;
  },
  config?: AnalysisEngineConfig
): Promise<AnalysisResult> {
  const engine = new AnalysisEngine(config);
  return engine.analyze(events, actionContexts, consoleMessages, exceptions, networkRequests, runContext);
}

// Re-export types
export type { AnalysisRule, AnalysisEvent, AnalysisContext, AnalysisFinding, AnalysisResult } from "./types.js";
export type { AnalysisEngineConfig } from "./types.js";