import type { AdapterCapabilities, Platform, SafetyProtection } from "../../model/index.js";

/**
 * Capabilities when attaching to a Windows WebView2 Tauri renderer with debugging enabled.
 * Native shell controls and Rust bridge IPC remain outside WebView2 CDP scope.
 */
export const TAURI_WINDOWS_WEBVIEW2_CAPABILITIES: AdapterCapabilities = {
  discovery: true,
  invoke: true,
  setValue: true,
  toggle: true,
  select: true,
  expand: true,
  collapse: true,
  focus: true,
  keyboard: true,
  pointer: true,
  scrolling: true,
  screenshots: true,
  accessibilityEvents: false,
  networkObservation: true,
  processMonitoring: false,
  stateRestore: false,
  fillForm: false,
};

/**
 * Renderer capabilities before a session opens. A verified native fallback
 * reports its actual AXUIElement capabilities on the opened session instead.
 */
export const TAURI_MACOS_WKWEBVIEW_CAPABILITIES: AdapterCapabilities = {
  discovery: false,
  invoke: false,
  setValue: false,
  toggle: false,
  select: false,
  expand: false,
  collapse: false,
  focus: false,
  keyboard: false,
  pointer: false,
  scrolling: false,
  screenshots: false,
  accessibilityEvents: false,
  networkObservation: false,
  processMonitoring: false,
  stateRestore: false,
  fillForm: false,
};

export function getCapabilitiesForTauriPlatform(platform: Platform): AdapterCapabilities {
  return platform === "windows"
    ? TAURI_WINDOWS_WEBVIEW2_CAPABILITIES
    : TAURI_MACOS_WKWEBVIEW_CAPABILITIES;
}

export function getTauriSafetyProtections(platform: Platform, nativeAxActive = false): readonly SafetyProtection[] {
  if (platform === "windows") {
    return [
      { name: "http-interception", active: true, required: true },
      { name: "websocket-connection-guard", active: true, required: true },
      {
        name: "tauri-rust-invoke-bridge-guard",
        active: false,
        required: false,
        reason: "UNAVAILABLE: Tauri invoke() Rust bridge operations bypass browser HTTP interception",
      },
      {
        name: "native-os-shell-controls",
        active: false,
        required: false,
        reason: "UNAVAILABLE: native Tauri window/menu shell requires Windows UIA adapter",
      },
    ];
  }

  return [
    {
      name: "wkwebview-external-cdp",
      active: false,
      required: false,
      reason: "UNAVAILABLE: macOS WKWebView does not expose standard external CDP attachment",
    },
    {
      name: "macos-axuielement-shell",
      active: nativeAxActive,
      required: false,
      ...(!nativeAxActive ? { reason: "UNAVAILABLE: no verified native macOS AXUIElement session is attached" } : {}),
    },
    {
      name: "tauri-rust-invoke-bridge-guard",
      active: false,
      required: false,
      reason: "UNAVAILABLE: Tauri invoke() Rust bridge bypasses HTTP interception",
    },
  ];
}
