# Project Technical Audit Report — `DP-crawler` (`dpcrawl`)

**Audit Date:** 2026-12-01  
**Repository:** `DP-crawler` (branch `dev`, HEAD `3c2db83` with extensive uncommitted local refactoring)  
**Host Environment:** macOS 26.7.3 (`arm64`), Node.js `v24.15.0`, `pnpm@10.10.0`, `.NET SDK 8.0.130`, Eclipse Temurin JDK 21 LTS

---

## 1. Executive Summary

`DP-crawler` (`dpcrawl`) is a TypeScript/Node.js safety-first UI crawler and diagnostic CLI designed to explore Web, Electron, Tauri, Windows desktop, macOS desktop, and Java Swing/JavaFX applications and produce redacted offline reports (`report.json`, `report.html`, `bugs.md`, `diagnostics.json`).

At the time of this audit, the repository is in a **partially migrated, broken build state** due to an incomplete in-progress replacement of Playwright with a custom raw-CDP layer and a new Electron adapter:

- **TypeScript compilation (`./node_modules/.bin/tsc --noEmit`) FAILS** with **20 errors across 4 files** (`ElectronCapabilityDetector.ts`, `ElectronCDPAdapter.ts`, `ElectronSessionManager.ts`, and `tests/integration/electron.integration.test.ts`).
- **Web crawling (`CdpWebAdapter`) is BROKEN at runtime**: `dist/cli.js run` against a local HTTP fixture timed out after 12s with zero output, `dist/cli.js capabilities` fails to locate Chromium (`CHROMIUM_PATH not set`), and the custom CDP layer (`src/adapters/web/cdp/`) stubs out network route interception (`Fetch.enable`), WebSocket interception, Playwright-style tracing (`trace.zip`), and `page.evaluate("() => ...")` function invocation. All 4 Web test suites (`playwright.contract`, `web-determinism`, `web.integration`, `web-safety`) were deleted from the working tree.
- **Electron integration is BROKEN**: `tests/integration/electron.integration.test.ts` fails both tests (`2 failed`) with `3` unhandled `ECONNREFUSED` rejections against the newly registered `ElectronCDPAdapter`.
- **Core brain, transports, scenarios, enrichment, vision, and macOS/Java/Windows contracts remain largely intact**: `22/23` remaining Vitest files (`64/66` tests) pass, including `tests/architecture/boundaries.test.ts`, deterministic reporting, redaction, JSON-RPC stdio transport, and macOS `AXUIElement` / Swing integration.
- **Several newly added CLI commands (`report`, `analyze`, `compare`, `capabilities`) and Level 1 rules (`NETWORK_FAILURE_RULE`) contain stubs or `ENOENT`-prone file writes** (missing `mkdir(..., { recursive: true })`).

---

## 2. Project Overview

- **Package:** `dp-crawler` v`0.1.0` (`package.json`), CLI binary `dpcrawl` -> `./dist/cli.js`, library entrypoint `./dist/index.js`.
- **Target Scope:** Cross-platform automated UI exploration, safety-gated interaction, error/network/console correlation, baseline regression diffing, deterministic scenario execution, and post-crawl clustering/enrichment.
- **Workspace State (`git status --short`):** HEAD is `3c2db83` (`dev`), with `28` modified files, `5` deleted files (`src/adapters/web/playwright.ts` and `tests/{contract/playwright.contract,determinism/web-determinism,integration/web.integration,safety/web-safety}.test.ts`), and new untracked directories/files (`src/adapters/web/cdp/`, `src/adapters/electron/Electron*.ts`, `src/brain/analysis/level1/`, `src/commands/{analyze,capabilities,compare,report,validate}.ts`, `test-*.cjs`, `tools/*.ts`, `.vscode/`).

---

## 3. Complete Technology Stack

| Layer | Technology / Dependency | Version / Runtime | Status in Repo |
|---|---|---|---|
| **Core Language / CLI** | TypeScript (ESM, NodeNext), Commander, Zod, Pino | TS `5.8.3`, Node `>=24.0.0`, `commander@14.0.0`, `zod@3.25.32`, `pino@9.7.0` | Installed; `tsc --noEmit` currently fails (20 errors) |
| **Bundler / Test Runner** | `tsdown`, `vitest`, `fast-check` | `tsdown@0.12.7`, `vitest@3.2.1`, `fast-check@4.1.1` | `tsdown` builds `dist/` (ignores TS errors); `vitest` runs `23` files |
| **Web / CDP** | `ws`, `pngjs`, `escape-html`, `playwright` (declared in `package.json`, no longer imported by `src/adapters/web/`) | `ws@8.18.0`, `pngjs@7.0.0`, `escape-html@1.0.3`, `playwright@1.58.2` | Custom `src/adapters/web/cdp/` active; `playwright` unused in `src/adapters/web/` |
| **Electron Fixture** | Electron | `electron@35.0.0` (`fixtures/electron/package.json`) | Installed in `fixtures/electron/` |
| **Windows Native Helper** | C# / `.NET 8` (`net8.0-windows`), `FlaUI.Core`, `FlaUI.UIA3`, `FlaUI.UIA2` | `.NET 8.0`, FlaUI `4.0.0` | Compiles on Windows CI; `NOT VERIFIED` live on Windows |
| **Java Native Helper** | C# / `.NET 8` P/Invoke (`WindowsAccessBridge-64.dll`), Java Swing/FX fixtures | Temurin JDK 21 LTS | Swing on macOS `WORKING`; JAB & JavaFX `NOT VERIFIED` |
| **macOS Native Helper** | Swift (`AppKit`, `ApplicationServices`, `CoreGraphics`, `CryptoKit`) | Swift CLT `6.3.3`, macOS 26.7.3 | Compiled at `native/macos-helper/.build/MacosAxHelper` |

---

## 4. Repository Structure and Module Inventory

