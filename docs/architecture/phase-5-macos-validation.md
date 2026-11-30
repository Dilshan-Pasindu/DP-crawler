# Phase 5 macOS Native Desktop Validation Report

**Date:** 2026-11-30  
**Workstation:** macOS 26.7.3 (`arm64`), Node.js `v24.15.0`, Apple Swift CLT `6.3.3`

> Status definitions: `PROVEN`, `PARTIALLY_PROVEN`, `UNPROVEN`, `UNAVAILABLE`, `BLOCKED_ENVIRONMENT`.  
> Every status reflects observed runtime execution on macOS.

---

## 1. Validation Status Matrix

| Technology / Capability | Status | Evidence | Limitations / Remaining Gate |
|---|---|---|---|
| **Swift AXUIElement Helper (`native/macos-helper/MacosAxHelper`)** | `PROVEN` | Compiled via `native/macos-helper/build.sh` with Apple SDK; JSON-RPC `1.0.0` stdio transport handles `initialize`, `attachTarget`, `discover`, `resolveNode`, `executeAction`, and `shutdown`. | Requires compiled binary via `build.sh` on macOS host. |
| **macOS TCC Fail-Closed Gating (`AXIsProcessTrusted`)** | `PROVEN` | Verified both in `tests/safety/macos-safety.test.ts` and live inside sandboxed execution (`AXIsProcessTrusted() == false`): adapter fails closed cleanly with `BLOCKED_ENVIRONMENT` / `RUN_BLOCKED`. | Headless macOS CI runners without Accessibility permission must expect `BLOCKED_ENVIRONMENT` for live AX runs. |
| **Live AppKit Control Discovery & Action Dispatch (`src/adapters/macos/ax.ts`)** | `PROVEN` | Executed `tests/integration/macos.integration.test.ts` outside sandbox (`AXIsProcessTrusted() == true`) against `fixtures/macos/.build/MacosNativeFixture.app`: verified `Inspect Status` (`PASS`), `Delete Workspace` (`BLOCKED`), `Enable Logging` toggle (`PASS`), `Notes Input` `setValue` (`PASS`), `Noop Probe` (`DEAD`), `Locked Feature` disabled (`BLOCKED`), `Open Modal Sheet` (`PASS`), and `Close Modal Sheet` (`PASS`), with stdout proving zero blocked dispatches (`NATIVE_DELETED` absent). | State restore (`stateRestore`) is `false` for external macOS applications; `keyboard`/`pointer` synthesis disabled in favor of typed AX attributes/actions. |
| **macOS Process & Foreground Boundary Scoping** | `PROVEN` | `verifyMacosProcessBoundary` validates executable path, `.app` bundle, and `bundleId`; `tests/safety/macos-safety.test.ts` verifies `foregroundProcessMismatch` -> `OBSCURED` and helper crash -> `CRITICAL` `process-crash` finding. | — |
| **File Picker & Browser Network Guard Accounting** | `PROVEN` | `AxEngine.swift` skips `AXOpenPanel` / `AXSavePanel` file pickers; `SafetyCoverageReport` reports `macos-tcc-accessibility`, `desktop-process-scoping`, `target-window-scoping`, `macos-file-picker-guard` active and `http-interception` explicitly `UNAVAILABLE`. | Native AppKit apps do not pass through browser HTTP route guards. |
| **Tauri macOS Outer Shell AX Inspection** | `PARTIALLY_PROVEN` | Verified live against `fixtures/tauri/.build/TauriMacosFixture.app`: discovers outer `NSWindow` shell while not synthesizing or claiming inner `WKWebView` DOM controls (`Inspect Shell` absent). | Inner `WKWebView` DOM remains opaque to standard `AXUIElement` and external CDP (`UNAVAILABLE`). |
| **Screen Recording Capture (`CGPreflightScreenCaptureAccess`)** | `PARTIALLY_PROVEN` | Pre-flight avoids triggering TCC permission prompts during crawls; returns `null` cleanly when Screen Recording access is ungranted. | Pixel evidence screenshots require manual macOS Screen Recording grant. |

---

## 2. CI & Security Notes

- **CI Staging:** `.github/workflows/ci-macos.yml` compiles `MacosAxHelper`, `MacosNativeFixture.app`, and `TauriMacosFixture.app` on `macos-latest`, builds TypeScript, and runs `macos.contract.test.ts`, `tauri.contract.test.ts`, `macos-safety.test.ts`, `macos.integration.test.ts`, and `boundaries.test.ts`.
- **Architecture Isolation:** Shared `src/brain/` and `src/model/` remain untouched and contain zero macOS/Swift imports (`tests/architecture/boundaries.test.ts`).
