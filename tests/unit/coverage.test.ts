import { describe, expect, it } from "vitest";
import { CoverageTracker } from "../../src/brain/coverage.js";
import type { ElementOutcomeRecord } from "../../src/model/index.js";

function record(outcome: ElementOutcomeRecord["outcome"]): ElementOutcomeRecord {
  return {
    elementKey: "same-control",
    name: "View audit log",
    role: "button",
    context: "http://example.test/",
    identityConfidence: "HIGH",
    outcome,
    observation: {
      interactionAttempted: outcome === "PASS",
      interactionSucceeded: outcome === "PASS",
      interactionDetected: outcome === "PASS",
      changeDetected: outcome === "PASS",
      changeCorrelated: outcome === "PASS",
      expectedBehaviourVerified: false,
      attributedErrors: [],
      attributionConfidence: "HIGH",
      signals: [],
    },
  };
}

describe("CoverageTracker", () => {
  it("keeps confirmed coverage when a later state-specific entry is unavailable", () => {
    const tracker = new CoverageTracker();
    tracker.recordOutcome(record("PASS"));
    tracker.recordOutcome(record("NOT_TESTED"));
    tracker.recordOutcome(record("BLOCKED"));
    expect(tracker.buildReport()).toMatchObject({
      discovered: 1,
      tested: 1,
      blocked: 0,
      notTested: 0,
    });
  });
});
