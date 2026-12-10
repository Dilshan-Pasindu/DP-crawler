import type {
  ExpectedOutcomeVerification,
  InteractionObservation,
  StateSnapshot,
  SuccessCriterion,
} from "../model/index.js";
import { flattenNodes } from "./identity.js";

/**
 * Verifies only explicit, observable post-action expectations. A UI reaction
 * alone never makes expectedBehaviourVerified true.
 */
export function evaluateExpectedOutcome(
  criterion: SuccessCriterion | undefined,
  snapshot?: StateSnapshot,
  unavailableReason = "Post-action state was not observed",
  expectedOrigin?: string,
): ExpectedOutcomeVerification {
  if (criterion === undefined) {
    return {
      status: "NOT_CONFIGURED",
      reason: "No expected outcome configured for this action",
    };
  }
  if (!criterion.expectedPath && !criterion.expectedVisibleTestId && !criterion.expectedState) {
    return {
      status: "NOT_VERIFIED",
      reason: "Configured rule has no observable expected state",
    };
  }
  if (snapshot === undefined) {
    return { status: "NOT_VERIFIED", reason: unavailableReason };
  }

  let observedPath: string | undefined;
  if (criterion.expectedPath !== undefined) {
    try {
      const observedUrl = new URL(snapshot.location);
      observedPath = observedUrl.pathname;
      if (expectedOrigin !== undefined && observedUrl.origin !== expectedOrigin) {
        return {
          status: "NOT_VERIFIED",
          reason: "Expected target origin was not observed",
          observedPath,
        };
      }
    } catch {
      return {
        status: "NOT_VERIFIED",
        reason: "Observed location is not a URL",
      };
    }
    if (observedPath !== criterion.expectedPath) {
      return {
        status: "NOT_VERIFIED",
        reason: "Expected URL path was not observed",
        observedPath,
      };
    }
  }

  if (criterion.expectedVisibleTestId !== undefined) {
    const matched = flattenNodes(snapshot.nodes).some(
      (node) => node.testId === criterion.expectedVisibleTestId && node.visible,
    );
    if (!matched) {
      return {
        status: "NOT_VERIFIED",
        reason: "Expected visible test ID was not observed",
        ...(observedPath !== undefined ? { observedPath } : {}),
      };
    }
  }

  if (criterion.expectedState !== undefined) {
    const matched = flattenNodes(snapshot.nodes).some(
      (node) => node.testId === criterion.expectedState!.testId && node.visible &&
        node.stateMarkers?.includes(criterion.expectedState!.marker),
    );
    if (!matched) {
      return {
        status: "NOT_VERIFIED",
        reason: "Expected visible control state was not observed",
        ...(observedPath !== undefined ? { observedPath } : {}),
      };
    }
  }

  return {
    status: "VERIFIED",
    reason: "All configured post-action expectations were observed",
    ...(observedPath !== undefined ? { observedPath } : {}),
    ...(criterion.expectedVisibleTestId !== undefined
      ? { matchedTestId: criterion.expectedVisibleTestId }
      : {}),
    ...(criterion.expectedState !== undefined
      ? { matchedStateTestId: criterion.expectedState.testId, matchedStateMarker: criterion.expectedState.marker }
      : {}),
  };
}

export function withExpectedOutcome(
  observation: InteractionObservation,
  verification: ExpectedOutcomeVerification,
): InteractionObservation {
  return {
    ...observation,
    expectedBehaviourVerified: verification.status === "VERIFIED",
    expectedOutcome: verification,
  };
}
