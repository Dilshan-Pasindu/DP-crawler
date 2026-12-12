import { describe, expect, it } from "vitest";
import { ExplorationQueue, type QueueItem } from "../../src/brain/exploration-queue.js";
import { fingerprintState } from "../../src/brain/discovery.js";
import { makeMockNode } from "../helpers/mock-adapter.js";

function item(name: string, stateFingerprint: string, gated = false): QueueItem {
  const node = makeMockNode({
    role: "button",
    name,
    context: "http://example.test/",
    testId: name.toLowerCase().replaceAll(" ", "-"),
  });
  return {
    node: gated ? { ...node, gated: true, gateType: "login" } : node,
    action: { type: "invoke" },
    depth: 1,
    path: ["http://example.test/"],
    stateFingerprint,
    location: "http://example.test/",
  };
}

describe("ExplorationQueue state scheduling", () => {
  it("distinguishes selected tabs even when the control set is unchanged", () => {
    const tab = item("Overview", "first").node;
    const selected = { ...tab, stateMarkers: ["selected:true"] };
    const unselected = { ...tab, stateMarkers: ["selected:false"] };
    expect(fingerprintState("/tabs", [selected])).not.toBe(fingerprintState("/tabs", [unselected]));
  });

  it("does not repeat a control that stayed actionable across states", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    expect(queue.enqueue(item("Open details", "closed"))).toBe(true);
    expect(queue.enqueue(item("Open details", "open"))).toBe(false);
    expect(queue.size()).toBe(1);
  });

  it("schedules a control that becomes actionable in a new state", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    const hidden = item("View audit log", "closed");
    expect(queue.enqueue({ ...hidden, node: { ...hidden.node, visible: false } })).toBe(true);
    expect(queue.enqueue(item("View audit log", "open"))).toBe(true);
  });

  it("keeps login and mutating controls once per run across states", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    expect(queue.enqueue(item("Sign in", "closed", true))).toBe(true);
    expect(queue.enqueue(item("Sign in", "open", true))).toBe(false);
    expect(queue.enqueue(item("Delete account", "closed"))).toBe(true);
    expect(queue.enqueue(item("Delete account", "open"))).toBe(false);
  });

  it("reconsiders a hidden login gate once it becomes actionable", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    const hidden = item("Sign in", "closed", true);
    expect(queue.enqueue({ ...hidden, node: { ...hidden.node, visible: false } })).toBe(true);
    expect(queue.dequeue()?.node.visible).toBe(false);
    expect(queue.enqueue({ ...hidden, node: { ...hidden.node, visible: false } })).toBe(false);
    expect(queue.enqueue(item("Sign in", "open", true))).toBe(true);
    expect(queue.dequeue()?.node.visible).toBe(true);
    expect(queue.enqueue(item("Sign in", "later", true))).toBe(false);
  });

  it("runs a newly revealed menu item before repeating its trigger", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    queue.enqueue(item("More options", "closed"));
    const hiddenMenuItem = item("View audit log", "closed");
    queue.enqueue({ ...hiddenMenuItem, node: { ...hiddenMenuItem.node, visible: false } });
    queue.dequeue();
    expect(queue.enqueue(item("More options", "open"))).toBe(false);
    queue.enqueue(item("View audit log", "open"));
    queue.prioritizeState("open");
    expect(queue.drainRemaining().map((entry) => entry.node.name)).toEqual([
      "View audit log",
      "View audit log",
    ]);
  });

  it("prioritizes newly revealed state without changing order within that state", () => {
    const queue = new ExplorationQueue({ maxDepth: 2, maxRediscoveryPerState: 2 });
    queue.enqueue(item("Baseline action", "closed"));
    queue.enqueue(item("First menu action", "open"));
    queue.enqueue(item("Second menu action", "open"));
    queue.prioritizeState("open");
    expect(queue.drainRemaining().map((entry) => entry.node.name)).toEqual([
      "First menu action",
      "Second menu action",
      "Baseline action",
    ]);
  });
});
