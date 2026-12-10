import { describe, expect, it } from "vitest";
import { buildTargetDescriptor, CrawlJobManager } from "../../src/dashboard/server/crawl-manager.js";
import { CrawlPresetInputSchema, EvaluateUrlSafetySchema } from "../../src/dashboard/shared/schemas.js";
import { evaluateHttpRequestSafety } from "../../src/adapters/web/network-guard.js";
import { evaluateSafety } from "../../src/brain/safety.js";
import type { CrawlPresetConfig } from "../../src/dashboard/shared/types.js";
import { makeMockNode, MockAdapter } from "../helpers/mock-adapter.js";

function preset(): CrawlPresetConfig {
  return { ...CrawlPresetInputSchema.parse({
    name: "Policy regression", target: { platform: "web", adapter: "cdp", entryPoint: "http://127.0.0.1:3000/login" },
    scope: {}, capture: {}, safety: { testEnvironmentConfirmed: true },
  }), id: "config", updatedAt: "2026-01-01T00:00:00Z" };
}

function allowedPreset(): CrawlPresetConfig {
  const config = preset();
  return { ...config, safety: { ...config.safety, verificationLevel: "MEDIUM", httpMutationPolicy: "allow",
    allowHttpMutations: [{ method: "POST", endpoint: "/api/auth/login", reason: "Isolated test account" }],
    blockedUrlPatterns: ["/admin"],
  } };
}

const targetFor = (config: CrawlPresetConfig) => buildTargetDescriptor("project", config, "/tmp/dp-policy-test", "run");

