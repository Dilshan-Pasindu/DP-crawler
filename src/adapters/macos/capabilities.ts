import type { AdapterCapabilities, SafetyProtection } from "../../model/index.js";

/**
 * Default capability matrix for macOS native AXUIElement adapter.
 * Browser HTTP/WebSocket interception is unavailable for native desktop actions.
 */
export const MACOS_AX_CAPABILITIES: AdapterCapabilities = {
  discovery: true,
  invoke: true,
  setValue: true,
  toggle: true,
  select: true,
  expand: true,
  collapse: true,
  focus: true,
  keyboard: false,
  pointer: false,
  scrolling: true,
  screenshots: false,
  accessibilityEvents: true,
  networkObservation: false,
  processMonitoring: true,
  stateRestore: false,
  fillForm: false,
};

export const MACOS_AX_LIMITATIONS: readonly string[] = [
  "Native macOS AXUIElement requires Accessibility permission (AXIsProcessTrusted() == true) and an unlocked interactive WindowServer session.",
  "Native screenshots are unsupported until the helper can verify sensitive-region masking; raw desktop pixels are not captured.",
  "Browser HTTP/WebSocket interception is UNAVAILABLE for native AppKit operations.",
];

export function getMacosSafetyProtections(tccTrusted: boolean): readonly SafetyProtection[] {
  return [
    {
      name: "macos-tcc-accessibility",
      active: tccTrusted,
      required: true,
      ...(tccTrusted
        ? {}
        : { reason: "Accessibility permission not granted (AXIsProcessTrusted() == false)" }),
    },
    { name: "desktop-process-scoping", active: true, required: true },
    { name: "target-window-scoping", active: true, required: true },
    { name: "macos-file-picker-guard", active: true, required: true },
    {
      name: "http-interception",
      active: false,
      required: false,
      reason: "UNAVAILABLE: browser network guard does not apply to native macOS AXUIElement operations",
    },
  ];
}
