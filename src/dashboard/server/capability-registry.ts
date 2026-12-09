import { createDefaultRegistry, type AdapterRegistry } from "../../adapters/registry.js";
import type { AdapterCapabilityMatrixEntry, AdapterKind, CapabilityStatus, PlatformKind } from "../shared/types.js";

const VERIFIED_AT = "2026-12-02T09:00:00.000Z";

function status(
  state: CapabilityStatus["state"],
  reason: string | null = null,
  verifiedAt?: string
): CapabilityStatus {
  return {
    state,
    reason,
    ...(state === "supported" && verifiedAt ? { verifiedAt } : {}),
  };
}

export async function buildCapabilityMatrix(
  registry: AdapterRegistry = createDefaultRegistry()
): Promise<AdapterCapabilityMatrixEntry[]> {
  const entries: AdapterCapabilityMatrixEntry[] = [];
  const hasLlmKey = Boolean(process.env.OPENAI_API_KEY || process.env.DP_CRAWLER_LLM_API_KEY);

  for (const kind of registry.listKinds()) {
    const adapter = registry.get(kind);
    if (!adapter) continue;

    let availableOnHost = false;
    let availabilityDetails: string[] = [];
    try {
      const check = await adapter.checkAvailability({
        id: `cap-${kind}`,
        platform: adapter.info.platform,
        adapter: kind,
        entryPoint: adapter.info.platform === "web" ? "http://localhost:0" : "",
        safety: { confirmRemote: false, allowDestructive: false, allowedOrigins: [] },
      } as any);
      availableOnHost = check.available;
      availabilityDetails = [...check.details];
    } catch (err) {
      availableOnHost = false;
      availabilityDetails = [err instanceof Error ? err.message : String(err)];
    }

    if (kind === "mock") continue;
    const platform = adapter.info.platform as PlatformKind;
    const matrix = buildCapabilitiesForAdapter(kind as AdapterKind, adapter.info.capabilities, hasLlmKey);

    entries.push({
      adapter: kind as AdapterKind,
      platform,
      availableOnHost,
      availabilityDetails,
      capabilities: matrix,
    });
  }

  return entries;
}

