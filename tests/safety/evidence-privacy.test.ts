import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { EvidenceStore } from "../../src/evidence/store.js";
import { MACOS_AX_CAPABILITIES } from "../../src/adapters/macos/capabilities.js";
import { JAVA_MACOS_AX_CAPABILITIES, JAVA_WINDOWS_JAB_CAPABILITIES } from "../../src/adapters/java/capabilities.js";
import { WindowsUiaAdapter } from "../../src/adapters/windows/uia.js";
import { resolveScreenshotMasks } from "../../src/adapters/web/screenshot-masks.js";
import type { Page } from "../../src/adapters/web/cdp/types.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

it("keeps submitted values and raw request bodies out of evidence files", async () => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), "dpcrawl-private-evidence-"));
  const secret = "UnlabeledFixtureSecret763";
  const headerSecret = "HeaderFixtureValue922";
  const store = new EvidenceStore({ runId: "private-run", outputDir, captureRequestBodies: true });
  try {
    await store.initialize();
    store.registerSensitiveValues([secret]);
    await store.writeConsoleMessage({ messageId: "console-1", runId: "private-run", targetId: "fixture",
      type: "log", text: `Console says ${secret}`, timestamp: new Date().toISOString(), monotonicTimestamp: 1 });
    await store.writeNetworkRequest({ requestId: "request-1", runId: "private-run", targetId: "fixture",
      request: { url: "http://localhost:5173/login", method: "POST", resourceType: "Fetch", headers: { "X-Secret-Value": headerSecret },
        postData: `opaque=${secret}`, timestamp: new Date().toISOString(), monotonicTimestamp: 2 } });
    await store.finalize(makeDefaultTarget(), "fixture-config", [], "1.0.0", "0.1.0");

    const evidenceDir = path.join(outputDir, "private-run", "evidence");
    const consoleLog = await readFile(path.join(evidenceDir, "console-messages.jsonl"), "utf8");
    const networkLog = await readFile(path.join(evidenceDir, "network-requests.jsonl"), "utf8");
    const requestBody = await readFile(path.join(evidenceDir, "network", "bodies", "request-request-1.json"), "utf8");
    expect(consoleLog).toContain("[REDACTED]");
    expect(requestBody).toContain('"redacted":true');
    expect(consoleLog + networkLog + requestBody).not.toContain(secret);
    expect(networkLog).not.toContain(headerSecret);
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});

it("marks unmasked native capture unsupported and validates renderer masks before capture", async () => {
  expect(MACOS_AX_CAPABILITIES.screenshots).toBe(false);
  expect(JAVA_MACOS_AX_CAPABILITIES.screenshots).toBe(false);
  expect(JAVA_WINDOWS_JAB_CAPABILITIES.screenshots).toBe(false);
  expect(new WindowsUiaAdapter().info.capabilities.screenshots).toBe(false);

  const page = {
    evaluate: async (_script: string, selectors: string[]) => selectors.map((selector) =>
      selector === "invalid[" ? null : selector === 'input[type="password"]' ? 1 : 0),
    locator: (selector: string) => ({ count: async () => selector === 'input[type="password"]' ? 1 : 0 }),
  } as unknown as Page;
  const masks = await resolveScreenshotMasks(page);
  expect(masks.selectors).toContain('input[type="password"]');
  await expect(resolveScreenshotMasks(page, ["invalid["])).rejects.toThrow("capture blocked");
});
