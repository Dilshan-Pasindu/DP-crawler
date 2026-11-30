import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "../../src/adapters/registry.js";
import { runScenarioCommand } from "../../src/commands/scenario.js";
import { runScenario } from "../../src/scenarios/runner.js";
import { ScenarioFileSchema } from "../../src/scenarios/schema.js";
import { makeDefaultTarget, makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 8 Deterministic Scenarios", () => {
  it("runs multi-step scenario assertions and safe interactions cleanly", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dpcrawl-scen-"));
    tempDirs.push(dir);
    const cfgPath = path.join(dir, "dpcrawl.json");
    const scenPath = path.join(dir, "flow.json");

    writeFileSync(
      cfgPath,
      JSON.stringify({
        profiles: {
          local: {
            target: {
              id: "app",
              platform: "web",
              adapter: "mock",
              startUrl: "http://localhost:5173/",
              allowedOrigins: ["http://localhost:5173"],
            },
          },
        },
      }),
      "utf8",
    );

    writeFileSync(
      scenPath,
      JSON.stringify({
        name: "Safe Flow",
        steps: [
          { action: "assertLocation", contains: "/" },
          { action: "assertPresent", target: { testId: "inspect-btn" } },
          { action: "invoke", target: { testId: "inspect-btn" } },
        ],
      }),
      "utf8",
    );

    const safeBtn = makeMockNode({ role: "button", name: "Inspect", context: "/", testId: "inspect-btn" });
    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "/",
        nodesByLocation: { "/": [safeBtn] },
        actionHandlers: {
          [safeBtn.key]: () => ({
            attempted: true,
            succeeded: true,
            obscured: false,
            unstable: false,
            signals: [{ kind: "dom-mutation", targetKey: safeBtn.key, detail: "updated", inClickedSubtree: true }],
          }),
        },
      },
    });
    const registry = new AdapterRegistry();
    registry.register(adapter);

    const res = await runScenarioCommand({
      configPath: cfgPath,
      profileName: "local",
      scenarioPath: scenPath,
      registry,
    });
    expect(res.status).toBe("PASSED");
    expect(res.steps).toHaveLength(3);
    expect(res.steps.every((s) => s.status === "PASS")).toBe(true);
  });

  it("blocks destructive steps inside scenarios via shared evaluateSafety gate", async () => {
    const deleteBtn = makeMockNode({
      role: "button",
      name: "Delete Workspace",
      context: "/",
      testId: "del-btn",
    });

    let dispatched = false;
    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "/",
        nodesByLocation: { "/": [deleteBtn] },
        actionHandlers: {
          [deleteBtn.key]: () => {
            dispatched = true;
            return { attempted: true, succeeded: true, obscured: false, unstable: false, signals: [] };
          },
        },
      },
    });

    const scenario = ScenarioFileSchema.parse({
      name: "Unsafe Flow",
      steps: [{ action: "invoke", target: { testId: "del-btn" } }],
    });

    const res = await runScenario({
      adapter,
      target: makeDefaultTarget(),
      scenario,
    });

    expect(dispatched).toBe(false);
    expect(res.status).toBe("FAILED");
    expect(res.steps[0]?.status).toBe("BLOCKED");
    expect(res.steps[0]?.reason).toContain("delete");
  });
});
