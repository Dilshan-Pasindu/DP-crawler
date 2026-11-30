import { correlateSignals } from "../brain/correlation.js";
import { normalizeName } from "../brain/identity.js";
import { classifyOutcome } from "../brain/outcome.js";
import { redactText } from "../brain/redact.js";
import { executeWithRetry } from "../brain/replay.js";
import { evaluateSafety, evaluateSafetyCoverage } from "../brain/safety.js";
import {
  RunBlockedError,
  type Outcome,
  type PlatformAdapter,
  type SafetyCoverageReport,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../model/index.js";
import type { ScenarioFile, ScenarioStep, ScenarioTargetSelector } from "./schema.js";

export interface ScenarioStepResult {
  readonly index: number;
  readonly action: ScenarioStep["action"];
  readonly status: "PASS" | "FAIL" | "BLOCKED";
  readonly outcome?: Outcome;
  readonly matchedElementName?: string;
  readonly reason?: string;
}

export interface ScenarioRunResult {
  readonly scenarioName: string;
  readonly targetId: string;
  readonly status: "PASSED" | "FAILED" | "RUN_BLOCKED";
  readonly safetyCoverage: SafetyCoverageReport;
  readonly steps: readonly ScenarioStepResult[];
  readonly reason?: string;
}

function flatten(nodes: readonly UniversalNode[]): UniversalNode[] {
  const out: UniversalNode[] = [];
  for (const n of nodes) {
    out.push(n);
    if (n.children.length > 0) {
      out.push(...flatten(n.children));
    }
  }
  return out;
}

function resolveSelector(
  nodes: readonly UniversalNode[],
  sel: ScenarioTargetSelector,
): UniversalNode | undefined {
  const flat = flatten(nodes);
  if (sel.key !== undefined) {
    const byKey = flat.find((n) => n.key === sel.key);
    if (byKey !== undefined) return byKey;
  }
  if (sel.testId !== undefined) {
    const byTestId = flat.find((n) => n.testId === sel.testId);
    if (byTestId !== undefined) return byTestId;
  }
  if (sel.elementId !== undefined) {
    const byId = flat.find((n) => n.elementId === sel.elementId);
    if (byId !== undefined) return byId;
  }
  return flat.find((n) => {
    const roleMatches =
      sel.role === undefined || normalizeName(n.role) === normalizeName(sel.role);
    const nameMatches =
      sel.name === undefined || normalizeName(n.name) === normalizeName(sel.name);
    return roleMatches && nameMatches;
  });
}

function toUiAction(step: Exclude<ScenarioStep, { action: "assertPresent" | "assertLocation" }>): UIAction {
  if (step.action === "setValue" || step.action === "select") {
    return { type: step.action, value: step.value };
  }
  return { type: step.action };
}

/**
 * Executes a deterministic multi-step UI scenario through the shared safety evaluator.
 * Every interaction step is verified by `evaluateSafety()` before dispatch.
 */
export async function runScenario(params: {
  readonly adapter: PlatformAdapter;
  readonly target: TargetDescriptor;
  readonly scenario: ScenarioFile;
  readonly maxElementRetries?: number;
}): Promise<ScenarioRunResult> {
  const { adapter, target, scenario } = params;
  const maxRetries = params.maxElementRetries ?? 1;

  let session;
  try {
    session = await adapter.openSession(target);
  } catch (err) {
    if (err instanceof RunBlockedError) {
      return {
        scenarioName: scenario.name,
        targetId: target.id,
        status: "RUN_BLOCKED",
        safetyCoverage: evaluateSafetyCoverage([]),
        steps: [],
        reason: redactText(err.message),
      };
    }
    throw err;
  }

  try {
    const protections = await session.getSafetyCoverage();
    const safetyCoverage = evaluateSafetyCoverage(protections);
    if (!safetyCoverage.fullCoverage) {
      return {
        scenarioName: scenario.name,
        targetId: target.id,
        status: "RUN_BLOCKED",
        safetyCoverage,
        steps: [],
        reason: redactText(
          `Missing required safety protections: ${safetyCoverage.missingRequiredProtections.join(", ")}`,
        ),
      };
    }

    const stepResults: ScenarioStepResult[] = [];
    let overallFailed = false;

    for (let i = 0; i < scenario.steps.length; i += 1) {
      const step = scenario.steps[i]!;
      const snapshot = await session.discover();

      if (step.action === "assertLocation") {
        const ok = snapshot.location.includes(step.contains);
        stepResults.push({
          index: i,
          action: step.action,
          status: ok ? "PASS" : "FAIL",
          ...(!ok
            ? {
                reason: redactText(
                  `Expected location "${snapshot.location}" to contain "${step.contains}"`,
                ),
              }
            : {}),
        });
        if (!ok) {
          overallFailed = true;
          if (scenario.stopOnFailure) break;
        }
        continue;
      }

      const node = resolveSelector(snapshot.nodes, step.target);
      if (node === undefined) {
        stepResults.push({
          index: i,
          action: step.action,
          status: "FAIL",
          reason: `Target selector not found: ${JSON.stringify(step.target)}`,
        });
        overallFailed = true;
        if (scenario.stopOnFailure) break;
        continue;
      }

      if (step.action === "assertPresent") {
        const visible = node.visible;
        stepResults.push({
          index: i,
          action: step.action,
          status: visible ? "PASS" : "FAIL",
          matchedElementName: redactText(node.name),
          ...(!visible ? { reason: "Matched element is not visible" } : {}),
        });
        if (!visible) {
          overallFailed = true;
          if (scenario.stopOnFailure) break;
        }
        continue;
      }

      const action = toUiAction(step);
      const safety = evaluateSafety({
        target,
        node,
        action,
        capabilities: session.adapterInfo.capabilities,
      });

      if (!safety.allowed) {
        stepResults.push({
          index: i,
          action: step.action,
          status: "BLOCKED",
          outcome: "BLOCKED",
          matchedElementName: redactText(node.name),
          reason: redactText(safety.reason),
        });
        overallFailed = true;
        if (scenario.stopOnFailure) break;
        continue;
      }

      const retryRes = await executeWithRetry({
        session,
        node,
        action,
        maxRetries,
      });
      const observation = correlateSignals(node.key, retryRes.execution);
      const classified = classifyOutcome(observation, true);
      const passed = classified.outcome === "PASS";

      stepResults.push({
        index: i,
        action: step.action,
        status: passed ? "PASS" : "FAIL",
        outcome: classified.outcome,
        matchedElementName: redactText(node.name),
        ...(classified.reason !== undefined ? { reason: redactText(classified.reason) } : {}),
      });

      if (!passed) {
        overallFailed = true;
        if (scenario.stopOnFailure) break;
      }
    }

    return {
      scenarioName: scenario.name,
      targetId: target.id,
      status: overallFailed ? "FAILED" : "PASSED",
      safetyCoverage,
      steps: stepResults,
    };
  } finally {
    await session.dispose();
  }
}