| Path | Purpose & Responsibilities | Key Files | Connected to App? |
|---|---|---|---|
| `src/model/` | Platform-neutral domain contracts (`UniversalNode`, `TargetDescriptor`, `Finding`, `CrawlReport`, `AdapterSession`) | `index.ts`, `session.ts`, `target.ts`, `report.ts`, `finding.ts` | Yes (imported everywhere) |
| `src/brain/` | Core crawl loop, safety evaluation, element keying, correlation, coverage, baseline diffing, redaction, HTML/JSON/MD reports | `crawler.ts`, `safety.ts`, `baseline.ts`, `redact.ts`, `correlation.ts`, `report/*.ts` | Yes (`run.ts`, `inspect.ts`, `accept.ts`, `scenario.ts`) |
| `src/brain/analysis/level1/` | Post-crawl deterministic rule engine (`7` rules) | `index.ts`, `rule-registry.ts`, `rules/*.ts` | Partially (`crawler.ts`, `analyze.ts`) |
| `src/evidence/` | Evidence JSONL store, event bus, screenshot engine, network waterfall/diagnostics | `store.ts`, `network-diagnostics.ts`, `screenshot.ts`, `event-bus.ts`, `types.ts` | Partially (`store.ts` & `network-diagnostics.ts` partial; `event-bus.ts` & `screenshot.ts` orphaned) |
| `src/commands/` | CLI command handlers (`12` commands) | `run.ts`, `inspect.ts`, `doctor.ts`, `auth.ts`, `accept.ts`, `scenario.ts`, `enrich.ts`, `validate.ts`, `capabilities.ts`, `report.ts`, `analyze.ts`, `compare.ts` | Yes (all 12 registered in `src/cli.ts`) |
| `src/adapters/web/` | Raw CDP browser wrapper (`cdp/`) + web crawler adapter (`cdp-adapter.ts`), network guard, discovery, interaction, signals, auth | `cdp-adapter.ts`, `cdp/*.ts`, `cdp-accessibility.ts`, `discovery.ts`, `interaction.ts`, `network-guard.ts`, `signals.ts`, `auth.ts` | Yes (`registry.ts` -> `CdpWebAdapter`) |
| `src/adapters/electron/` | Electron CDP adapters (new `ElectronCDPAdapter` vs legacy `cdp.ts`) | `ElectronCDPAdapter.ts`, `ElectronCapabilityDetector.ts`, `ElectronSessionManager.ts`, `ElectronTargetDiscovery.ts`, `ElectronV8Inspector.ts`, `cdp.ts`, `index.ts` | New `ElectronCDPAdapter` registered (fails `tsc`); `cdp.ts` orphaned from `registry.ts` |
| `src/adapters/tauri/` | Tauri adapter routing Windows WebView2 vs macOS `WKWebView` | `tauri-adapter.ts`, `windows-webview.ts`, `macos-webview.ts`, `contracts.ts` | Yes (`registry.ts`) |
| `src/adapters/{windows,macos,java}/` | Desktop adapters over JSON-RPC stdio helpers | `windows/uia.ts`, `macos/ax.ts`, `java/jab.ts` | Yes (`registry.ts`) |
| `src/transports/` | Versioned (`1.0.0`) newline-delimited JSON-RPC 2.0 stdio transport & child process lifecycle | `protocol.ts`, `rpc-client.ts`, `process-manager.ts` | Yes (used by Windows/macOS/Java adapters) |
| `src/scenarios/`, `src/enrichment/`, `src/vision/` | Typed scenario runner, deterministic/OpenAI-compatible post-crawl enrichment, pure-JS PNG diff & Tesseract OCR | `scenarios/runner.ts`, `enrichment/*.ts`, `vision/{diff,ocr}.ts` | `scenarios` & `enrichment` connected; `vision` orphaned in `src/` |
| `native/` | Native OS helpers (`WindowsHelper`, `JavaJabHelper`, `MacosAxHelper`) | `windows-helper/*.cs`, `java-jab-helper/*.cs`, `macos-helper/*.swift` | Yes (spawned by desktop adapters) |
| `fixtures/` | Test target apps (Web, Electron 35, Swing/JavaFX, macOS AppKit, Tauri, Win32/WinForms/WPF/WinUI 3) | `web/server.ts`, `electron/main.cjs`, `java/SwingFixture.java`, etc. | Used by tests & diagnostics |
|Root scripts / `tools/` | Ad-hoc CDP/V8 investigation scripts | `test-*.cjs`, `tools/electron-*.ts` | Standalone dev scripts |

---

## 5. Actual System Architecture

1. **Entry & Config (`src/cli.ts`, `src/config.ts`):** `dpcrawl` parses CLI flags with `commander`, loads JSON config via `loadConfigFile()`, validates against `ConfigSchema` (Zod), resolves the target adapter via `AdapterRegistry` (`src/adapters/registry.ts`), and dispatches to `src/commands/*.ts`.
2. **Crawl Execution (`src/commands/run.ts` -> `src/brain/crawler.ts`):**
   - `runCrawl()` verifies `safetyCoverage` (`evaluateSafetyCoverage`), opens an `AdapterSession`, discovers `UniversalNode[]`, filters actions via `evaluateSafety()`, executes retries (`executeWithRetry`), correlates signals (`correlateSignals`), classifies outcomes (`classifyOutcome`), optionally confirms failures in a fresh session, runs `EvidenceStore` + `runLevel1Analysis()`, and scrubs PII/secrets with `redactCrawlReport()`.
   - `runCrawlCommand()` writes `report.json`, `report.html`, `bugs.md`, and `diagnostics.json`.
3. **Architecture Drift & Boundary Violations Observed:**
   - **README vs Code Drift:** `README.md` still documents Playwright Chromium (`playwright install chromium`) as the Web driver (`PROVEN` 23/23 web fixtures), whereas `src/adapters/web/playwright.ts` and all 4 Playwright test suites were deleted and replaced by `src/adapters/web/cdp-adapter.ts` (`kind: "cdp"`).
   - **Cross-Layer Cycles & Violations:**
     - `src/model/session.ts:5` imports `ScreenshotEvidence` from `../evidence/types.js`, while `src/evidence/types.ts:6–8` imports `TargetDescriptor`, `UIAction`, and `UniversalNode` from `../model/` (`model/` <-> `evidence/` cycle).
     - `src/brain/crawler.ts:31–33` and `src/brain/analysis/level1/` import `src/evidence/` directly (`tests/architecture/boundaries.test.ts` misses this because it only checks `adapters/`, `enrichment/`, and driver names).
     - `src/evidence/screenshot.ts:9` imports `../adapters/web/cdp/types.js`, coupling `evidence/` to the web adapter.

