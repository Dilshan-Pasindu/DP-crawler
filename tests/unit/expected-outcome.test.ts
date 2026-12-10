import { describe, expect, it } from "vitest";
import { evaluateExpectedOutcome, withExpectedOutcome } from "../../src/brain/expected-outcome.js";
import { parseConfig, profileToTargetDescriptor } from "../../src/config.js";
import type { InteractionObservation, StateSnapshot } from "../../src/model/index.js";
import { makeMockNode } from "../helpers/mock-adapter.js";

const criterion = {
  actionKey: "login-form",
  expectedPath: "/dashboard",
  expectedVisibleTestId: "dashboard-home",
} as const;

function snapshot(path: string, visible: boolean): StateSnapshot {
  return {
    location: `https://example.test${path}`,
    stateHash: "test-state",
    nodes: [makeMockNode({
      role: "heading",
      name: "Dashboard",
      context: `https://example.test${path}`,
      testId: "dashboard-home",
      visible,
      interactive: false,
    })],
  };
}

describe("expected workflow outcome", () => {
  it("requires every configured post-action expectation", () => {
    expect(evaluateExpectedOutcome(criterion, snapshot("/dashboard", true)).status).toBe("VERIFIED");
    expect(evaluateExpectedOutcome(criterion, snapshot("/login", true))).toMatchObject({
      status: "NOT_VERIFIED",
      observedPath: "/login",
    });
    expect(evaluateExpectedOutcome(criterion, snapshot("/dashboard", false)).status).toBe("NOT_VERIFIED");
    expect(evaluateExpectedOutcome({ actionKey: "empty" }, snapshot("/dashboard", true)).status).toBe("NOT_VERIFIED");
    expect(evaluateExpectedOutcome(
      criterion,
      snapshot("/dashboard", true),
      undefined,
      "https://another.example",
    )).toMatchObject({
      status: "NOT_VERIFIED",
      reason: "Expected target origin was not observed",
    });
  });

  it("verifies a visible control's selected state independently of its URL", () => {
    const selected = { ...snapshot("/dashboard", true), nodes: [{
      ...makeMockNode({ role: "tab", name: "Details", context: "/dashboard", testId: "details-tab" }),
      stateMarkers: ["selected:true"],
    }] };
    const rule = { actionKey: "open-details", expectedState: {
      testId: "details-tab", marker: "selected:true" as const,
    } };
    expect(evaluateExpectedOutcome(rule, selected)).toMatchObject({
      status: "VERIFIED", matchedStateTestId: "details-tab", matchedStateMarker: "selected:true",
    });
    expect(evaluateExpectedOutcome({ ...rule, expectedState: { ...rule.expectedState, marker: "selected:false" } }, selected))
      .toMatchObject({ status: "NOT_VERIFIED", reason: "Expected visible control state was not observed" });
  });

  it("does not infer success from a UI reaction without an expectation", () => {
    const observation: InteractionObservation = {
      interactionAttempted: true,
      interactionSucceeded: true,
      interactionDetected: true,
      changeDetected: true,
      changeCorrelated: true,
      expectedBehaviourVerified: false,
      attributedErrors: [],
      attributionConfidence: "HIGH",
      signals: [],
    };
    const updated = withExpectedOutcome(observation, evaluateExpectedOutcome(undefined));
    expect(updated.expectedBehaviourVerified).toBe(false);
    expect(updated.expectedOutcome?.status).toBe("NOT_CONFIGURED");
  });

  it("validates and carries a criterion from profile to target", () => {
    const raw = {
      profiles: {
        demo: {
          target: { platform: "web", startUrl: "https://example.test/login" },
          successCriteria: [criterion],
        },
      },
    };
    const config = parseConfig(raw);
    expect(profileToTargetDescriptor("demo", config.profiles.demo!).successCriteria).toEqual([criterion]);
    expect(() => parseConfig({
      profiles: {
        demo: {
          ...raw.profiles.demo,
          successCriteria: [criterion, criterion],
        },
      },
    })).toThrow();
  });
});
