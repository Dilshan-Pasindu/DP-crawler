# Phase 4 Electron and Tauri Validation Report

**Date:** 2026-11-30  
**Workstation:** macOS 26.7.3 (`arm64`), Node.js `v24.15.0`, Isolated Electron `35.0.0`

> Status definitions: `PROVEN`, `PARTIALLY_PROVEN`, `UNPROVEN`, `UNAVAILABLE`, `BLOCKED_ENVIRONMENT`.  
> No unverified runtime target or experimental inspection mechanism is reported as supported.

---

## 1. Validation Status Matrix

| Technology / Capability | Status | Evidence | Limitations / Remaining Gate |
|---|---|---|---|
| **Electron 35 Renderer CDP (`src/adapters/electron/cdp.ts`)** | `PROVEN` | `tests/integration/electron.integration.test.ts` attached `ElectronCdpAdapter` externally to `fixtures/electron/` (`electron@35.0.0`) via `cdpEndpoint`, discovered controls, clicked safe controls, drove HTML `<dialog>`, handled child popup windows, blocked destructive controls, and handled mid-action CDP disconnection cleanly. | Renderer DOM & HTML `<dialog>`/modals only; CDP lower-fidelity limitations apply. |
| **Electron IPC & Native Limitation Reporting (`src/adapters/electron/capabilities.ts`)** | `PROVEN` | `tests/integration/electron.integration.test.ts` & `tests/safety/electron-tauri-safety.test.ts` verified `ipcRenderer.invoke()` bypasses HTTP guards and `SafetyCoverageReport` reports `electron-ipc-guard`, `native-application-menus`, `native-os-dialogs`, and `native-file-pickers` as `UNAVAILABLE`. | Native menus/dialogs require Phase 5 macOS `AXUIElement` / Phase 3 Windows UIA integration. |
| **Electron Native OS Menus, Dialogs & File Pickers** | `UNAVAILABLE` | Explicitly excluded from CDP renderer adapter (`ELECTRON_UNAVAILABLE_CAPABILITIES`). | Deferred to Phase 5 (macOS `AXUIElement`) & Windows UIA bridge. |
| **Tauri macOS Target Detection & Capability Reporting (`src/adapters/tauri/macos-webview.ts`)** | `PARTIALLY_PROVEN` | `tests/contract/tauri.contract.test.ts` inspected compiled `fixtures/tauri/.build/TauriMacosFixture.app` (`com.dpcrawler.tauri.macosfixture`), confirmed `WebKit.framework` linkage via `otool -L`, and reported external CDP `UNAVAILABLE` (`RunBlockedError`). | External DOM inspection via `WKWebView` is `UNAVAILABLE`; Web Inspector remains experimental/non-production; AXUIElement shell inspection belongs to Phase 5. |
| **Tauri Windows WebView2 Contracts & Fixture Build (`src/adapters/tauri/windows-webview.ts`)** | `UNPROVEN` | Endpoint validation, safety protections (`tauri-rust-invoke-bridge-guard` unavailable), and `fixtures/tauri/windows-webview2/TauriWebView2Fixture.csproj` staged in `ci-windows.yml` / `ci-windows-interactive.yml`. | Live WebView2 runtime detection, debugging attachment, and renderer crawling require execution on Windows. |

---

## 2. Architecture & Safety Notes

1. **Isolated Electron Fixture:** `electron@35.0.0` lives solely in `fixtures/electron/package.json` (`devDependencies`), keeping root production dependencies minimal and `ElectronCdpAdapter` decoupled via external `cdpEndpoint`.
2. **Renderer Modals vs. Native OS Dialogs:** HTML `<dialog>` and in-DOM modals are supported via CDP when tests pass; OS `dialog.showMessageBox`, native menus, and file pickers remain `UNAVAILABLE`.
3. **No Shared Brain Changes:** All Electron and Tauri reporting runs through the unmodified Phase 1 shared brain (`src/brain/`) and passes architecture boundary checks (`tests/architecture/boundaries.test.ts`).
