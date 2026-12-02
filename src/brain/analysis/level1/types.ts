/**
 * Level 1 Deterministic Analysis Engine Types
 * Core types for normalized events, analysis rules, and findings
 */

import type { Finding, FindingCategory, FindingSeverity } from "../../../model/finding.js";
import type { NormalizedEvent, ActionContext, ConsoleMessageEvidence, ExceptionEvidence, NetworkRequestEvidence } from "../../../evidence/types.js";

export type { FindingCategory, FindingSeverity, NetworkRequestEvidence };

// NetworkCorrelation is defined locally in this file

/**
 * Analysis engine configuration
 */
export interface AnalysisEngineConfig {
  readonly enabledRules?: readonly string[];
  readonly disabledRules?: readonly string[];
  readonly minConfidence?: "low" | "medium" | "high";
}

/**
 * Normalized event input for analysis rules
 */
export interface AnalysisEvent {
  readonly event: NormalizedEvent;
  readonly relatedAction?: ActionContext;
  readonly relatedConsoleMessages?: ConsoleMessageEvidence[];
  readonly relatedExceptions?: ExceptionEvidence[];
  readonly relatedNetworkRequests?: NetworkRequestEvidence[];
}

/**
 * Analysis rule interface
 */
export interface AnalysisRule {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly category: FindingCategory;
  readonly severity: FindingSeverity;
  evaluate(events: AnalysisEvent[], context: AnalysisContext): AnalysisFinding[];
}

/**
 * Context provided to analysis rules
 */
export interface AnalysisContext {
  readonly runId: string;
  readonly targetId: string;
  readonly configHash: string;
  readonly profile: string;
  readonly actionContexts: readonly ActionContext[];
  readonly consoleGroups: ConsoleErrorGroup[];
  readonly exceptionGroups: ExceptionGroup[];
  readonly networkCorrelations: NetworkCorrelation[];
  readonly networkRequests?: readonly NetworkRequestEvidence[];
  readonly startedAt: string;
  readonly finishedAt: string;
}

/**
 * Console error group from network diagnostics
 */
export interface ConsoleErrorGroup {
  readonly groupId: string;
  readonly normalizedMessage: string;
  readonly normalizedStack?: string;
  readonly count: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly occurrences: readonly ConsoleMessageEvidence[];
  readonly severity: "low" | "medium" | "high";
}

/**
 * Exception group from network diagnostics
 */
export interface ExceptionGroup {
  readonly groupId: string;
  readonly normalizedDescription: string;
  readonly normalizedStack: string;
  readonly count: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly occurrences: readonly ExceptionEvidence[];
  readonly severity: "high" | "critical";
}

/**
 * Network correlation from network diagnostics
 */
export interface NetworkCorrelation {
  readonly networkRequestId: string;
  readonly actionId?: string;
  readonly exceptionIds: readonly string[];
  readonly consoleErrorGroupIds: readonly string[];
  readonly correlationReason: "temporal" | "initiator" | "url-pattern" | "stack-trace" | "action-triggered";
  readonly confidence: "low" | "medium" | "high";
}

/**
 * Analysis finding output (before deduplication and baseline comparison)
 */
export interface AnalysisFinding {
  readonly ruleId: string;
  readonly category: FindingCategory;
  readonly severity: FindingSeverity;
  readonly title: string;
  readonly description: string;
  readonly evidenceRefs: readonly string[];
  readonly relatedActionIds: readonly string[];
  readonly relatedDiagnosticIds: readonly string[];
  readonly confidence: "low" | "medium" | "high";
  readonly limitations: readonly string[];
  readonly rawData?: unknown;
}

/**
 * Analysis engine result
 */
export interface AnalysisResult {
  readonly findings: AnalysisFinding[];
  readonly processedEventCount: number;
  readonly rulesExecuted: readonly string[];
  readonly limitations: readonly string[];
}

/**
 * Rule registry for managing analysis rules
 */
export interface RuleRegistry {
  register(rule: AnalysisRule): void;
  unregister(ruleId: string): void;
  get(ruleId: string): AnalysisRule | undefined;
  getAll(): readonly AnalysisRule[];
  getByCategory(category: FindingCategory): readonly AnalysisRule[];
}