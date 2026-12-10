import path from "node:path";
import { describe, expect, it } from "vitest";
import { getTauriSafetyProtections } from "../../src/adapters/tauri/capabilities.js";
import { TauriWebViewAdapter } from "../../src/adapters/tauri/tauri-adapter.js";
import {
  detectWindowsWebView2Runtime,
  validateWebView2DebugEndpoint,
} from "../../src/adapters/tauri/windows-webview.js";
import { RunBlockedError } from "../../src/model/index.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

describe("Phase 4 Tauri Adapter Contracts & Capability Reporting", () => {
  it("reports Windows WebView2 as UNPROVEN/unavailable on non-Windows hosts and validates endpoints", async () => {
    const adapter = new TauriWebViewAdapter();
    const target = makeDefaultTarget({
      id: "tauri-win",
      platform: "windows",
      adapter: "tauri-webview",
      entryPoint: "C:\\Fixtures\\TauriWebView2Fixture.exe",
      cdpEndpoint: "http://127.0.0.1:9333",
    });

    const probe = await adapter.probeTarget(target);
    if (process.platform !== "win32") {
      expect(probe.status).toBe("UNPROVEN");
      expect(probe.runtimeDetected).toBe(false);
      expect(detectWindowsWebView2Runtime().installed).toBe(false);
    }

    const validCheck = validateWebView2DebugEndpoint(target);
    expect(validCheck.valid).toBe(true);
    expect(validCheck.debuggingEnabled).toBe(true);

    const missingDebugCheck = validateWebView2DebugEndpoint(
      makeDefaultTarget({ platform: "windows", adapter: "tauri-webview" }),
    );
    expect(missingDebugCheck.valid).toBe(false);
    expect(missingDebugCheck.debuggingEnabled).toBe(false);

    const winProtections = getTauriSafetyProtections("windows");
    expect(
      winProtections.some((p) => p.name === "tauri-rust-invoke-bridge-guard" && !p.active),
    ).toBe(true);
  });

  if (process.platform === "darwin") {
    it("identifies the macOS WKWebView fixture and reports native fallback availability honestly", async () => {
      const appPath = path.resolve(
        process.cwd(),
        "fixtures/tauri/.build/TauriMacosFixture.app",
      );
      const adapter = new TauriWebViewAdapter();
      const target = makeDefaultTarget({
        id: "tauri-macos-fixture",
        platform: "macos",
        adapter: "tauri-webview",
        entryPoint: appPath,
      });

      const probe = await adapter.probeTarget(target);
      expect(probe.runtimeKind).toBe("wkwebview");
      expect(probe.appIdentified).toBe(true);
      expect(probe.appIdentifier).toBe("com.dpcrawler.tauri.macosfixture");
      expect(probe.runtimeDetected).toBe(true);
      expect(probe.cdpAvailable).toBe(false);
      expect(probe.status).toBe("PARTIALLY_PROVEN");

      const avail = await adapter.checkAvailability(target);
      expect(avail.details.some((d) => d.includes("WKWebView"))).toBe(true);
      expect(avail.details.some((d) => d.includes("native AXUIElement controls only"))).toBe(true);
      if (!avail.available) {
        await expect(adapter.openSession(target)).rejects.toBeInstanceOf(RunBlockedError);
      }
    });
  }
});
