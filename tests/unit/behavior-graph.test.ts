import { describe, expect, it } from "vitest";
import { runCrawl } from "../../src/brain/crawler.js";
import { makeDefaultTarget, makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

describe("Behavior Graph & Feature-Scoped Crawling", () => {
  it("builds observed BehaviorGraph nodes and edges across state transitions", async () => {
    const openCartNode = makeMockNode({
      role: "button",
      name: "Open Cart",
      context: "http://localhost:5173/",
      elementId: "open-cart",
      supportedActions: ["invoke"],
    });
    const continueNode = makeMockNode({
      role: "button",
      name: "Continue",
      context: "http://localhost:5173/cart",
      elementId: "continue",
      supportedActions: ["invoke"],
    });

    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "http://localhost:5173/",
        nodesByLocation: {
          "http://localhost:5173/": [openCartNode],
          "http://localhost:5173/cart": [continueNode],
        },
        actionHandlers: {
          [openCartNode.key]: () => ({
            attempted: true,
            succeeded: true,
            obscured: false,
            unstable: false,
            nextLocation: "http://localhost:5173/cart",
            signals: [
              {
                kind: "navigation",
                detail: "Navigated to /cart",
                sameOrigin: true,
                inClickedSubtree: false,
              },
            ],
          }),
          [continueNode.key]: () => ({
            attempted: true,
            succeeded: true,
            obscured: false,
            unstable: false,
            signals: [
              {
                kind: "dom-mutation",
                detail: "Cart updated",
                sameOrigin: true,
                inClickedSubtree: true,
              },
            ],
          }),
        },
      },
    });

    const report = await runCrawl({
      adapter,
      target: makeDefaultTarget({
        adapter: "mock",
        entryPoint: "http://localhost:5173/",
        allowedOrigins: ["http://localhost:5173"],
      }),
      profile: "graph-test",
      configHash: "g1",
      limits: {
        maxDepth: 2,
        maxInteractions: 10,
        maxRunMinutes: 1,
        maxElementRetries: 0,
        maxRediscoveryPerState: 2,
      },
      confirmationMode: "off",
    });

    expect(report.behaviorGraph).toBeDefined();
    expect(report.behaviorGraph!.nodes.length).toBeGreaterThanOrEqual(2);
    expect(report.behaviorGraph!.edges.length).toBeGreaterThanOrEqual(1);
    expect(report.behaviorGraph!.edges[0]!.observed).toBe(true);
    expect(report.behaviorGraph!.edges[0]!.elementKey).toBe(openCartNode.key);
  });

  it("restricts queued interactions to featureScope.includePaths and excludes featureScope.excludePaths", async () => {
    const cartNode = makeMockNode({
      role: "button",
      name: "Cart Item",
      context: "http://localhost:5173/cart",
      elementId: "cart",
      supportedActions: ["invoke"],
    });
    const adminNode = makeMockNode({
      role: "button",
      name: "Admin Item",
      context: "http://localhost:5173/admin",
      elementId: "admin",
      supportedActions: ["invoke"],
    });

    const adapter = new MockAdapter({
      scenario: {
        initialLocation: "http://localhost:5173/",
        nodesByLocation: {
          "http://localhost:5173/": [cartNode, adminNode],
        },
      },
    });

    const report = await runCrawl({
      adapter,
      target: makeDefaultTarget({
        adapter: "mock",
        entryPoint: "http://localhost:5173/",
        allowedOrigins: ["http://localhost:5173"],
      }),
      profile: "scoped-test",
      configHash: "s1",
      limits: {
        maxDepth: 1,
        maxInteractions: 10,
        maxRunMinutes: 1,
        maxElementRetries: 0,
        maxRediscoveryPerState: 1,
      },
      confirmationMode: "off",
      featureScope: {
        includePaths: ["/cart"],
        excludePaths: ["/admin"],
        featureLabel: "Cart",
      },
    });

    expect(report.elementOutcomes.some((o) => o.elementKey === cartNode.key)).toBe(true);
    expect(report.elementOutcomes.some((o) => o.elementKey === adminNode.key)).toBe(false);
  });
});
