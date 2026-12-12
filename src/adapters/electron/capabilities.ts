import type { AdapterCapabilities, SafetyProtection } from "../../model/index.js";

/**
 * Capability matrix for Phase 4 ElectronCdpAdapter.
 * Covers Chromium renderer DOM discovery and interaction only.
 */
export const ELECTRON_CDP_CAPABILITIES: AdapterCapabilities = {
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

export interface UnavailableElectronCapability {
  readonly name: string;
  readonly status: "UNAVAILABLE";
  readonly reason: string;
}

/**
 * Native OS and main-process surfaces outside Chromium DevTools Protocol renderer inspection.
 */
export const ELECTRON_UNAVAILABLE_CAPABILITIES: readonly UnavailableElectronCapability[] = [
  {
    name: "native-application-menus",
    status: "UNAVAILABLE",
    reason: "Native OS menus require Phase 5 macOS AXUIElement or Phase 3 Windows UIA integration",
  },
  {
    name: "native-os-dialogs",
    status: "UNAVAILABLE",
    reason: "Native OS dialogs (e.g. dialog.showMessageBox) are outside CDP renderer DOM inspection",
  },
  {
    name: "native-file-pickers",
    status: "UNAVAILABLE",
    reason: "Native OS file pickers are outside CDP and intentionally blocked by Safety Invariant 2.1.9",
  },
  {
    name: "native-os-controls",
    status: "UNAVAILABLE",
    reason: "OS shell controls outside renderer require a native accessibility adapter",
  },
  {
    name: "electron-ipc-guard",
    status: "UNAVAILABLE",
    reason: "Electron ipcRenderer/main-process IPC bypasses Playwright browser HTTP routing",
  },
];

export const ELECTRON_CDP_LIMITATIONS: readonly string[] = [
  "CDP inspects renderer DOM and HTML <dialog>/React modals only; native OS menus, dialogs, and file pickers are UNAVAILABLE.",
  "Electron main-process IPC (ipcRenderer) is NOT intercepted by browser HTTP network guards.",
  "CDP attachment has lower fidelity than Playwright's direct browser launch protocol.",
];

/**
 * Builds the explicit SafetyCoverageReport protections for an Electron CDP session.
 */
export function getElectronSafetyProtections(): readonly SafetyProtection[] {
  return [
    { name: "http-interception", active: true, required: true },
    { name: "websocket-connection-guard", active: true, required: true },
    {
      name: "electron-ipc-guard",
      active: false,
      required: false,
      reason: "UNAVAILABLE: Electron main-process IPC bypasses HTTP interception",
    },
    {
      name: "native-application-menus",
      active: false,
      required: false,
      reason: "UNAVAILABLE: requires native OS accessibility adapter (Phase 3/5)",
    },
    {
      name: "native-os-dialogs",
      active: false,
      required: false,
      reason: "UNAVAILABLE: native OS dialogs are outside CDP renderer scope",
    },
    {
      name: "native-file-pickers",
      active: false,
      required: false,
      reason: "UNAVAILABLE: native file pickers cannot be inspected or operated via CDP",
    },
  ];
}
