import type { UIAction } from "./actions.js";
import type { AdapterInfo } from "./capabilities.js";
import type { Finding, FindingSeverity } from "./finding.js";
import type { ErrorRecord, InteractionObservation, Outcome } from "./outcome.js";
import type { SafetyCoverageReport, SessionDiagnostics } from "./session.js";
import type { Platform, TestEnvVerificationLevel } from "./target.js";
import type { IdentityConfidence } from "./universal-node.js";

export type CompletionStatus = "COMPLETED" | "LIMIT_REACHED" | "RUN_BLOCKED";

/**
 * Explicit typed coverage counters (never reduced to an ungrounded percentage).
 */
export interface CoverageReport {
  readonly discovered: number;
  readonly tested: number;
  readonly blocked: number;
  readonly notTested: number;
  readonly failed: number;
  readonly flaky: number;
  readonly obscured: number;
  readonly dead: number;
  readonly unvisited: number;
  readonly reachedDepth: number;
  readonly scrollLimitReached: boolean;
  readonly rediscoveryCount: number;
}

/**
 * Per-element outcome entry recorded in the authoritative report.
 */
export interface ElementOutcomeRecord {
  readonly elementKey: string;
  readonly name: string;
  readonly role: string;
  readonly context: string;
  readonly identityConfidence: IdentityConfidence;
  readonly action?: UIAction;
  readonly outcome: Outcome;
  readonly reason?: string;
  readonly observation: InteractionObservation;
  readonly evidenceRef?: string;
}

/**
 * Non-deterministic operational metadata kept strictly separate from finding IDs.
 */
export interface OperationalMetadata {
  readonly runId: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
}

/**
 * Authoritative JSON report contract produced by DP Crawler.
 */
export interface BehaviorGraphNode {
  readonly id: string;
  readonly location: string;
  readonly stateFingerprint: string;
  readonly nodeCount: number;
  readonly interactiveCount: number;
  readonly findingsCount: number;
  readonly maxSeverity?: FindingSeverity;
  readonly firstSeenAt?: string;
}

export interface BehaviorGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly actionLabel: string;
  readonly elementKey: string;
  readonly outcome: Outcome;
  readonly observed: true;
}

export interface BehaviorGraph {
  readonly nodes: readonly BehaviorGraphNode[];
  readonly edges: readonly BehaviorGraphEdge[];
}

export interface FeatureScopeConfig {
  readonly includePaths?: readonly string[];
  readonly excludePaths?: readonly string[];
  readonly featureLabel?: string;
}

export interface CrawlReport {
  readonly schemaVersion: string;
  readonly toolVersion: string;
  readonly adapter: AdapterInfo;
  readonly platform: Platform;
  readonly applicationBuildId?: string;
  readonly configHash: string;
  readonly profile: string;
  readonly targetId: string;
  readonly targetEntryPoint: string;
  readonly verificationLevel: TestEnvVerificationLevel;
  readonly safetyCoverage: SafetyCoverageReport;
  readonly completionStatus: CompletionStatus;
  readonly completionReason?: string;
  readonly coverage: CoverageReport;
  readonly elementOutcomes: readonly ElementOutcomeRecord[];
  readonly findings: readonly Finding[];
  readonly attributedErrors: readonly ErrorRecord[];
  readonly evidenceReferences: readonly string[];
  readonly diagnostics?: SessionDiagnostics;
  readonly behaviorGraph?: BehaviorGraph;
  readonly limitations: readonly string[];
  readonly operational: OperationalMetadata;
}
