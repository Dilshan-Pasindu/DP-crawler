import { describe, expect, it } from "vitest";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget, makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

const limits = {
  maxDepth: 0,
  maxInteractions: 5,
  maxRunMinutes: 1,
  maxElementRetries: 0,
  maxRediscoveryPerState: 2,
};

describe("bounded state exploration", () => {
  it("reports newly discovered controls beyond maxDepth as untested", async () => {
    const first = makeMockNode({ role: "button", name: "Open next", context: "/first", testId: "next" });
    const deeper = makeMockNode({ role: "button", name: "Run deeper", context: "/second", testId: "deeper" });
    let deeperDispatches = 0;
    const adapter = new MockAdapter({ scenario: {
      initialLocation: "/first",
      nodesByLocation: { "/first": [first], "/second": [deeper] },
      actionHandlers: {
        [first.key]: () => ({ attempted: true, succeeded: true, obscured: false, unstable: false,
          nextLocation: "/second", signals: [{ kind: "navigation", targetKey: first.key,
            detail: "Opened next page", inClickedSubtree: true }] }),
        [deeper.key]: () => { deeperDispatches += 1; return { attempted: true, succeeded: true,
          obscured: false, unstable: false, signals: [] }; },
      },
    } });
    const report = await runCrawl({ adapter, target: makeDefaultTarget(), profile: "depth-limit",
      configHash: "depth-limit", limits, confirmationMode: "off" });
    expect(deeperDispatches).toBe(0);
    expect(report.completionStatus).toBe("LIMIT_REACHED");
    expect(report.elementOutcomes).toContainEqual(expect.objectContaining({
      elementKey: deeper.key, outcome: "NOT_TESTED", reason: expect.stringContaining("maxDepth"),
    }));
    expect(report.coverage.notTested).toBeGreaterThan(0);
  });

  it("stops at maxPages and records the next page's controls as untested", async () => {
    const first = makeMockNode({ role: "button", name: "Open next", context: "/first", testId: "next-page" });
    const beyond = makeMockNode({ role: "button", name: "Inspect next", context: "/second", testId: "next-control" });
    let beyondDispatches = 0;
    const adapter = new MockAdapter({ scenario: {
      initialLocation: "/first",
      nodesByLocation: { "/first": [first], "/second": [beyond] },
      actionHandlers: {
        [first.key]: () => ({ attempted: true, succeeded: true, obscured: false, unstable: false,
          nextLocation: "/second", signals: [{ kind: "navigation", targetKey: first.key,
            detail: "Opened next page", inClickedSubtree: true }] }),
        [beyond.key]: () => { beyondDispatches += 1; return { attempted: true, succeeded: true,
          obscured: false, unstable: false, signals: [] }; },
      },
    } });
    const report = await runCrawl({ adapter, target: makeDefaultTarget(), profile: "page-limit",
      configHash: "page-limit", limits: { ...limits, maxDepth: 2, maxPages: 1 }, confirmationMode: "off" });
    expect(beyondDispatches).toBe(0);
    expect(report.completionStatus).toBe("LIMIT_REACHED");
    expect(report.elementOutcomes).toContainEqual(expect.objectContaining({
      elementKey: beyond.key, outcome: "NOT_TESTED", reason: expect.stringContaining("maxPages"),
    }));
  });

  it("reports a per-state rediscovery guard without marking unchanged coverage incomplete", async () => {
    const node = makeMockNode({ role: "button", name: "Refresh view", context: "/same", testId: "refresh" });
    const adapter = new MockAdapter({ scenario: {
      initialLocation: "/same",
      nodesByLocation: { "/same": [node] },
      actionHandlers: { [node.key]: () => ({ attempted: true, succeeded: true,
        obscured: false, unstable: false, signals: [{ kind: "dom-mutation", targetKey: node.key,
          detail: "Updated view", inClickedSubtree: true }] }) },
    } });
    const report = await runCrawl({ adapter, target: makeDefaultTarget(), profile: "rediscovery-limit",
      configHash: "rediscovery-limit", limits: { ...limits, maxDepth: 2, maxRediscoveryPerState: 1 },
      confirmationMode: "off" });
    expect(report.completionStatus).toBe("COMPLETED");
    expect(report.limitations.some((reason) => reason.includes("maxRediscoveryPerState"))).toBe(true);
  });

  it("records a failed restore for an action left on an unreachable earlier state", async () => {
    const next = makeMockNode({ role: "button", name: "Open next", context: "/first", testId: "next" });
    const pending = makeMockNode({ role: "button", name: "Inspect earlier", context: "/first", testId: "earlier" });
    let pendingDispatches = 0;
    const adapter = new MockAdapter({ scenario: {
      initialLocation: "/first",
      nodesByLocation: { "/first": [next, pending], "/second": [] },
      restoreSucceeds: false,
      actionHandlers: {
        [next.key]: () => ({ attempted: true, succeeded: true, obscured: false, unstable: false,
          nextLocation: "/second", signals: [{ kind: "navigation", targetKey: next.key,
            detail: "Opened next page", inClickedSubtree: true }] }),
        [pending.key]: () => { pendingDispatches += 1; return { attempted: true, succeeded: true,
          obscured: false, unstable: false, signals: [] }; },
      },
    } });
    const report = await runCrawl({ adapter, target: makeDefaultTarget(), profile: "failed-restore",
      configHash: "failed-restore", limits: { ...limits, maxDepth: 1 }, confirmationMode: "off" });
    expect(pendingDispatches).toBe(0);
    expect(report.elementOutcomes).toContainEqual(expect.objectContaining({
      elementKey: pending.key, outcome: "RESTORE_FAILED", reason: expect.stringContaining("Simulated restore failure"),
    }));
    expect(report.limitations.some((reason) => reason.includes("state restore failed"))).toBe(true);
  });
});
