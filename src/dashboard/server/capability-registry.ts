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
    const matrix = buildCapabilitiesForAdapter(kind as AdapterKind, adapter.info.capabilities);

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
  }
): AdapterCapabilityMatrixEntry["capabilities"] {
  const level2 = status(
    "supported",
    "Post-crawl Level 2 enrichment is supported. Provider credentials and availability are checked on the machine executing the crawl."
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
          "not_verified",
          "Native accessibility is available only through the identity-gated AX/UIA fallback when no CDP endpoint is supplied."
        ),
        screenshots: status("supported", "Renderer CDP only; native fallback disables screenshots until masking is verified.", VERIFIED_AT),
        networkMonitoring: status("supported", "Renderer CDP only; native fallback cannot intercept network traffic.", VERIFIED_AT),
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
      if (process.platform === "win32") return {
        navigation: status("not_verified", "WebView2 CDP can navigate the renderer; UIA fallback can act on accessible native controls only."),
        domInspection: status("not_verified", "Available through WebView2 CDP only; UIA fallback has no DOM access."),
        accessibility: status("not_verified", "UIA fallback requires a matching local executable and process identity."),
        screenshots: status("not_verified", "Available through WebView2 CDP only; UIA fallback disables screenshots."),
        networkMonitoring: status("not_verified", "Available through WebView2 CDP only; UIA fallback cannot intercept network traffic."),
        consoleDiagnostics: status("not_verified", "Available through WebView2 CDP only."),
        runtimeExceptions: status("not_verified", "Available through WebView2 CDP only."),
        websocketInspection: status("unsupported", "WebSocket frame inspection is not implemented for Tauri."),
        stateRestore: status("unsupported", "General Tauri state restoration is not supported."),
        level1Analysis: level1, level2Analysis: level2, pauseResume, cancel,
        interactiveInput: status("unsupported", "Human input gating is not implemented for embedded native fallback."),
      };
      return {
        navigation: status("not_verified", "macOS native fallback can activate accessible shell controls after target identity and Accessibility trust checks; inner WKWebView DOM navigation remains unavailable."),
        domInspection: status("not_verified", "Windows WebView2 DOM inspection is unverified on macOS; WKWebView inner DOM is unsupported."),
        accessibility: status("not_verified", "macOS native AXUIElement fallback requires a verified app identity and Accessibility permission; renderer DOM is not exposed."),
        screenshots: status("unsupported", "macOS native fallback disables screenshots until sensitive-region masking can be verified."),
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
