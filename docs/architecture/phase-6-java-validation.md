# Phase 6 Java Desktop Validation Report

**Date:** 2026-11-30  
**Workstation:** macOS 26.7.3 (`arm64`), Node.js `v24.15.0`, Eclipse Temurin JDK `21.0.13.1+2-LTS`

> Status definitions: `PROVEN`, `PARTIALLY_PROVEN`, `UNPROVEN`, `UNAVAILABLE`, `BLOCKED_ENVIRONMENT`.  
> Compilation, mocks, or contract suites do not mark Windows JAB or unprovisioned JavaFX as `PROVEN`.

---

## 1. Validation Status Matrix

| Technology / Capability | Status | Evidence | Limitations / Remaining Gate |
|---|---|---|---|
| **Java Swing on macOS (`java-macos` via `AXUIElement`)** | `PROVEN` | `tests/integration/java.integration.test.ts` compiled `fixtures/java/SwingFixture.java` on Temurin 21, launched the live JVM, attached via `JavaAccessBridgeAdapter` -> `MacosAxAdapter`, verified `Inspect Status` (`PASS`), `Delete Records` (`BLOCKED`), `Enable Audit` (`PASS`), `Remarks Input` `setValue` (`PASS`), `Noop Button` (`DEAD`), `Disabled Feature` (`BLOCKED`), `Open Summary Dialog` (`PASS`), and `Confirm Summary` (`PASS`), with stdout proving zero blocked calls. | Requires macOS TCC Accessibility trust (`AXIsProcessTrusted() == true`); fails closed (`BLOCKED_ENVIRONMENT`) when untrusted. |
| **JavaFX (`javafx` on Temurin 21 LTS)** | `UNPROVEN` | `probeJavaFxAvailability()` verified `javafx.controls` is absent from Temurin 21 and fails closed (`UNPROVEN_JAVAFX_RUNTIME` / `RUN_BLOCKED`) in `tests/safety/java-safety.test.ts`. `fixtures/java/JavaFxFixture.java` is staged for OpenJFX-provisioned environments. | Requires OpenJFX (`--module-path`) runtime validation. |
| **Windows Java Access Bridge (`java-windows`, `native/java-jab-helper/`)** | `UNPROVEN` | Implemented `.NET 8` P/Invoke helper (`JavaJabHelper.csproj`, `JabNative.cs`, `JabEngine.cs`, `Program.cs`), TypeScript `JavaAccessBridgeAdapter`, contract tests (`tests/contract/java.contract.test.ts`), safety tests (`tests/safety/java-safety.test.ts`), and Windows CI build steps. | Requires Windows CI compilation and interactive Windows desktop validation with `WindowsAccessBridge-64.dll` (`jabswitch -enable`). |

---

## 2. Architecture & Safety Notes

1. **Unified Registry Routing:** `JavaAccessBridgeAdapter` (`kind: "java-access-bridge"`) cleanly handles both `java-macos` (delegating Swing to `MacosAxAdapter`) and `java-windows` (via JSON-RPC `JavaJabHelper`) matching `src/config.ts`.
2. **Honest Runtime Gates:** Unprovisioned OpenJFX (`javafx.controls` absent), untrusted macOS Accessibility (`AXIsProcessTrusted() == false`), and missing `WindowsAccessBridge-64.dll` all fail closed cleanly.
3. **No Shared Brain Changes:** `src/brain/` and `src/model/` remain completely platform-agnostic (`tests/architecture/boundaries.test.ts`).