---

## 6. Architecture Diagram

```mermaid
flowchart TD
  CLI["src/cli.ts (12 Commands)"] --> Cmds["src/commands/*.ts"]
  Cmds --> Config["src/config.ts (Zod)"]
  Cmds --> Registry["src/adapters/registry.ts"]
  Cmds --> Brain["src/brain/crawler.ts"]
  Cmds --> Scenarios["src/scenarios/runner.ts"]
  Cmds --> Enrich["src/enrichment/"]
  Brain --> Model["src/model/"]
  Brain --> Evidence["src/evidence/ (store, diagnostics)"]
  Brain --> Level1["src/brain/analysis/level1/"]
  Model <-->|"type cycle (session.ts <-> types.ts)"| Evidence
  Evidence -.->|"boundary leak (screenshot.ts)"| WebCDP["src/adapters/web/cdp/"]
  Registry --> WebAdapter["CdpWebAdapter (src/adapters/web/cdp-adapter.ts)"]
  Registry --> ElectronAdapter["ElectronCDPAdapter (fails tsc)"]
  Registry --> TauriAdapter["TauriWebViewAdapter"]
  Registry --> WinAdapter["WindowsUiaAdapter"]
  Registry --> MacAdapter["MacosAxAdapter"]
  Registry --> JavaAdapter["JavaAccessBridgeAdapter"]
  WinAdapter --> Transport["src/transports/ (JSON-RPC stdio)"]
  MacAdapter --> Transport
  JavaAdapter --> Transport
  Transport --> NativeHelpers["native/{windows-helper,java-jab-helper,macos-helper}"]
```

---

## 7. Complete Feature Inventory

| Feature | Implementation | Integration | Runtime | Testing | Evidence |
|---|---|---|---|---|---|
| **Shared Crawl Engine (`runCrawl`)** | Implemented | Connected | Working (with `MockAdapter` & macOS) | Tested | `src/brain/crawler.ts`, `tests/unit/brain.test.ts` |
| **Default-Deny Safety Engine** | Implemented | Connected | Working | Tested | `src/brain/safety.ts`, `tests/safety/safety.test.ts` |
| **Secret/PII Redaction** | Implemented | Connected | Working | Tested | `src/brain/redact.ts`, `tests/unit/hardening.test.ts` |
| **Baseline Diff & `accept`** | Implemented | Connected | Working | Tested | `src/brain/baseline.ts`, `src/commands/accept.ts` |
| **Offline Reports (`json`, `html`, `bugs.md`)** | Implemented | Connected | Working | Tested | `src/brain/report/*.ts`, `src/commands/run.ts` |
| **Web CDP Adapter (`cdp`)** | Partial | Connected | **Broken** (timeout, broken `route`/`evaluate`/`tracing`) | **Not tested** (4 tests deleted) | `src/adapters/web/cdp-adapter.ts`, `cdp/*.ts` |
| **Electron CDP Adapter (`electron-cdp`)** | Partial (fails `tsc`) | Connected (`registry.ts`) | **Broken** (`2/2` integration tests fail) | Failing | `src/adapters/electron/ElectronCDPAdapter.ts`, `tests/integration/electron.integration.test.ts` |
| **Tauri WebView Adapter** | Partial | Connected | **Broken** on Windows (`WEBVIEW2_NO_CONTEXT`); `PARTIALLY_PROVEN` macOS | Contract/Safety tested | `src/adapters/tauri/*.ts`, `tests/contract/tauri.contract.test.ts` |
| **macOS Native AX (`macos-ax`)** | Implemented | Connected | Working (live when TCC trusted; `BLOCKED_ENVIRONMENT` otherwise) | Tested | `src/adapters/macos/ax.ts`, `native/macos-helper/AxEngine.swift`, `tests/integration/macos.integration.test.ts` |
| **Java Swing (`java-macos`)** | Implemented | Connected | Working (live when TCC trusted) | Tested | `src/adapters/java/jab.ts`, `tests/integration/java.integration.test.ts` |
| **Windows UIA & JAB Helpers** | Partial (`select`/JAB stubs) | Connected | **Not verified** (requires live Windows runner) | Contract/Safety mocked | `native/windows-helper/`, `native/java-jab-helper/`, `tests/contract/{windows,java}.contract.test.ts` |
| **JSON-RPC Stdio Transport** | Implemented | Connected | Working | Tested | `src/transports/*.ts`, `tests/unit/transport.test.ts` |
| **Scenario Runner (`dpcrawl scenario`)** | Implemented | Connected | Working (with MockAdapter) | Tested | `src/scenarios/runner.ts`, `tests/unit/scenarios.test.ts` |
| **Post-Crawl Enrichment (`dpcrawl enrich`)** | Implemented | Connected | Working (deterministic & mocked external) | Tested | `src/enrichment/*.ts`, `tests/unit/enrichment.test.ts` |
| **Level 1 Analysis (`analysis/level1`)** | Partial (`NETWORK_FAILURE_RULE` stubbed) | Partially connected | Partial | Not directly unit-tested (exercised via `crawler.ts`) | `src/brain/analysis/level1/`, `src/commands/analyze.ts` |
| **Level 2 AI Analysis (`--level level2`)** | **Not implemented** | Connected (`analyze.ts`) | Placeholder output | Not tested | `src/commands/analyze.ts:68-76` |
| **CLI `report`, `compare`, `capabilities`** | Partial / Stubbed | Connected | **Broken** (`ENOENT` missing `mkdir`; stubbed outputs) | Not tested | `src/commands/{report,compare,capabilities}.ts`, `dist/cli.js capabilities` |
| **Vision Diff & OCR (`src/vision/`)** | Implemented | **Not integrated** | Working in unit tests | Tested | `src/vision/{diff,ocr}.ts`, `tests/unit/vision.test.ts` |
| **Evidence `EventBus` & `ScreenshotEngine`** | Partial (`redactTextRegions` no-op) | **Not integrated** | Not verified | Not tested | `src/evidence/{event-bus,screenshot}.ts` |

---