describe("Dashboard effective configuration", () => {
  it("keeps restrictive defaults and forwards explicit flat network rules", () => {
    const target = targetFor(allowedPreset());
    expect(target.safety.network.denyEndpoints).toEqual([{ endpoint: "/admin", reason: "Blocked URL pattern" }]);
    expect(target.safety.verificationLevel).toBe("MEDIUM");
    expect(evaluateHttpRequestSafety("http://127.0.0.1:3000/api/auth/login", "POST", target).allowed).toBe(true);
    for (const [url, method] of [
      ["http://127.0.0.1:3000/api/auth/login-extra", "POST"],
      ["http://127.0.0.1:3000/api/auth/login", "DELETE"],
      ["http://127.0.0.1:3000/admin", "GET"],
      ["http://other.example/api/auth/login", "POST"],
    ] as const) expect(evaluateHttpRequestSafety(url, method, target).allowed).toBe(false);
    expect(evaluateHttpRequestSafety("http://127.0.0.1:3000/api/auth/login", "POST", targetFor(preset())).allowed).toBe(false);
  });

  it("requires both verification and mutation permission", () => {
    const config = allowedPreset();
    for (const verificationLevel of ["NONE", "LOW"] as const) {
      expect(evaluateHttpRequestSafety("http://127.0.0.1:3000/api/auth/login", "POST", targetFor({ ...config, safety: { ...config.safety, verificationLevel } })).allowed).toBe(false);
    }
    const target = targetFor(config);
    expect(evaluateHttpRequestSafety("http://127.0.0.1:3000/api/auth/login", "POST", { ...target, safety: { ...target.safety, allowMutationsOnVerifiedEnv: false } }).allowed).toBe(false);
    expect(evaluateHttpRequestSafety("http://127.0.0.1:3000/api/auth/login", "POST", targetFor({ ...config, safety: { ...config.safety, httpMutationPolicy: "block" } })).allowed).toBe(false);
  });

  it("uses the same policy in the safety preview and the execution target", () => {
    const config = allowedPreset();
    const preview = EvaluateUrlSafetySchema.parse({ ...config.safety, entryPoint: config.target.entryPoint, url: "http://127.0.0.1:3000/api/auth/login", method: "POST" });
    // evaluateUrl is pure and does not depend on manager services.
    const result = CrawlJobManager.prototype.evaluateUrl(preview);
    expect(result).toEqual(evaluateHttpRequestSafety(preview.url, preview.method, targetFor(config)));
  });

  it.each([
    ["electron", "electron-cdp", "darwin", "macos"],
    ["electron", "electron-cdp", "win32", "windows"],
    ["electron", "electron-cdp", "linux", "web"],
    ["tauri", "tauri-webview", "darwin", "macos"],
    ["tauri", "tauri-webview", "win32", "windows"],
    ["java", "java-access-bridge", "darwin", "java-macos"],
    ["java", "java-access-bridge", "win32", "java-windows"],
  ] as const)("maps %s on %s/%s to a core platform", (platform, adapter, host, expected) => {
    const config = preset();
    expect(buildTargetDescriptor("project", { ...config, target: { ...config.target, platform, adapter } }, "/tmp/dp-policy-test", "run", host).platform).toBe(expected);
  });

  it("rejects mismatched adapters and unsupported Java hosts explicitly", () => {
    const config = preset();
    expect(() => targetFor({ ...config, target: { ...config.target, adapter: "macos-ax" } })).toThrow("requires adapter");
    expect(() => buildTargetDescriptor("p", { ...config, target: { ...config.target, platform: "java", adapter: "java-access-bridge" } }, "/tmp", "r", "linux")).toThrow("not supported on host linux");
  });

  it("forwards an explicit native fallback identity without inventing one", () => {
    const config = preset();
    const electron = { ...config, target: { platform: "electron" as const, adapter: "electron-cdp" as const,
      entryPoint: "/Applications/Fixture.app", processIdentity: "com.example.fixture" } };
    expect(buildTargetDescriptor("p", electron, "/tmp", "r", "darwin").processIdentity).toBe("com.example.fixture");
    expect(targetFor(config).processIdentity).toBeUndefined();
    expect(CrawlPresetInputSchema.parse({ ...electron, target: { ...electron.target, processIdentity: " " } }).target.processIdentity).toBeUndefined();
  });

  it("preserves auth references and rejects missing credentials configuration without storing values", () => {
    const config = preset();
    const auth = { mode: "replay" as const, storageStatePath: "auth/state.json", sessionStoragePath: "auth/session.json", expectedAuthenticatedSelector: "#account" };
    expect(targetFor({ ...config, auth }).auth).toEqual(auth);
    expect(CrawlPresetInputSchema.safeParse({ ...config, auth: { mode: "api-token" } }).success).toBe(false);
    expect(CrawlPresetInputSchema.safeParse({ ...config, safety: { ...config.safety, allowHttpMutations: [{ method: "POST", endpoint: "/*", reason: "Unsafe broad rule" }] } }).success).toBe(false);
  });

  it("forwards validated expected workflow results to the crawler target", () => {
    const config = preset();
    const criterion = { actionKey: "el_0123456789abcdef", expectedPath: "/dashboard", expectedVisibleTestId: "dashboard-home" };
    const parsed = CrawlPresetInputSchema.parse({ ...config, successCriteria: [criterion] });
    expect(targetFor({ ...config, ...parsed }).successCriteria).toEqual([criterion]);
    expect(CrawlPresetInputSchema.safeParse({ ...config, successCriteria: [criterion, criterion] }).success).toBe(false);
  });

  it("forwards an explicit visual baseline to screenshot comparison", () => {
    const config = preset();
    const parsed = CrawlPresetInputSchema.parse({
      ...config, capture: { ...config.capture, visualBaselinePath: "/tmp/reviewed-initial.png" },
    });
    expect(targetFor({ ...config, ...parsed }).evidence?.visualBaselinePath).toBe("/tmp/reviewed-initial.png");
  });

  it("forwards bounded Level 2 settings without storing a credential value", () => {
    const config = preset();
    const parsed = CrawlPresetInputSchema.parse({ ...config, capture: { ...config.capture,
      level2Analysis: true, level2Provider: "openai-compatible", level2Model: "test-model",
      level2Endpoint: "https://example.test/v1/chat/completions", level2ApiKeyEnvVar: "TEST_LLM_KEY",
      level2MaxEvidenceBytes: 4096, level2TimeoutSeconds: 12,
    } });
    expect(targetFor({ ...config, ...parsed }).evidence?.analysis?.level2).toMatchObject({
      enabled: true, provider: "openai-compatible", model: "test-model",
      endpoint: "https://example.test/v1/chat/completions", apiKeyEnvVar: "TEST_LLM_KEY",
      maxEvidenceBytes: 4096, timeoutSeconds: 12,
    });
    expect(CrawlPresetInputSchema.safeParse({ ...config, capture: { ...config.capture,
      level2MaxEvidenceBytes: 1,
    } }).success).toBe(false);
  });

  it("accepts OpenRouter free routing and rejects billable model IDs and custom endpoints", () => {
    const config = preset();
    const capture = { ...config.capture, level2Analysis: true, level2Provider: "openrouter-free",
      level2Model: "openrouter/free", level2ApiKeyEnvVar: "OPENROUTER_API_KEY" };
    const parsed = CrawlPresetInputSchema.parse({ ...config, capture });
    expect(targetFor({ ...config, ...parsed }).evidence?.analysis?.level2).toMatchObject({
      provider: "openrouter-free", model: "openrouter/free", apiKeyEnvVar: "OPENROUTER_API_KEY",
    });
    expect(CrawlPresetInputSchema.parse({ ...config, capture: { ...capture, level2Model: undefined } }).capture.level2Model).toBe("openrouter/free");
    expect(CrawlPresetInputSchema.safeParse({ ...config, capture: { ...capture, level2Model: "openai/gpt-4o" } }).success).toBe(false);
    expect(CrawlPresetInputSchema.safeParse({ ...config, capture: { ...capture,
      level2Endpoint: "https://other.example/v1/chat/completions" } }).success).toBe(false);
    expect(CrawlPresetInputSchema.safeParse({ ...config, capture: { ...capture,
      level2ApiKeyEnvVar: "UNRELATED_SECRET" } }).success).toBe(false);
  });

  it("honors external-navigation and automatic-form settings without overriding human gates", () => {
    const config = preset();
    const target = targetFor({ ...config, safety: { ...config.safety, allowedOrigins: ["http://127.0.0.1:3000", "http://other.example"] } });
    const capabilities = new MockAdapter({ scenario: { nodesByLocation: {}, initialLocation: "/" } }).info.capabilities;
    const node = makeMockNode({ role: "link", context: "/", name: "Open account", destination: "http://other.example/account" });
    expect(evaluateSafety({ target, node, action: { type: "invoke" }, capabilities }).allowed).toBe(false);
    const form = { ...makeMockNode({ role: "button", context: "/", name: "Submit" }), inputType: "submit" };
    expect(evaluateSafety({ target, node: form, action: { type: "invoke" }, capabilities }).allowed).toBe(false);
    expect(evaluateSafety({ target, node: form, action: { type: "invoke" }, capabilities, humanAuthorizedInput: true }).allowed).toBe(true);
  });
});