function buildCapabilitiesForAdapter(
  kind: AdapterKind,
  caps: {
    readonly discovery: boolean;
    readonly screenshots: boolean;
    readonly networkObservation: boolean;
    readonly accessibilityEvents: boolean;
    readonly stateRestore: boolean;
  },
  hasLlmKey: boolean
): AdapterCapabilityMatrixEntry["capabilities"] {
  const level2 = hasLlmKey
    ? status("supported", null, VERIFIED_AT)
    : status(
        "not_verified",
        "External LLM API key (OPENAI_API_KEY / DP_CRAWLER_LLM_API_KEY) not configured; deterministic fallback active."
      );

  const pauseResume = status(
    "unsupported",
    "The underlying runCrawl() loop executes sequentially without mid-crawl pause/resume hooks."
  );
  const cancel = status("supported", null, VERIFIED_AT);
  const level1 = status("supported", null, VERIFIED_AT);

  const interactiveInput = status(
    "supported",
    "Human-in-the-loop gated element handling (login, OTP, CAPTCHA, consent, payment) via WebSocket-driven dashboard modals."
  );

  switch (kind) {
    case "cdp":
      return {
        navigation: status("supported", null, VERIFIED_AT),
        domInspection: status("supported", null, VERIFIED_AT),
        accessibility: status("supported", null, VERIFIED_AT),
        screenshots: status("supported", null, VERIFIED_AT),
        networkMonitoring: status("supported", null, VERIFIED_AT),
        consoleDiagnostics: status("supported", null, VERIFIED_AT),
        runtimeExceptions: status("supported", null, VERIFIED_AT),
        websocketInspection: status(
          "not_verified",
          "WebSocket safety blocking and metadata are verified; frame-by-frame payload inspection is not exposed."
        ),
        stateRestore: status("supported", null, VERIFIED_AT),
        level1Analysis: level1,
        level2Analysis: level2,
        pauseResume,
        cancel,
        interactiveInput,
      };
    case "electron-cdp":
      return {
        navigation: status("supported", null, VERIFIED_AT),
        domInspection: status("supported", null, VERIFIED_AT),
        accessibility: status(
          "unsupported",
          "Electron CDP adapter targets renderer DOM and HTML <dialog>; native OS accessibility tree is not exposed."
        ),
        screenshots: status("supported", null, VERIFIED_AT),
        networkMonitoring: status("supported", null, VERIFIED_AT),
        consoleDiagnostics: status("supported", null, VERIFIED_AT),
        runtimeExceptions: status("supported", null, VERIFIED_AT),
        websocketInspection: status("unsupported", "WebSocket frame inspection is not implemented for Electron CDP."),
        stateRestore: status("unsupported", "External Electron app state restore is not supported."),
        level1Analysis: level1,
        level2Analysis: level2,
        pauseResume,
        cancel,
        interactiveInput,
      };
    case "macos-ax":
      return {
        navigation: status("not_verified", "macOS AXUIElement live window tests are sensitive to host Accessibility trust and parallel GUI focus."),
        domInspection: status("unsupported", "Native macOS AXUIElement adapter inspects AppKit accessibility hierarchy, not web DOM."),
        accessibility: status("not_verified", "Requires host Accessibility permission (AXIsProcessTrusted() == true)."),
        screenshots: status("not_verified", "Requires active macOS Screen Recording / Accessibility permission."),
        networkMonitoring: status("unsupported", "Native AXUIElement adapter does not intercept HTTP network traffic."),
        consoleDiagnostics: status("unsupported", "Process stdout/stderr only; browser console APIs do not apply."),
        runtimeExceptions: status("unsupported", "Process crash detection only; no JS runtime exceptions."),
        websocketInspection: status("unsupported", "Not applicable to native AppKit AXUIElement targets."),
        stateRestore: status("unsupported", "State restore is not supported on macOS AXUIElement."),
        level1Analysis: level1,
        level2Analysis: level2,
        pauseResume,
        cancel,
        interactiveInput: status("unsupported", "Human-in-the-loop gated element handling is not supported on native macOS AXUIElement."),
      };
    case "tauri-webview":
      return {
        navigation: status("unsupported", "Tauri macOS WKWebView exposes outer shell AXUIElement only; inner DOM navigation is not supported."),
        domInspection: status("not_verified", "Windows WebView2 DOM inspection is unverified on macOS; WKWebView inner DOM is unsupported."),
        accessibility: status("not_verified", "Outer shell AXUIElement on macOS only."),
        screenshots: status("not_verified", "Outer shell capture only on macOS."),
        networkMonitoring: status("unsupported", "WKWebView network traffic is not exposed over CDP on macOS."),
        consoleDiagnostics: status("unsupported", "Inner WKWebView console is not exposed."),
        runtimeExceptions: status("unsupported", "Inner WKWebView exceptions are not exposed."),
        websocketInspection: status("unsupported", "Not supported on Tauri WKWebView."),
        stateRestore: status("unsupported", "Not supported on Tauri."),
        level1Analysis: level1,
        level2Analysis: level2,
        pauseResume,
        cancel,
        interactiveInput: status("unsupported", "Human-in-the-loop gated element handling is not supported on Tauri WKWebView."),
      };
    case "windows-uia":
    case "java-access-bridge":
      return {
        navigation: status("not_verified", `Requires a Windows host (${kind} helper binary is unverified on macOS).`),
        domInspection: status("unsupported", "Desktop accessibility tree only; no HTML DOM."),
        accessibility: status(caps.accessibilityEvents ? "not_verified" : "unsupported", "Contract tested only; live Windows helper not verified on macOS."),
        screenshots: status(caps.screenshots ? "not_verified" : "unsupported", "Live Windows capture not verified on macOS."),
        networkMonitoring: status("unsupported", "Desktop UIA/JAB adapters do not intercept network traffic."),
        consoleDiagnostics: status("unsupported", "Not applicable to desktop UIA/JAB targets."),
        runtimeExceptions: status("unsupported", "Not applicable to desktop UIA/JAB targets."),
        websocketInspection: status("unsupported", "Not applicable to desktop UIA/JAB targets."),
        stateRestore: status(caps.stateRestore ? "not_verified" : "unsupported", "Not verified on macOS host."),
        level1Analysis: level1,
        level2Analysis: level2,
        pauseResume,
        cancel,
        interactiveInput: status("unsupported", "Human-in-the-loop gated element handling is not supported on desktop UIA/JAB."),
      };
  }
}