## 8. Implemented Features
- **Core Crawl State Machine & Safety Gates** (`src/brain/crawler.ts`, `safety.ts`, `outcome.ts`, `correlation.ts`, `replay.ts`, `coverage.ts`, `exploration-queue.ts`): Deterministic queue traversal, destructive keyword/pattern blocking, retry & fresh-session failure confirmation, and bounded depth/interaction limits verified by `tests/unit/brain.test.ts`, `tests/safety/safety.test.ts`, and `tests/determinism/determinism.test.ts`.
- **JSON-RPC 2.0 Stdio Helper Transport** (`src/transports/`): 1 MiB frame enforcement, `initialize` version negotiation, timeout `$/cancelRequest`, graceful `shutdown` + `SIGTERM`/`SIGKILL` fallback, and crash detection verified by `tests/unit/transport.test.ts`.
- **macOS `AXUIElement` & Java Swing (`java-macos`)** (`src/adapters/macos/`, `src/adapters/java/`, `native/macos-helper/`): Real Accessibility tree traversal, foreground PID verification, `screencapture` evidence, and honest `BLOCKED_ENVIRONMENT` fail-closed probe (`CGSessionCopyCurrentDictionary`, `AXIsProcessTrusted`) verified by `tests/integration/macos.integration.test.ts` and `tests/integration/java.integration.test.ts`.
- **Scenarios, Deterministic Enrichment, Redaction & Baseline Diffing** (`src/scenarios/`, `src/enrichment/`, `src/brain/{redact,baseline}.ts`, `src/commands/{accept,enrich,scenario,validate,doctor,inspect}.ts`): Verified by `tests/unit/{scenarios,enrichment,hardening,cli}.test.ts`.

---

## 9. Partially Implemented Features
- **Custom Raw CDP Web Layer (`src/adapters/web/cdp/`)**: Real WebSocket CDP connection (`CDPConnection`), session attachment (`CDPSession`), and dialog handling (`CDPDialog`), but missing `Fetch` interception, WebSocket routing, tracing stream collection, `storageState` replay, `options.mask`, and working `Runtime.callFunctionOn` for `page.evaluate("() => ...")`.
- **Level 1 Rule Engine (`src/brain/analysis/level1/`)**: 6 rules inspect grouped diagnostics, but `NETWORK_FAILURE_RULE` has a stub `findRequestById` returning `undefined`, rules double-register on init, `crawler.ts` stamps diagnostics with end-of-crawl `clock.isoNow()`, and `exceptions` is never populated in `runCrawl()`.
- **`dpcrawl capabilities` & `dpcrawl auth`**: `capabilities` omits target fields causing runtime availability errors on `electron-cdp` and `tauri-webview`, and stubs `safetyProtections: []`; `auth` only implements interactive web capture and returns static text for other modes.
- **Windows Native Helpers (`native/windows-helper/`, `native/java-jab-helper/`)**: Advertise `select` (and `expand`/`collapse`/`focus` on JAB), but `UiaEngine.ExecuteAction` lacks `case "select":` and `JabEngine.ExecuteAction` maps non-`setValue` actions to `"click"`; `restoreState` is unimplemented/stubbed.

---

## 10. Missing Features
- **Level 2 AI Analysis (`src/enrichment/level2/`):** Config fields exist in `src/config.ts:118–141`, and `src/commands/analyze.ts:68–76` writes a `"not-implemented"` placeholder.
- **Screenshot Comparison & Finding Diffing in `dpcrawl compare`:** `compareFindings` and `compareScreenshots` (`src/commands/compare.ts:144–152, 305–312`) return `[]`; `coverageChange` stays zeroed.
- **Real Report Reconstruction in `dpcrawl report`:** `reconstructReport` (`src/commands/report.ts:59–104`) returns hardcoded zeroed coverage and empty findings/outcomes.
- **PII Region Redaction in `ScreenshotEngine`:** `redactTextRegions` (`src/evidence/screenshot.ts:366–370`) is a no-op returning the raw screenshot.
- **Response Body Capture in `EvidenceStore`:** `src/evidence/store.ts:182–184` has only a comment stub (`// Response body would be captured separately via CDP`).

---

## 11. Broken Features
1. **TypeScript Compilation (`tsc --noEmit`):** Fails with **20 errors in 4 files** (`ElectronCapabilityDetector.ts`, `ElectronCDPAdapter.ts`, `ElectronSessionManager.ts`, `tests/integration/electron.integration.test.ts`).
2. **Web Crawl (`CdpWebAdapter` / `dpcrawl run` on Web):** Hung/timed out (`12s`) in live CLI verification; `dist/cli.js capabilities` fails to locate Chromium (`CHROMIUM_PATH not set`, `require("node:fs")` in ESM `browser.ts:50`); `CDPConnection.launchAndConnect` reads `stdout` instead of `stderr` for `DevTools listening on`; `network-guard.ts` interception and `cdp/tracing.ts` are non-functional.
3. **Electron 35 Integration (`ElectronCDPAdapter`):** `tests/integration/electron.integration.test.ts` fails both tests (`expected false to be true` at line 142; `expected [] to have a length of 1` at line 195) plus `3` unhandled `ECONNREFUSED` errors. `CDPPage` also emits `Console.enable` and `Page.setLifecycleEventsEnabled` CDP `-32601` errors.
4. **Tauri Windows Bridge (`src/adapters/tauri/windows-webview.ts:147,161`):** Calls `CDPBrowser.connectOverCDP()` and reads `browser.contexts()[0]`, which is always `undefined` because `CDPBrowser.connectOverCDP` never populates `_contexts` (always throws `WEBVIEW2_NO_CONTEXT`).
5. **`dpcrawl report`, `dpcrawl analyze`, `dpcrawl compare` File Output:** Call `writeFile` without `mkdir(outputDir, { recursive: true })`, throwing `ENOENT` on any non-existent output path.
6. **`dpcrawl run --out <dir>` Option Preservation:** `src/commands/run.ts:55–67` drops `screenshotConfig`, `diagnostics`, and `analysis` from `target.evidence` when `--out` is supplied.

---

