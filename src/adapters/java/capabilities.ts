import type { AdapterCapabilities, Platform, SafetyProtection } from "../../model/index.js";

export const JAVA_MACOS_AX_CAPABILITIES: AdapterCapabilities = {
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

export const JAVA_WINDOWS_JAB_CAPABILITIES: AdapterCapabilities = {
  discovery: true,
  invoke: true,
  setValue: true,
  toggle: true,
  select: true,
  expand: false,
  collapse: false,
  focus: true,
  keyboard: false,
  pointer: false,
  scrolling: false,
  screenshots: false,
  accessibilityEvents: true,
  networkObservation: false,
  processMonitoring: true,
  stateRestore: false,
  fillForm: false,
};

export const JAVA_DESKTOP_LIMITATIONS: readonly string[] = [
  "Native Java screenshots are unsupported until sensitive-region masking is verified; raw desktop pixels are not captured.",
  "macOS Swing inspection delegates to AXUIElement and requires TCC Accessibility trust (AXIsProcessTrusted() == true).",
  "JavaFX support requires explicit OpenJFX modules (--module-path / javafx.controls); Temurin JDK 21 LTS alone leaves JavaFX UNPROVEN.",
  "Windows Java Access Bridge requires Windows OS, unlocked desktop session, and enabled WindowsAccessBridge-64.dll (jabswitch -enable).",
  "Browser HTTP/WebSocket interception is UNAVAILABLE for native Java desktop applications.",
];

export function getJavaSafetyProtections(params: {
  readonly platform: Platform;
  readonly accessibilityReady: boolean;
  readonly toolkit?: "swing" | "javafx";
  readonly javafxReady?: boolean;
}): readonly SafetyProtection[] {
  const { platform, accessibilityReady, toolkit, javafxReady } = params;
  const protections: SafetyProtection[] = [];

  if (platform === "java-macos") {
    protections.push({
      name: "macos-tcc-accessibility",
      active: accessibilityReady,
      required: true,
      ...(accessibilityReady
        ? {}
        : { reason: "Accessibility permission not granted (AXIsProcessTrusted() == false)" }),
    });
    protections.push({ name: "macos-file-picker-guard", active: true, required: true });
  } else {
    protections.push({
      name: "windows-java-access-bridge",
      active: accessibilityReady,
      required: true,
      ...(accessibilityReady
        ? {}
        : { reason: "Windows Java Access Bridge or interactive desktop unavailable" }),
    });
  }

  protections.push({ name: "desktop-process-scoping", active: true, required: true });
  protections.push({ name: "target-window-scoping", active: true, required: true });

  if (toolkit === "javafx") {
    protections.push({
      name: "javafx-openjfx-runtime",
      active: javafxReady === true,
      required: false,
      ...(javafxReady === true
        ? {}
        : { reason: "UNPROVEN: OpenJFX modules not verified on configured JDK" }),
    });
  }

  protections.push({
    name: "http-interception",
    active: false,
    required: false,
    reason: "UNAVAILABLE: browser network guard does not apply to desktop JVM UI operations",
  });

  return protections;
}