## 12. Features Not Integrated
- **`src/vision/diff.ts` & `src/vision/ocr.ts`:** Tested in `tests/unit/vision.test.ts` and exported in `src/index.ts`, but never called by `crawler.ts`, `cli.ts`, or `compare.ts`.
- **`src/evidence/event-bus.ts` (`EventBus`) & `src/evidence/screenshot.ts` (`ScreenshotEngine`):** Never imported anywhere in `src/`.
- **`src/brain/confidence.ts` (`assessNodeConfidence`) & `src/brain/discovery.ts` (`mergeDiscovery`):** Never imported anywhere in `src/`.
- **`src/adapters/electron/cdp.ts` (`ElectronCdpAdapter`):** Replaced in `registry.ts` and `electron/index.ts` by `ElectronCDPAdapter`, leaving `cdp.ts` partially orphaned (imported only by `windows-webview.ts` and `electron-tauri-safety.test.ts` for `validateElectronCdpEndpoint`).
- **`playwright` dependency (`package.json:36`)**: Still in runtime `dependencies` despite `src/adapters/web/playwright.ts` and Playwright tests being deleted.

---

## 13. Features Not Verified
- **Windows Desktop Native Execution (`WindowsUiaAdapter`, `WindowsHelper.exe`, Win32/WinForms/WPF/WinUI 3):** `NOT VERIFIED` (on macOS host; Windows CI only compiles and runs mocked contract/safety tests).
- **Windows Java Access Bridge (`JavaJabHelper.exe`, `WindowsAccessBridge-64.dll`):** `NOT VERIFIED` (no Windows JAB runtime on macOS).
- **Windows Tauri WebView2 (`TauriWebView2Fixture`):** `NOT VERIFIED` on live Windows (statically broken on `contexts()[0]` as noted above).
- **JavaFX Runtime (`JavaFxFixture.java`):** `NOT VERIFIED` (Eclipse Temurin 21 lacks `javafx.controls`; fails closed with `UNPROVEN_JAVAFX_RUNTIME`).
- **Live OpenAI-Compatible Enrichment (`OpenAICompatibleEnrichmentProvider`):** `NOT VERIFIED` against a live API (tested via local mock HTTP server in `tests/unit/enrichment.test.ts`).

---

## 14. Frontend Functional Audit
*Not applicable as a traditional web app frontend — `DP-crawler` is a Node.js CLI/library.*  
Its generated UI artifact (`src/brain/report/html.ts`) renders a static self-contained HTML report with CSP `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:;`, all strings escaped via `escape-html`, and expandable `<details>` sections for outcomes and network/console diagnostics. No interactive client JS or backend calls exist in the HTML report.

---

## 15. Backend and API Audit
*Not applicable (no HTTP backend server in `DP-crawler`).*  
For external HTTP communication (`src/enrichment/external.ts`), `OpenAICompatibleEnrichmentProvider` sends redacted finding summaries via `fetch` to a configurable `/chat/completions` endpoint with Bearer API key from an environment variable (failing closed when unset) and validates responses with Zod.

---

## 16. Database Audit
*Not applicable (no SQL/NoSQL database or ORM).*  
Persistence consists exclusively of local filesystem JSON / JSONL / HTML / Markdown / PNG artifacts managed by `src/commands/{run,inspect,enrich,analyze,compare,report}.ts`, `src/evidence/store.ts`, and `src/adapters/web/auth.ts`.

---

## 17. Agentic AI and MCP Audit (If Present)
*No MCP server/client or agentic planner exists.*  
The only LLM integration is `OpenAICompatibleEnrichmentProvider` (`src/enrichment/external.ts`), which is opt-in, strictly post-crawl, runs on `redactCrawlReport()` output only, validates JSON responses with Zod, and never modifies authoritative `report.json` findings.

---

## 18. Chat History and Context Audit (If Present)
*Not applicable.*

---

## 19. Test Coverage and Test Execution Results

### Executed Checks (Observed During Audit)
- **`./node_modules/.bin/tsc --noEmit`:** **FAILED** — Exit code `2` (or `0` with stdout errors), **20 errors in 4 files** (`ElectronCapabilityDetector.ts`: 10, `ElectronCDPAdapter.ts`: 6, `ElectronSessionManager.ts`: 3, `tests/integration/electron.integration.test.ts`: 1).
- **`./node_modules/.bin/tsdown`:** **PASSED** — Built 10 files (`dist/cli.js`, `dist/index.js`, `.d.ts`, `.map`) in `697ms` (does not typecheck).
- **`./node_modules/.bin/vitest run` (outside loopback sandbox):** **FAILED** — `22 passed | 1 failed (23)` test files, `64 passed | 2 failed (66)` tests, `3` unhandled `ECONNREFUSED` rejections:
  - Passing (`22` files): `brain`, `cli`, `enrichment`, `hardening`, `scenarios`, `transport`, `vision`, `adapter.contract`, `java.contract`, `macos.contract`, `tauri.contract`, `windows.contract`, `determinism`, `boundaries`, `electron-tauri-safety`, `java-safety`, `macos-safety`, `safety`, `windows-safety`, `java.integration`, `macos.integration`, `windows.integration` (note: Windows/Java JAB contracts use fake stdio helpers; `windows.integration.test.ts` skips non-Windows live run).
  - Failing (`1` file): `tests/integration/electron.integration.test.ts` (`2 failed`: line 142 and line 195).
  - Missing coverage: `tests/contract/playwright.contract.test.ts`, `tests/determinism/web-determinism.test.ts`, `tests/integration/web.integration.test.ts`, and `tests/safety/web-safety.test.ts` were deleted; `src/adapters/web/cdp*`, `src/commands/{analyze,compare,report,capabilities,validate}.ts`, and `src/evidence/*` have no dedicated unit/integration tests.
- **`node dist/cli.js --help`:** **PASSED**.
- **`node dist/cli.js capabilities`:** **PASSED (exit 0)**, reporting `available: false` for all 6 adapters and runtime exceptions inside `electron-cdp` (`confirmRemote`) and `tauri-webview` (`endsWith`) checks.
- **`node dist/cli.js run` (local HTTP fixture via `CdpWebAdapter`):** **TIMED OUT (`12s`)** with empty output.
- **`npm pack --dry-run`:** **PASSED** (`12` files, `317.7 kB` compressed, `dist/` + `README.md` + `package.json`).

---

## 20. Code Quality Assessment

- **Strengths:** Clean domain modeling in `src/model/`, deterministic keying/hashing in `src/brain/`, strong Zod validation in `src/config.ts` and `src/transports/protocol.ts`, and well-structured native helpers.
- **Weaknesses:**
  - Unfinished migration left dead/competing implementations side by side (`ElectronCdpAdapter` vs `ElectronCDPAdapter`; `test-*.cjs` and `tools/*.ts` in root).
  - Type safety broken by `as any` casts in `commands/{capabilities,report,compare}.ts` and untyped CDP responses (`CDPResponse.result?: Record<string, unknown>`).
  - Non-deterministic counter IDs in `crawler.ts:835` (`nextId("analysis")`) conflict with the project's deterministic finding ID design (`buildFindingId`).
  - Duplicate rule registration logs (`[RuleRegistry] Rule ... already registered, overwriting`) clutter test stderr.

---

## 21. Security Assessment

- **Safety Bypass Risk (CRITICAL):** `CdpWebAdapter` relies on `CDPPage.route` / `routeWebSocket` for `installNetworkGuard()`, which **do not intercept network requests or WebSockets** (`Fetch.enable` is never called; `handleWebSocketCreated` is empty; `CDPRequest.abort()` calls non-existent `Network.continueRequest`; `redirectedFrom()` returns `null`). In its current state, **default-deny HTTP/WebSocket safety guards on web targets are non-functional**.
- **Auth Token Replay Broken:** `CDPBrowserContext` ignores `storageState` (`context.ts:59-61`), and `CDPPage.addInitScript` ignores `arg` (`page.ts:759-769`), so `sessionStorage` replay fails.
- **Redaction:** `src/brain/redact.ts` cleanly scrubs Bearer tokens, PEM keys, AWS `AKIA` keys, URL query parameters, and emails across `CrawlReport` and `StateSnapshot`.
- **Command Injection:** `HelperProcessManager` uses `spawn(command, args)` without shell; `UiaEngine.cs:71` intentionally passes `target.startCommand` to `cmd.exe /c` from local config (`TargetSchema`).
- **Path Handling:** `src/config.ts` passes relative paths directly without resolving relative to the config file directory.

---

## 22. Performance and Reliability Assessment

- **Resource Leaks / Hangs:** `CDPConnection.launchAndConnect` hangs until timeout when Chromium prints DevTools URL to `stderr` instead of `stdout`. `electron.integration.test.ts` leaks background connection attempts causing `3` unhandled `ECONNREFUSED` rejections after test failure.
- **Correlation Accuracy:** `crawler.ts` stamps all `diagnostics` entries with end-of-crawl `clock.isoNow()`, and `AnalysisEngine` joins by exact millisecond (`${targetId}|${ms}`), breaking causal action-to-error correlation.
- **Evidence Store Overhead:** `reconstructWaterfall` (`network-diagnostics.ts:371`) computes `timing.dnsStart - timing.dnsStart` (`0`).

---

## 23. Deployment Readiness

- **Fresh Developer / Clean Build:** **NOT READY.** `pnpm typecheck` fails on `dev` working tree, `CdpWebAdapter` fails to auto-detect Playwright's installed Chromium without `CHROMIUM_PATH` (and fails at runtime), and `pnpm test` fails on Electron integration.
- **CI Workflows (`.github/workflows/`):**
  - `ci-web.yml`, `ci-macos.yml`, `ci-windows.yml` all run `pnpm typecheck`, which will fail immediately on the 20 `tsc` errors.
  - `ci-web.yml` pins `ubuntu-24.04` and installs Playwright Chromium, yet `CdpWebAdapter` does not read Playwright's Chromium binary path.
- **Environment Variables:** `CHROMIUM_PATH`, `PLAYWRIGHT_CHROMIUM_PATH`, `DPCRAWL_RUN_MACOS_INTERACTIVE`, `DPCRAWL_RUN_WINDOWS_INTERACTIVE`, `JAVA_HOME`, and external enrichment API key env var are used across the repo, but there is no `.env.example` or complete env var table in `README.md`.
- **Packaging:** `npm pack --dry-run` produces a clean 12-file tarball (`dist/`, `README.md`, `package.json`), excluding fixtures, tests, and native source.

---

## 24. Bugs and Technical Debt

### Issue Inventory Table

| ID | Issue | Severity | Affected Component | Evidence | Recommended Fix |
|---|---|---|---|---|---|
| **ISS-01** | `tsc --noEmit` fails with 20 errors across 4 files | **P0** | `src/adapters/electron/*`, `tests/integration/electron.integration.test.ts` | `tsc --noEmit` exit 2 (10+6+3+1 errors) | Fix `TargetDescriptor`, `CDPResponse` typing, `ws` import, `dispose` closure, and `cleanEnv` typing |
| **ISS-02** | `CdpWebAdapter` hangs/times out at runtime & fails Chromium lookup | **P0** | `src/adapters/web/cdp/{connection,browser}.ts`, `cdp-adapter.ts` | `dist/cli.js run` `TIMEOUT` (12s); `browser.ts:50` ESM `require("node:fs")`; `connection.ts:77` parses `stdout` instead of `stderr` | Parse `stderr` for `DevTools listening on`, replace `require("node:fs")` with ESM `fs`, resolve Playwright/Chrome binary cleanly |
| **ISS-03** | Web HTTP/WebSocket safety guards non-functional in raw CDP | **P0** | `src/adapters/web/cdp/{page,request}.ts`, `network-guard.ts` | `CDPPage.route` never enables `Fetch.enable`; `CDPRequest.abort` calls `Network.continueRequest`; `handleWebSocketCreated` is empty; `redirectedFrom()` returns `null` | Implement `Fetch.enable` + `Fetch.requestPaused` (`Fetch.continueRequest`/`failRequest`/`fulfillRequest`) or restore Playwright for Web |
| **ISS-04** | `CDPPage.evaluate` & `addInitScript` fail on function-expression strings/args | **P0** | `src/adapters/web/cdp/page.ts`, `signals.ts`, `interaction.ts`, `auth.ts` | `Runtime.evaluate` ignores `arguments` & doesn't invoke `"() => ..."` strings; `addInitScript` drops `arg` | Use `Runtime.callFunctionOn` (or wrap function string + serialized arg) in `CDPPage.evaluate` and `addInitScript` |
| **ISS-05** | `ElectronCDPAdapter` fails both Electron 35 integration tests | **P0** | `src/adapters/electron/ElectronCDPAdapter.ts`, `tests/integration/electron.integration.test.ts` | `vitest run`: `2 failed`, `3` unhandled `ECONNREFUSED` rejections | Fix adapter session/page attachment, screenshot file output, and cleanup on target close |
| **ISS-06** | 4 Web test suites deleted; zero runtime test coverage on `CdpWebAdapter` | **P0** | `tests/{contract,determinism,integration,safety}/` | `git status`: 4 `D` web test files | Restore full contract, safety, determinism, and 23-fixture web integration suites against the active web adapter |
| **ISS-07** | Tauri Windows bridge always throws `WEBVIEW2_NO_CONTEXT` | **P1** | `src/adapters/tauri/windows-webview.ts`, `src/adapters/web/cdp/browser.ts` | `connectOverCDP` never populates `_contexts` (`windows-webview.ts:161-165`) | Populate default `CDPBrowserContext` in `CDPBrowser.connectOverCDP` |
| **ISS-08** | `dpcrawl report`, `analyze`, `compare` throw `ENOENT` & return stubs | **P1** | `src/commands/{report,analyze,compare,capabilities}.ts` | `writeFile` without `mkdir(..., { recursive: true })`; stubbed `reconstructReport`, `compareFindings`, `compareScreenshots`, `safetyProtections: []` | Add `mkdir` before `writeFile`; implement real evidence/report loading and comparison |
| **ISS-09** | `NETWORK_FAILURE_RULE` never fires; `crawler.ts` breaks Level 1 correlation | **P1** | `src/brain/analysis/level1/`, `src/brain/crawler.ts` | `findRequestById` returns `undefined`; `crawler.ts` never populates `exceptions` and stamps diagnostics with end-of-crawl `clock.isoNow()` | Implement `findRequestById`, record actual timestamps on `NetworkLogEntry`/`ConsoleLogEntry`, use `buildFindingId` |
| **ISS-10** | `CDPTracing.stop` & `CDPPage.screenshot` mask/format bugs | **P1** | `src/adapters/web/cdp/tracing.ts`, `cdp-adapter.ts` | `tracing.ts` never writes `trace.zip`; `cdp-adapter.ts` calls `PNG.sync.read` on JPEG; `mask` ignored | Stream `Tracing.dataCollected` / `IO.read` to file or document unavailable; guard `PNG.sync.read` by format |
| **ISS-11** | `CDPBrowserContext` ignores `storageState` & `serviceWorkers`; `newCDPSession` creates blank tab | **P1** | `src/adapters/web/cdp/context.ts`, `cdp-accessibility.ts` | `context.ts:59-61, 268-272` | Apply `storageState`, block service workers, attach `newCDPSession(page)` to `page`'s target |
| **ISS-12** | `run --out` drops `screenshotConfig`/`diagnostics`/`analysis`; `v8InspectorEndpoint` missing from config | **P2** | `src/commands/run.ts:55-67`, `src/config.ts`, `src/model/target.ts` | `outputDirOverride` rebuilds `evidence` partially | Spread `...baseTarget.evidence` in `run.ts`; add `v8InspectorEndpoint` & `executablePath` to `TargetSchema` |
| **ISS-13** | Cross-layer dependency cycle (`model/` <-> `evidence/`) & `evidence` -> `cdp` leak | **P2** | `src/model/session.ts`, `src/evidence/{types,screenshot}.ts`, `src/brain/crawler.ts` | `session.ts:5`, `screenshot.ts:9` | Move shared DTO interfaces into `src/model/`, inject evidence store interface into `brain/` |
| **ISS-14** | `RuleRegistry` duplicate warnings & `UiaEngine` missing `select` case | **P2** | `src/brain/analysis/level1/`, `native/windows-helper/UiaEngine.cs` | Test stderr overwrite warnings; `UiaEngine.cs:268-332` | Guard rule registration idempotently; add `case "select":` to `UiaEngine.ExecuteAction` |
| **ISS-15** | Orphaned modules & root ad-hoc scripts (`test-*.cjs`, `tools/*.ts`) | **P3** | `src/vision/`, `src/evidence/{event-bus,screenshot}.ts`, `src/adapters/electron/cdp.ts`, root `*.cjs` | Unused in `src/` or superseded | Integrate or archive/remove dead modules and move ad-hoc scripts out of repo root |

---

## 25. Implementation Gap Analysis

- **A. Missing Features:** Level 2 AI analysis (`src/enrichment/level2/`), screenshot/finding diffing in `dpcrawl compare`, real report reconstruction in `dpcrawl report`, response body capture in `EvidenceStore`, PII region redaction in `ScreenshotEngine`, and Web safety/integration test suites.
- **B. Incomplete Features:** Custom raw CDP browser/network/tracing layer (`src/adapters/web/cdp/`), `ElectronCDPAdapter` & V8 inspector integration, Level 1 diagnostic correlation (`NETWORK_FAILURE_RULE`, `exceptions`, timestamps), `dpcrawl capabilities` safety protection reporting, and Windows UIA `select` / JAB action dispatch.
- **C. Quality Improvements:** Fix ESM/TypeScript hygiene, restore `tests/architecture/boundaries.test.ts` coverage for `src/evidence/` leaks, add deterministic IDs for Level 1 findings, and document environment variables in `.env.example` / `README.md`.

---

## 26. Prioritized Improvement Roadmap

| Priority | Issue | Recommended Fix | Affected Modules | Dependencies | Complexity |
|---|---|---|---|---|---|
| **P0** | Build & typecheck broken (20 `tsc` errors) | Fix `Electron*` TS types, `TargetDescriptor.v8InspectorEndpoint`, and `electron.integration.test.ts` | `src/adapters/electron/`, `src/model/target.ts`, `tests/integration/electron.integration.test.ts` | None | Medium |
| **P0** | Web CDP safety & runtime broken (`timeout`, no `Fetch.enable`, broken `evaluate`) | Either complete `Fetch.enable` + `Runtime.callFunctionOn` + `stderr` WS parsing in `cdp/`, or revert Web adapter to Playwright | `src/adapters/web/cdp/*`, `src/adapters/web/cdp-adapter.ts` | Decision on raw CDP vs Playwright | High |
| **P0** | Electron integration tests failing (`2/2`) | Fix `ElectronCDPAdapter` session attach/discovery/disposal & screenshot file output | `src/adapters/electron/ElectronCDPAdapter.ts`, `tests/integration/electron.integration.test.ts` | P0 `tsc` fix | Medium |
| **P0** | Deleted Web test suites | Restore contract, safety, determinism, and 23-fixture web integration tests | `tests/{contract,determinism,integration,safety}/` | Working Web adapter | Medium |
| **P1** | Tauri Windows WebView2 `contexts()[0]` failure | Populate default context in `CDPBrowser.connectOverCDP` | `src/adapters/web/cdp/browser.ts`, `src/adapters/tauri/windows-webview.ts` | Web CDP fix | Low |
| **P1** | `report`, `analyze`, `compare`, `capabilities` ENOENT & stubs | Add `mkdir`, fix `capabilities` target input, implement real `compareFindings` & `reconstructReport` | `src/commands/{report,analyze,compare,capabilities}.ts` | `src/evidence/store.ts` | Medium |
| **P1** | Level 1 `NETWORK_FAILURE_RULE` & crawler timestamp correlation | Implement `findRequestById`, record per-event timestamps, populate `exceptions`, use `buildFindingId` | `src/brain/analysis/level1/`, `src/brain/crawler.ts`, `src/adapters/web/signals.ts` | Working Web adapter | Medium |
| **P2** | `run --out` drops nested evidence fields & `model`/`evidence` cycle | Spread `...baseTarget.evidence`, extract shared evidence DTOs to `src/model/` | `src/commands/run.ts`, `src/model/session.ts`, `src/evidence/` | None | Low–Medium |
| **P2** | Windows UIA `select` & `RuleRegistry` warnings | Implement `case "select":` in `UiaEngine.cs`; make `register()` idempotent | `native/windows-helper/UiaEngine.cs`, `src/brain/analysis/level1/rule-registry.ts` | Windows CI | Low |
| **P3** | Orphaned modules & root scripts | Wire `src/vision/diff.ts` into `compare.ts`; clean up root `test-*.cjs` & `README.md` | `src/vision/`, `src/adapters/electron/cdp.ts`, `README.md` | P1 `compare.ts` | Low |

---

## 27. Recommended Next Steps

1. **Fix First (Immediate Blockers):** Decide whether to complete the raw-CDP replacement (`src/adapters/web/cdp/` + `ElectronCDPAdapter`) or restore the proven `PlaywrightWebAdapter` + `ElectronCdpAdapter` from `HEAD` (`3c2db83`) while keeping the new `EvidenceStore` / `Level 1` additions cleanly separated.
2. **Restore Compile & Test Baseline:** Resolve all 20 `tsc --noEmit` errors, fix `tests/integration/electron.integration.test.ts`, and restore the 4 Web test suites so `pnpm check` (`typecheck && build && test`) passes end-to-end.
3. **Harden New Commands & Level 1 Engine:** Fix `mkdir` and stubbed paths in `report`/`analyze`/`compare`/`capabilities`, fix `NETWORK_FAILURE_RULE` + per-event timestamps, and remove the `model/` <-> `evidence/` cycle.

---

## 28. Final Project Health Assessment

| Dimension | Score (0–10) | Evidence Behind Score |
|---|---|---|
| **Functional Completeness** | **5 / 10** | Core crawler, safety, macOS AX, Swing, transport, scenarios, and enrichment work; Web CDP, ElectronCDPAdapter, Tauri Windows, Level 2, and `report`/`compare`/`analyze` stubs are incomplete or broken. |
| **Architectural Quality** | **6 / 10** | Clean `brain`/`model` separation from drivers, but eroded by `model` <-> `evidence` cycle, `evidence` -> `cdp` import, and duplicate Electron adapters (`cdp.ts` vs `ElectronCDPAdapter.ts`). |
| **Backend / Core Engine Quality** | **7 / 10** | `src/brain/` and `src/transports/` are well-structured and deterministic; Level 1 correlation & `EvidenceStore` wiring have bugs (`findRequestById`, end-of-crawl timestamps). |
| **Frontend Quality** | **7 / 10** | `renderHtmlReport()` produces clean, CSP-protected, XSS-escaped offline HTML; N/A for web app UI. |
| **Database Design** | **N/A (6 / 10 file store)** | File-based JSON/JSONL `EvidenceStore` and `report.json` are well-typed, though missing response body persistence and `mkdir` guards in CLI commands. |
| **Test Coverage** | **5 / 10** | `22/23` files pass (`64/66` tests), strong unit/contract/determinism coverage for core & macOS/Swing, but 4 Web test suites were deleted, Electron integration fails (`2/2`), and new commands/evidence modules lack tests. |
| **Security** | **4 / 10** | Redaction and core `evaluateSafety()` are strong, but the active `CdpWebAdapter` fails to enforce HTTP/WebSocket network guards (`Fetch.enable` missing), creating a critical runtime safety gap on Web. |
| **Performance** | **6 / 10** | Bounded queues/limits and lightweight stdio RPC work well; `CdpWebAdapter` currently hangs on launch and `reconstructWaterfall` has minor metric bugs. |
| **Reliability** | **4 / 10** | `tsc` fails (`20` errors), Web CLI crawl times out, Electron integration drops connections with unhandled rejections, and `report`/`analyze`/`compare` crash on missing dirs (`ENOENT`). |
| **Deployment Readiness** | **3 / 10** | All 3 main CI workflows will fail `pnpm typecheck`; `CHROMIUM_PATH` discovery fails out-of-the-box; `README.md` docs are out of sync with the raw-CDP codebase. |
| **Documentation** | **6 / 10** | Detailed `docs/architecture/phase-*.md` validation reports exist, but `README.md` still references Playwright (`PROVEN` 23/23) despite its deletion. |
