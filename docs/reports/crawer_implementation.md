# DP Crawler — Implementation and Architecture

Source review date: **9 December 2026**. Package/tool version: **0.1.0**. The dashboard is referred to as V5 in project documentation; that is not the package version.

This document describes the implementation in this repository: its execution paths, contracts, storage, adapters, dashboard, safety rules, evidence, tests, and current limitations. It distinguishes code that is connected to the main execution path from supporting utilities, incomplete integrations, and interface options that do not yet control execution. Existing architecture plans are useful context, but the source code is the authority for this description.

## Contents

1. [System purpose and implementation status](#1-system-purpose-and-implementation-status)
2. [Architecture and repository map](#2-architecture-and-repository-map)
3. [Shared model and configuration](#3-shared-model-and-configuration)
4. [Crawler execution engine](#4-crawler-execution-engine)
5. [Safety and privacy](#5-safety-and-privacy)
6. [Platform adapters and native transport](#6-platform-adapters-and-native-transport)
7. [Authentication, human input, and live browser visibility](#7-authentication-human-input-and-live-browser-visibility)
8. [Evidence, diagnostics, and visual utilities](#8-evidence-diagnostics-and-visual-utilities)
9. [Analysis, findings, reports, and baselines](#9-analysis-findings-reports-and-baselines)
10. [CLI, scenarios, and Git impact](#10-cli-scenarios-and-git-impact)
11. [Dashboard backend and API](#11-dashboard-backend-and-api)
12. [Persistence and the PostgreSQL question](#12-persistence-and-the-postgresql-question)
13. [Dashboard frontend](#13-dashboard-frontend)
14. [Workers and distributed execution status](#14-workers-and-distributed-execution-status)
15. [Tests, CI, and verification](#15-tests-ci-and-verification)
16. [Known limitations and implementation gaps](#16-known-limitations-and-implementation-gaps)
17. [Build and run instructions](#17-build-and-run-instructions)
18. [Extension points and maintenance guide](#18-extension-points-and-maintenance-guide)

## 1. System purpose and implementation status

DP Crawler is a safety-gated UI exploration and diagnostics tool. It discovers interactive elements, decides whether an action is allowed, executes supported actions through a platform adapter, observes reactions, and produces findings with evidence. A CLI and a React dashboard provide two ways to operate the same core engine.

The implemented system combines:

- Semantic element discovery and stable identities across web and native UI models.
- Bounded exploration, action retries, outcome classification, and a behavior graph.
- Default-deny action policies, browser network interception, target boundaries, and capability checks.
- Screenshot, console, exception, network, action, and report artifacts.
- Human input requests for recognized gated interactions, including login forms.
- Live events and browser frames in a dashboard with evidence, findings, network, report, and comparison views.
- Deterministic analysis, optional external LLM enrichment, scenario execution, and Git-derived route scope.
- Native helper processes and worker-management infrastructure.

It is **not a general proof of business correctness**. An automatic `PASS` normally means an interaction produced a correlated reaction without an attributed application error. It does not prove that a login succeeded, a purchase completed, or data was correctly saved. That distinction is represented by `expectedBehaviourVerified` in the observation model.

| Area | Current implementation status |
| --- | --- |
| Local web crawling | Connected CLI/dashboard execution path using custom Chromium CDP automation |
| Dashboard monitoring | Connected API, WebSockets, event replay, input requests, evidence, and browser frames |
| Windows/macOS/Java adapters | Concrete adapters and helpers; availability depends on OS, runtime, permissions, and interactive desktop |
| Electron | Renderer CDP or identity-gated native AX/UIA fallback; neither covers all main-process or IPC behavior |
| Tauri Windows | WebView2 CDP or identity-gated UIA fallback; Rust-side operations remain outside interception |
| Tauri macOS | Identity-gated AXUIElement fallback for accessible native shell controls; inner WKWebView DOM is unavailable |
| Worker fleet | Authenticated registration, capability matching, job dispatch, local crawl execution, and verified artifact upload |
| AI analysis | Optional post-processing; not the authority for selecting or authorizing crawl actions |
| Database | Local JSON/JSONL and artifact files; no PostgreSQL implementation |

## 2. Architecture and repository map

### 2.1 Component architecture

```mermaid
flowchart TB
  CLI[CLI commands] --> Config[Zod configuration and TargetDescriptor]
  UI[React dashboard] -->|HTTP JSON| API[Fastify dashboard API]
  API --> Manager[Crawl manager]
  Manager --> Config
  Config --> Brain[Shared crawler brain]
  Brain --> Model[PlatformAdapter and AdapterSession contracts]
  Model --> Web[Web Chromium CDP]
  Model --> Electron[Electron renderer CDP]
  Model --> Tauri[Tauri WebView bridge]
  Model --> Native[Windows UIA / macOS AX / Java]
  Native --> RPC[JSON-RPC over stdio]
  RPC --> Helpers[Native helper processes]
  Brain --> Evidence[Evidence store and reports]
  Manager --> Events[Dashboard event manager]
  Events -->|WebSocket| UI
  Manager --> Input[Input request manager]
  Input --> Events
  API --> Storage[Dashboard JSON and JSONL storage]
  Evidence --> Disk[Filesystem artifacts]
  Storage --> Disk
  Evidence --> Analysis[L1 analysis and optional enrichment]
  API --> Workers[Worker registry and job management]
```

The diagram shows logical dependencies, not separate deployable services. The dashboard API, crawl manager, event manager, and local crawler normally run in the same Node.js process. Browser and native helper processes are separate. Worker registration is a separate path and is not the normal dashboard crawl execution path.

### 2.2 Repository responsibilities

| Location | Responsibility |
| --- | --- |
| [src/brain/](src/brain/) | Exploration, identity, safety, correlation, outcomes, baseline matching, L1 rules, report rendering |
| [src/model/](src/model/) | Platform-independent node, action, capability, target, session, finding, and report contracts |
| [src/adapters/](src/adapters/) | Web, Electron, Tauri, Windows, macOS, Java implementations and adapter registry |
| [src/transports/](src/transports/) | Native helper process lifecycle and JSON-RPC protocol/client |
| [src/evidence/](src/evidence/) | Evidence persistence, event types/bus, screenshots, network diagnostics |
| [src/vision/](src/vision/) | PNG comparison, OCR interfaces, optional local toolchain probes |
| [src/enrichment/](src/enrichment/) | Deterministic and external-provider report enrichment |
| [src/scenarios/](src/scenarios/) | Validated scenario steps and their execution |
| [src/commands/](src/commands/) and [src/cli.ts](src/cli.ts) | CLI parsing and command orchestration |
| [src/config.ts](src/config.ts) | Validated profiles, defaults, target conversion, configuration hashing |
| [src/dashboard/server/](src/dashboard/server/) | API routes and dashboard backend services |
| [src/dashboard/shared/](src/dashboard/shared/) | Dashboard request schemas, records, and event contracts |
| [src/dashboard/worker/](src/dashboard/worker/) | Node worker registration/heartbeat/poll loop |
| [dashboard/src/](dashboard/src/) | React frontend, views, reusable components, stores, API and socket clients |
| [native/](native/) | C# and Swift helpers, Windows worker |
| [fixtures/](fixtures/) | Sample applications used to validate platform behavior |
| [tests/](tests/) | Core unit, contract, architecture, determinism, safety, and integration tests |
| [dashboard/e2e/](dashboard/e2e/) | Playwright browser, visual, and accessibility checks |
| [docs/](docs/) | Architecture plans, validation reports, dashboard documentation |

### 2.3 Dependency boundary

The brain consumes contracts, not concrete platform drivers. [boundaries.test.ts](tests/architecture/boundaries.test.ts) checks that `src/brain` and `src/model` do not import adapters, enrichment, or driver packages such as Playwright or Electron. This keeps action policy and outcome classification independent of a specific UI technology.

[src/index.ts](src/index.ts) exposes library entry points in addition to the CLI. [tsdown.config.ts](tsdown.config.ts) builds ESM bundles and declarations for the library, CLI, dashboard server, and local worker. Root TypeScript uses strict NodeNext modules and `.js` extensions in relative imports.

## 3. Shared model and configuration

### 3.1 Universal UI model

[UniversalNode](src/model/universal-node.ts) is the common representation of an element. It includes:

- A stable key, semantic role, name, and context.
- Optional test ID, element ID, title, tooltip, destination, value, ordinal, HTML name, and input type.
- Visibility, enabled state, bounds, supported actions, and whether it is interactive.
- Identity confidence (`HIGH`, `MEDIUM`, `LOW`) and discovery sources such as DOM, UIA, accessibility, OCR, or visual detection.
- A hierarchy of child nodes and an opaque adapter reference used to resolve the real control.
- Form ownership and metadata, including fields and submit-button identity.
- Gate metadata for login, OTP, CAPTCHA, consent, payment, or custom input requirements.

This representation lets the brain reason about a button without knowing whether it is a DOM element, AX element, or UIA control. Coordinates are evidence and interaction aids; they are not sufficient evidence of stable identity.

### 3.2 Actions and adapter sessions

[actions.ts](src/model/actions.ts) defines `invoke`, `setValue`, `toggle`, `select`, `expand`, `collapse`, `focus`, `scroll`, and `fillForm` actions. Not every adapter supports every action.

[session.ts](src/model/session.ts) separates an adapter factory from a live session:

| Contract | Purpose |
| --- | --- |
| `PlatformAdapter.info` | Adapter identity and declared capabilities |
| `checkAvailability` | Runtime/platform prerequisite checks |
| `openSession` | Open or attach to a target |
| `getSafetyCoverage` | Report active, unavailable, and missing required safeguards |
| `discover` | Return a location, state hash, and universal nodes |
| `resolveNode` | Re-resolve a stable identity before interaction |
| `executeAction` | Dispatch an action and return signals plus execution status |
| `captureScreenshot` / optional richer capture | Produce screenshot evidence |
| `restoreState` | Restore supported navigation/UI state |
| Optional navigation/diagnostics/live-frame hooks | Additional adapter capabilities |
| `dispose` | Release browser connections, helpers, and resources |

An execution result records attempted/succeeded state, obstruction, instability, whether dispatch may already have happened, unsupported reasons, and observed signals. This enables the retry system to avoid blindly repeating a potentially destructive action.

### 3.3 Outcomes and report model

Element outcomes are `PASS`, `FAIL`, `BLOCKED`, `FLAKY`, `OBSCURED`, `DEAD`, `RESTORE_FAILED`, `NOT_TESTED`, or `SKIPPED`. Run completion is separately `COMPLETED`, `LIMIT_REACHED`, or `RUN_BLOCKED`.

[CrawlReport](src/model/report.ts), schema version `1.0.0`, contains target/adapter identity, configuration hash, verification and safety coverage, element outcomes, coverage counters, findings, attributed errors, evidence references, diagnostics, behavior graph, limitations, and operational timestamps/duration.

Findings use severity `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, or `INFO`. Baseline classification uses `NEW`, `KNOWN`, `FIXED_CANDIDATE`, and `REVIEW_REQUIRED`. These are different from dashboard triage status, which is stored separately.

### 3.4 Configuration

[src/config.ts](src/config.ts) parses JSON containing a `profiles` map. A profile combines target settings, crawl limits, safety, authentication, evidence, confirmation behavior, optional baseline, and ignored elements/errors.

| Setting | Default / meaning |
| --- | --- |
| `maxDepth` | 3; schema accepts 0–20 |
| `maxInteractions` | 200; accepts 1–10,000 |
| `maxRunMinutes` | 30; maximum 240 |
| `maxElementRetries` | 1; accepts 0–5 |
| `maxRediscoveryPerState` | 3; accepts 1–20 |
| Remote confirmation | False |
| Test-data confirmation | False |
| Environment verification | `NONE` |
| Mutations on verified environment | False |
| Authentication | `none` |
| Screenshots | Enabled; initial, before/after action, error, and region options are declared |
| Full-page screenshots | False |
| Console/exceptions/network/navigation diagnostics | Enabled in the profile defaults |
| Request/response bodies | Disabled; declared maximum body size 1 MiB |
| L1 analysis | Enabled |
| L2 analysis | Disabled |
| Trace | `off` |
| Confirmation | `failures` for CLI profiles; dashboard builder sets `off` |

The core platform enum is `web`, `windows`, `macos`, `java-windows`, and `java-macos`. Adapter kinds are `cdp`, `electron-cdp`, `tauri-webview`, `windows-uia`, `macos-ax`, `java-access-bridge`, and the test-oriented `mock` kind. Platform and adapter are separate concepts.

The dashboard has its own preset schema. Phase 1 corrected the safety, authentication, and platform conversion boundary: safety rules enter the flat profile schema before becoming `TargetDescriptor.safety.network`; exact endpoint rules, environment verification, form/external-navigation flags, and saved-auth references are forwarded. Electron/Tauri map to the host core platform; Java maps to `java-macos` or `java-windows`. Mismatched adapters and unsupported Java/Tauri hosts are rejected. Other timeout/page/capture settings still have gaps documented in section 16.

## 4. Crawler execution engine

Primary implementation: [crawler.ts](src/brain/crawler.ts).

### 4.1 Execution flow

```mermaid
sequenceDiagram
  participant Caller as CLI / Crawl manager
  participant Brain as runCrawl
  participant Adapter as Adapter session
  participant Human as Input provider
  participant Store as Evidence / reports
  Caller->>Brain: Target, limits, callbacks, abort signal
  Brain->>Store: Initialize run and redacted configuration
  Brain->>Adapter: Open session and check safety coverage
  Brain->>Adapter: Discover initial state
  Brain->>Brain: Identify nodes and enqueue actions
  loop Until queue exhausted or limit/cancellation
    Brain->>Brain: Check policy, identity, capability and availability
    opt Recognized gate with input provider
      Brain->>Human: Request required values
      Human-->>Brain: Submit, skip, cancel or timeout
    end
    Brain->>Adapter: Resolve, capture, execute permitted action
    Adapter-->>Brain: Signals, errors and dispatch status
    Brain->>Brain: Correlate, classify and optionally confirm
    Brain->>Store: Action and evidence records
    Brain->>Adapter: Rediscover / restore when supported
  end
  Brain->>Adapter: Collect final diagnostics
  Brain->>Brain: L1 analysis, baseline matching, redaction
  Brain->>Store: Final manifest and report data
  Brain->>Adapter: Dispose
  Brain-->>Caller: CrawlReport
```

### 4.2 Identity and discovery

[identity.ts](src/brain/identity.ts) constructs deterministic `el_` keys using a shortened SHA-256 digest of normalized semantic identity. Test IDs and element IDs take precedence over weaker name/context combinations; ordinals distinguish otherwise identical controls. Handles, timestamps, and transient coordinates are not the identity.

[discovery.ts](src/brain/discovery.ts) merges discovery sources only when identities or semantic/bounds evidence corroborate one another. Matching visible text alone is insufficient. State fingerprints combine location and sorted node identity/availability data.

[confidence.ts](src/brain/confidence.ts) keeps identity, visibility, actionability, stability, and evidence quality distinct. A visible region is not automatically a trustworthy interactive control.

### 4.3 Exploration and coverage

[exploration-queue.ts](src/brain/exploration-queue.ts) provides a bounded work queue with depth limits, rediscovery accounting, and updates for controls that become available. Safe controls are keyed by **element key, action type, and state fingerprint**. A control that becomes actionable in a new state can be explored there; a control that stayed actionable is not clicked again solely because another element changed. Login gates, form submissions, and actions classified as risky remain once per run. Newly revealed controls run before persistent controls.

Before dispatching an ordinary queued action after a state change, the engine verifies either the discovered fingerprint or that the exact control is still visible and enabled. It can restore the initial state through the adapter or navigate to an allowed URL and verify again. If a menu or dialog control has disappeared, it records `NOT_TESTED` rather than replaying potentially mutating UI transitions. This is bounded state exploration, not arbitrary state reconstruction.

The engine filters ignored elements and feature scope, treats owned form controls specially, and prioritizes recognized authentication gates. Web discovery includes bounded scrolling; an infinite page is not explored indefinitely.

[coverage.ts](src/brain/coverage.ts) records discovered elements and final outcomes. Tested coverage includes `PASS`, `FAIL`, `FLAKY`, and `DEAD`; blocked, obscured, restore failures, and untested elements are accounted for separately. `SKIPPED` does not have its own dedicated counter branch. A later unavailable state-specific queue entry does not erase an earlier confirmed test result for the same control. Coverage describes discovered UI, not all possible routes or business workflows.

### 4.4 Safety evaluation and execution

Before normal dispatch, the engine evaluates policy and mandatory prerequisites. It resolves the element again, captures configured evidence, executes the action, and consumes the returned signals. Form handling can generate test values, but generated values are not valid account credentials and must not be interpreted as successful authentication.

Human-provided form values follow a distinct path: fields are matched to discovered form metadata, values are applied, the associated submit control is used, and the current state is rediscovered. SPA navigation after authentication can reset the exploration depth to allow the newly available application to be explored.

### 4.5 Retry, confirmation, and restoration

[replay.ts](src/brain/replay.ts) re-resolves an unstable element and checks semantic identity before retrying. It avoids retries when dispatch may already have happened. There is no force-click fallback that ignores safety or obstruction.

Failure confirmation can open a fresh session and attempt the relevant interaction. This is not a general replay of every prerequisite navigation step. Authentication and prior application state can therefore affect confirmation reliability.

Restoration is capability-dependent. The web implementation can return to the entry location; this does not roll back database writes, undo server-side state, or reconstruct every prior UI state. Native/Electron paths frequently report restoration as unsupported.

### 4.6 Correlation and classification

[correlation.ts](src/brain/correlation.ts) relates signals and errors to an action. It recognizes URL/navigation changes, DOM/accessibility/state changes, requests, dialogs, popups, downloads, notifications, visual changes, and crashes. Portal notifications outside the clicked subtree can still be meaningful reactions.

Crawler-blocked requests, expected errors, background noise, and third-party errors are filtered from application-failure attribution. An isolated 400/401/403/404 is not automatically an application defect without context.

[outcome.ts](src/brain/outcome.ts) applies the classification rules:

| Condition | Typical outcome |
| --- | --- |
| Safety policy denies action | `BLOCKED` |
| Control is obscured | `OBSCURED` |
| Attributed application error | `FAIL` |
| Unstable or incomplete attempt | `NOT_TESTED` |
| No correlated reaction, with blocked request evidence | `BLOCKED` |
| No correlated reaction otherwise | `DEAD` |
| Correlated reaction without attributed failure | `PASS` |

An error banner or DOM update after a blocked login request can satisfy the reaction criterion and produce `PASS`. `expectedBehaviourVerified` remains false in the automatic observation path. Consumers must read the observation and diagnostics, not treat `PASS` as an assertion of business success.

### 4.7 Behavior graph and lifecycle

The report records discovered states and action transitions for the dashboard graph. This graph is evidence of observed exploration; it is not a complete application state machine.

The engine accepts an abort signal and checks limits/cancellation during execution. Cancellation is cooperative; it does not guarantee immediate interruption of every pending browser/helper operation. The dashboard has cancel support, while pause/resume endpoints explicitly return unsupported.

## 5. Safety and privacy

### 5.1 Action policy

[safety.ts](src/brain/safety.ts) evaluates layered constraints:

1. Global deny terms.
2. Target boundaries, remote confirmation, and target deny rules.
3. Profile deny rules.
4. Mandatory identity, visibility, enabled state, interactivity, and adapter/action capabilities.
5. Default mutation/risky-keyword rules and narrowly scoped exceptions.

Terms are normalized so punctuation and camel-case variations do not trivially bypass matching. Risky actions such as submit/save/delete/payment and value-changing actions require appropriate authorization. An exception identifies an exact locator key and action and includes a reason; it is not a blanket global override.

Environment verification (`MEDIUM`/`HIGH`) and explicit mutation opt-in matter independently of simply confirming that a target is a test environment. Human-authorized input bypasses only the default action-risk layer, not global/target restrictions, capability checks, or browser network policy.

### 5.2 Browser network protection

[network-guard.ts](src/adapters/web/network-guard.ts) implements allowed-origin checks, denied endpoints, payment-related restrictions, mutation checks, and explicit method/endpoint allow rules. Unknown mutating requests are blocked by default. Suspicious mutation-like GET endpoints are also considered. WebSocket connections require their own allowance, and service workers are blocked in the browser setup.

Consequently, permitting a click on a login button does not automatically permit its `POST /login` request. The action layer and request layer are separate checks.

Browser interception is not a complete machine sandbox. It does not establish control over all native IPC, OS-level effects, WebRTC/WebTransport, Electron main-process networking, or Rust-side Tauri operations. Safety coverage reports must be read in the context of the selected adapter.

`fullCoverage` means the adapter's **required** safeguards are present. It does not mean every conceivable side effect is prevented.

### 5.3 Redaction and secret handling

[redact.ts](src/brain/redact.ts) redacts common credentials, authorization values, private keys, token formats, sensitive key/value pairs, query information, email addresses, and phone numbers. Report generation redacts relevant text/nodes/errors/diagnostics; HTML and Markdown rendering also escape hostile labels.

Authentication-state files are intentionally sensitive. The writer applies restrictive directory/file permissions on Unix-like systems; equivalent Windows ACL protection is outside that Unix mode mechanism. These files should not be committed.

Important privacy boundaries:

- Input-response values are passed to the waiting crawl in memory; the stored request update and response event do not contain the submitted values.
- The evidence store redacts known submitted values in text records and stores request-body metadata instead of raw bodies. Arbitrary secrets that were never registered can still escape pattern-based text redaction.
- `redactOutcomeRecord` retains the action object. Any path storing value-bearing actions needs separate scrutiny; there is no blanket guarantee that every possible custom action value is sanitized.
- Web CDP live frames use a separate screencast path that now masks detected sensitive controls before emission. Unmarked sensitive pixels in canvas, images, or text may still be visible.
- Redaction reduces exposure; it is not evidence that every third-party format or custom field is covered.

### 5.4 Dashboard deployment boundary

The server binds to `127.0.0.1` by default, restricts browser origins, sets security headers, and validates requests. It does not implement dashboard-user authentication, role-based access, tenancy, or TLS termination. Worker bearer tokens authenticate worker operations only.

Changing the API host to expose it remotely does not add a user-authentication layer. The present architecture is a local operator tool, not a completed multi-tenant hosted service.

## 6. Platform adapters and native transport

[registry.ts](src/adapters/registry.ts) registers six concrete adapters. The mock adapter is supplied by tests rather than being a production default.

| Adapter | Mechanism | Implemented scope | Main limitations |
| --- | --- | --- | --- |
| `cdp` | Custom Chromium DevTools Protocol client | Browser DOM/AX discovery, actions, screenshots, network/console diagnostics, live frames, navigation restoration | Chromium-oriented; custom client is not full Playwright parity |
| `electron-cdp` | Electron renderer CDP, or identity-gated macOS AX/Windows UIA when no endpoint is supplied | Renderer discovery with CDP, or accessible native controls with the selected fallback | Native fallback cannot inspect renderer DOM, network, or IPC; no general restoration |
| `tauri-webview` on Windows | WebView2 CDP, or identity-gated UIA when no endpoint is supplied | Renderer discovery with CDP, or accessible native controls with UIA | Native fallback requires a matching local `.exe` and process identity; Rust IPC remains outside interception |
| `tauri-webview` on macOS | Verified WKWebView app plus native AXUIElement fallback | Accessible native shell controls and supported AX actions | No inner WKWebView DOM, CDP network, Rust invoke guard, screenshots, or general state restoration; requires Accessibility trust |
| `windows-uia` | C# FlaUI UIA3/UIA2 helper | Windows control discovery and supported UIA actions | Windows interactive desktop and compatible control patterns required |
| `macos-ax` | Swift AXUIElement helper | macOS accessibility discovery/actions; screenshots disabled until native masking is verified | Accessibility permission and an interactive session required |
| `java-access-bridge` | Windows JAB or macOS accessibility bridge | Supported Java UI discovery/actions | Runtime/toolkit prerequisites; no blanket coverage of custom-drawn controls |

### 6.1 Web CDP implementation

The main web driver is [cdp-adapter.ts](src/adapters/web/cdp-adapter.ts), backed by [src/adapters/web/cdp/](src/adapters/web/cdp/). Although Playwright is installed and used in testing/tooling, the production web adapter uses the repository's own CDP wrappers.

The wrappers provide browser launch/attachment, isolated contexts, pages/frames, locators, handles, mouse/keyboard/touch input, requests/responses, dialogs, accessibility, coverage, and tracing interfaces. The connection layer maps request IDs to responses and delivers protocol events. Chromium is resolved from configured paths, available installations, or browser caches.

The adapter installs request safeguards before navigation, prepares authentication, performs DOM/accessibility discovery, handles bounded scrolling, checks interaction stability and obstruction, captures evidence, and collects diagnostics. Headed/live operation includes target-element highlighting.

Some compatibility-shaped APIs are placeholders. For example, context HAR routing and default-timeout setters are no-ops. The tracing wrapper starts/stops protocol tracing but does not finish reading and writing a trace artifact. An exposed method or configured `trace.zip` path is therefore not proof of an exported, usable trace.

### 6.2 Electron

The registered implementation is [ElectronCDPAdapter.ts](src/adapters/electron/ElectronCDPAdapter.ts). Supporting modules detect protocol capabilities, select renderer targets, manage flattened CDP sessions, and inspect a V8 endpoint separately.

An Electron application can expose a debugging endpoint for renderer inspection. With no endpoint, the registered adapter can select native AXUIElement on macOS or UIA on Windows only when a local app path and explicit process identity match. The native helper validates the attached executable again. A configured but invalid or unreachable endpoint does not silently switch to native. Renderer DOM and network diagnostics do not cover native menus, OS dialogs, main-process operations, or `ipcRenderer` effects; native fallback does not claim renderer or IPC coverage. The older [electron/cdp.ts](src/adapters/electron/cdp.ts) also remains in the tree; the registry identifies the actual entry point.

### 6.3 Tauri

[tauri-adapter.ts](src/adapters/tauri/tauri-adapter.ts) selects the host bridge. The Windows bridge detects WebView2 prerequisites and attaches to an explicitly configured debugging endpoint. With no endpoint, an explicit identity matching a local `.exe` enables UIA fallback. The opened session carries the native helper's actual capabilities and reports renderer and Rust bridge coverage as unavailable. A configured CDP endpoint never silently downgrades to UIA.

The [macOS bridge](src/adapters/tauri/macos-webview.ts) inspects application metadata and WebKit linkage, then opens the existing AXUIElement adapter only when the executable and bundle/process identity can be verified. The native helper checks the attached process again before any discovery or action. Preflight also checks helper availability and Accessibility trust. The opened session reports the helper's actual capabilities and a separate native coverage status; it does not claim WKWebView DOM, CDP network, Rust invoke, screenshot, or restoration coverage. An unavailable or mismatched target blocks the fallback.

### 6.4 Native helper transport

[protocol.ts](src/transports/protocol.ts), [rpc-client.ts](src/transports/rpc-client.ts), and [process-manager.ts](src/transports/process-manager.ts) implement newline-delimited JSON-RPC over stdio. Protocol version is `1.0.0`; frames are bounded to 1 MiB. Requests have IDs, schema validation, timeouts, and error handling. Startup performs a version handshake and health checks. Shutdown attempts orderly termination before escalation, and captured stderr is bounded/redacted.

Methods cover initialization, ping, target attachment, discovery, resolution, action execution, screenshots, restoration where supported, and shutdown. A cancellation notification can be sent, but native helpers do not provide universal interruption of already-running operations.

### 6.5 Windows UIA

[uia.ts](src/adapters/windows/uia.ts) talks to the [.NET helper](native/windows-helper/). FlaUI UIA3/UIA2 wraps Windows UI Automation. The helper probes the desktop session, scopes the process/window, and checks relevant control patterns. Locked/noninteractive desktops and unsafe dialogs are rejected.

Supported runtime control patterns determine which actions can execute. Static adapter capability declarations must not be interpreted as proof that every discovered Windows control supports select, scroll, or other operations. The actual target and helper response narrow support.

### 6.6 macOS AX

[ax.ts](src/adapters/macos/ax.ts) talks to the [Swift helper](native/macos-helper/). It uses AppKit and AXUIElement for application/window discovery and AX actions such as press, value changes, and focus. Bundle/process scoping and optional menu-bar inclusion are supported.

Accessibility trust is needed to inspect/control applications. Screen Recording permission is separately relevant for screenshots. An available compiled helper does not prove these permissions are granted. State restoration and browser-style network interception are not general AX capabilities.

### 6.7 Java

[jab.ts](src/adapters/java/jab.ts) uses the [Java Access Bridge helper](native/java-jab-helper/) on Windows and a macOS accessibility route for supported Java applications. Windows requires a working JAB installation and matching runtime/native-library setup. Swing and JavaFX are treated distinctly; a JDK alone is not proof that the required OpenJFX modules are installed.

Custom canvases or controls without accessible semantics remain difficult to discover safely. Java integration does not imply arbitrary application-state rollback or network interception.

## 7. Authentication, human input, and live browser visibility

### 7.1 Two browser contexts

There are two different windows in normal dashboard use:

1. The browser displaying DP Crawler's dashboard.
2. The target Chromium browser controlled by the crawler.

The dashboard receives events and images from the target. It is not itself the target browser and does not automatically share the target's cookies, local storage, login state, or extensions.

`showLiveBrowser` controls whether the web target launches visibly. The dashboard builder also enables live streaming for web crawls. A visible target lets the operator watch real navigation and highlighting; it does not install all dashboard controls or notifications into that target page.

### 7.2 Live frames

The web session subscribes to CDP screencast frames. The implementation uses JPEG quality 60, bounds up to 1280×800, every second frame, and a roughly 300 ms throttle. Frames are acknowledged to CDP and forwarded as volatile `browser.frame` dashboard events.

These events have sequence zero and are not appended to the persisted event history. The frontend handles frames immediately rather than waiting for the normal event batch. The latest frame is a monitoring preview, not a recorded video, a full-fidelity screenshot archive, or remote desktop control.

### 7.3 Input request lifecycle

```mermaid
flowchart LR
  Gate[Recognized gated element] --> Provider[Session input provider]
  Provider --> Pending[InputRequestManager pending promise]
  Pending --> Persist[Persist request metadata]
  Persist --> Event[input.requested event]
  Event --> UI[Dashboard Input Center / modal]
  UI -->|Respond values| API[Input response endpoint]
  API --> Resolve[Resolve pending promise]
  Resolve --> Fields[Apply discovered form fields]
  Fields --> Submit[Submit through action and network safeguards]
  Pending -->|Skip / timeout / cancel| Stop[Record appropriate outcome]
```

[input-request-manager.ts](src/dashboard/server/input-request-manager.ts) tracks request promises and timers in memory. Metadata/status is saved to the session's input-request file. Submitted values resolve the waiting operation but are not included in the persisted response status or response event.

The default timeout is five minutes with up to three retries. Repeated timeout cycles can therefore keep a request pending for approximately twenty minutes. A server restart cannot recreate the original suspended promise merely from the metadata file.

The engine supports skip/cancel/timeout outcomes and avoids treating an unsupported gate as a successful interaction. Current integration tests exercise gate prioritization, form field submission, SPA continuation, input redaction boundaries, and browser-frame delivery.

### 7.4 Where popups appear

The implemented input modal, notification center, toasts, and Input Center belong to the **dashboard window**. The target window can display the target application's own dialogs, popups, and notifications, and the crawler can observe some of those as signals.

There is no general implementation that injects the dashboard's input-request popup into the target application window. Target highlighting is not a substitute for such a popup. A user watching only the target window can miss a request waiting in the dashboard.

### 7.5 Authentication modes

[auth.ts](src/adapters/web/auth.ts) supports these configured modes:

| Mode | Intended behavior |
| --- | --- |
| `none` | Start without configured saved authentication |
| `replay` | Load saved browser state and optional origin-scoped session storage |
| `api-token` | Read a token from an environment variable and configure authentication headers |
| `interactive` | Use the CLI capture workflow to save manually established authentication |

Checks for unauthorized responses, login redirection, and an expected authenticated selector can identify invalid replay. Authentication capture intentionally avoids normal screenshot/trace/body recording during manual login.

Phase 1 fixed the evaluated JavaScript, cookie schema, storage-state capture/replay, and browser cleanup. CLI capture waits for the configured authenticated selector or terminal confirmation while the browser stays open. A closed browser or missing expected selector prevents saving. Real-browser tests capture cookies/local storage/session storage, replay them in a fresh browser, and verify that another origin receives none of that state. The dashboard now accepts saved file paths or an environment variable name; it never requests a raw API token. Preflight checks authentication references; validity is checked on session open. Saved-auth configuration is currently exposed only for the web adapter.

### 7.6 Why a login or navigation may not complete

Several independent explanations are visible in the implementation:

- The login request is a mutation, and the HTTP guard blocks it unless an appropriate policy permits it.
- Human authorization permits field interaction but does not override HTTP restrictions.
- A login POST needs an exact method/path exception, explicit mutation permission, and MEDIUM/HIGH environment verification. Origin, deny-list, and payment restrictions retain precedence. Verification is an operator assessment, not an automatic backend-isolation proof.
- Generated form values are test data, not valid credentials.
- Existing authentication in the operator's normal browser is not automatically copied into the crawler context.
- Cross-origin redirects can leave allowed origins; OTP/CAPTCHA or unrecognized gates can require manual intervention.
- An application error message can still count as an interaction reaction without proving authenticated business state. Phase 1 specifically classifies safety-blocked human-input submissions as `BLOCKED` and emits a dashboard explanation even when the page reacts with an error.
- Phase 5 verifies interactive login against `expectedAuthenticatedSelector` when configured. A missing selector, unsupported selector check, or failed login remains `NOT_VERIFIED` even when the submit control reacted. With no configured expected result, authentication is not inferred from the reaction.
- Bounded depth, interaction limits, deduplication, unsupported controls, or failed restoration can stop further exploration.

For diagnosis, inspect the blocked-request reason, target URL, input-request state, authentication check, and observation evidence together. Increasing crawl depth alone cannot fix a denied login request.

## 8. Evidence, diagnostics, and visual utilities

### 8.1 Evidence store

[store.ts](src/evidence/store.ts) creates a run directory with a manifest, redacted configuration, JSONL streams, and binary artifact directories. A typical layout is:

```text
<outputDir>/<runId>/
  manifest.json
  config.redacted.json
  evidence/
    raw-cdp.jsonl
    normalized-events.jsonl
    actions.jsonl
    correlations.jsonl
    network-requests.jsonl
    console-messages.jsonl
    exceptions.jsonl
    navigations.jsonl
    dom-mutations.jsonl
    screenshots.jsonl
    screenshots/
    network/bodies/
```

The store creates the screenshot/body directories above, but adapters can write binary artifacts elsewhere. In particular, the web adapter writes images under `<outputDir>/evidence/<runId>/`; screenshot metadata and the manifest reference their actual paths. Copying only the manifest directory may therefore omit images.

The store uses streaming file handles for JSONL data, count/size limits, and final SHA-256 hashes for recorded files. The manifest records run identity, target/configuration metadata, file references, and truncation information. The finalized JSONL streams are checked against those hashes when loaded.

Phase 2 connects normalized console and network diagnostics and action-attributed signals to the JSONL store. Correlation records link action signals to their actions. Blocked requests remain in network evidence with a `blocked-by-policy` classification. The store redacts structured JSONL values before hashing and writing. Integration tests verify counts, hashes, correlations, and absence of the fixture password. A bounded subset of raw CDP network and navigation metadata is captured before first navigation, with bodies, headers, and credential values excluded. The manifest records its count and hash, and reports when the 5000-event cap is reached. This is a metadata subset, not a complete protocol dump. An empty stream must not be interpreted as proof that no event occurred.

The evidence loader accepts a run directory or locates an immediate run subdirectory. Finalized JSONL streams must be readable and valid; corrupt records now raise an error. The dashboard reads incrementally written evidence only while the manifest is absent. Finalized JSONL file counts and hashes are verified when evidence is loaded; altered valid JSON and malformed JSON both fail closed. Screenshot binaries are also checked against manifest hashes before finalized evidence is returned.

### 8.2 Screenshots

The web adapter has its own capture path with screenshot metadata, hashes, masks, and evidence references. [screenshot.ts](src/evidence/screenshot.ts) also supplies a reusable screenshot engine with before/after/error/region/diff helpers, but its existence does not mean every adapter or crawl path uses that engine.

The screenshot gallery and comparison viewer consume stored evidence. Live frames follow the separate, volatile path described above. Capturing a screenshot is dependent on adapter support and, for native systems, host permissions.

Phase 5 accepts an optional `visualBaselinePath` in CLI evidence settings or dashboard capture settings. When a redacted initial PNG screenshot is available, the crawler compares it with the configured PNG using fixed channel and changed-pixel thresholds. A difference becomes an advisory `visual-regression` finding linked to `evidence/visual-comparison.json`, which records both file paths and SHA-256 hashes, dimensions, thresholds, counts, and changed bounds. The original baseline file remains at its configured path, so retain it to reproduce the comparison. Missing files, incompatible dimensions, non-PNG capture, and absent screenshot capability are reported as limitations. The baseline should be from the same page, viewport, and redaction policy; pixel changes alone do not prove an application defect.

### 8.3 Network and runtime diagnostics

[network-diagnostics.ts](src/evidence/network-diagnostics.ts) classifies request failures, HTTP responses, console groups, exceptions, and associated evidence. The schema can represent timing and request details useful for a waterfall.

The main crawl's final diagnostics conversion does not supply every detailed timing/body field supported by that schema. Some records contain missing or placeholder timing information. The dashboard waterfall therefore distinguishes recorded timing from unavailable timing; the existence of a waterfall component is not evidence of full DevTools-quality collection for every adapter.

Request/response-body capture is disabled by default. Browser WebSocket monitoring is metadata-oriented, not a guarantee of complete message payload recording.

### 8.4 Event bus utility

[event-bus.ts](src/evidence/event-bus.ts) implements subscriptions, filtering, queued asynchronous delivery, bounded buffering, and priority-aware dropping. This is separate from the dashboard event manager. It is supporting infrastructure, not the central bus through which all current crawler telemetry is routed.

### 8.5 Vision and OCR

[diff.ts](src/vision/diff.ts) compares decoded PNG pixels with configurable channel thresholds, minimum changed ratio, and ignored mask regions. It returns the changed pixel count/ratio and bounding rectangle. Different dimensions count as a full change. It can translate a visual difference into a signal.

[ocr.ts](src/vision/ocr.ts) defines an OCR provider and a Tesseract CLI implementation using TSV output. OCR spans become **LOW-confidence** universal nodes. OCR-only text does not become permission to click arbitrary screen coordinates.

OpenCV and PaddleOCR are probed as optional installed toolchains; they are not bundled, fully integrated visual-action engines. These utilities and their tests should be distinguished from automatic OCR use in every production crawl.

## 9. Analysis, findings, reports, and baselines

### 9.1 Deterministic Level 1 analysis

[src/brain/analysis/level1/](src/brain/analysis/level1/) contains a rule registry and seven rule families:

| Rule family | Evidence considered |
| --- | --- |
| Uncaught exception | Runtime exception records |
| Console error group | Repeated/normalized console error messages |
| Network failure | Failed transport/request evidence |
| HTTP error response | Contextual HTTP error responses |
| Navigation failure | Failed navigation evidence |
| Repeated failure | Recurring failures across observations |
| Capability failure | Missing or failed required capabilities |

The analysis API supports confidence filtering, enabled/disabled rules, deduplication, and evidence merging. Rules are deterministic; they do not need an external AI provider. Configuration support in the rule API and UI does not imply every profile option is propagated by all callers.

### 9.2 Findings and baseline identity

[baseline.ts](src/brain/baseline.ts) builds stable finding signatures from canonical, redacted content, excluding volatile timestamps. Weak identity produces review requirements. A missing prior finding becomes a fixed candidate only when the current run completed and the relevant element was actually tested; absence from an incomplete crawl is not proof of a fix.

Phase 6 uses [diagnosis.ts](src/brain/diagnosis.ts) to convert Level 1 findings through the same canonical `find_` identity path in live crawls, saved-evidence analysis, and report reconstruction. The identity excludes per-run action/diagnostic IDs, URL query strings, and repeated-occurrence counts. Findings with the same identity in one result merge their evidence references and reproduction paths. A changed rule title, endpoint path, or target identity can still change the finding ID.

Each current finding carries a failure class (`application`, `automation`, `environment`, or `inconclusive`), certainty (`observed`, `likely`, or `hypothesis`), recorded facts, and explicitly qualified explanations. An HTTP or UI signal with unknown ownership remains inconclusive; attribution confidence and independent reproduction are separate fields. Legacy reports without these fields receive a conservative projection when rendered or served through the dashboard.

Dashboard triage updates are persisted independently from the original report. Marking a finding's workflow status does not rewrite the underlying evidence or turn an inferred explanation into an observation.

### 9.3 Enrichment and external LLMs

[deterministic.ts](src/enrichment/deterministic.ts) groups findings and produces explanation/remediation/reproduction material without an external provider. [external.ts](src/enrichment/external.ts) supports an OpenAI-compatible chat-completions provider. Its outbound package contains generated finding/evidence aliases and closed-set classification values; raw target URLs, screenshots, DOM, network bodies, finding titles, and error text are excluded. The provider enforces a 50-finding limit, configured byte and time limits, response size limits, and rejection of unknown finding or evidence aliases.

Enrichment does not authorize UI actions or replace the authoritative report. It is an additional interpretation layer. Screenshot/DOM/network-sharing flags declared in configuration are not evidence that all those payload paths are implemented.

The dashboard's L2 setting and CLI crawl profiles now invoke [orchestrator.ts](src/enrichment/orchestrator.ts) after a crawl that was not blocked. The preset carries provider, model, optional HTTPS endpoint, key environment-variable name, byte budget, and timeout. External keys stay in the process environment, never in the preset. Successful advisory output is stored separately in `report.enriched.json` and `bugs.enriched.md`; every eligible enabled run records `report.enrichment-status.json`. Provider errors leave the Level 1 report and crawl result usable and appear as a failed advisory status in Findings. Worker artifacts are transferred and checked against the authoritative report before presentation. The saved-evidence `analyze` command also preserves Level 1 output if external enrichment fails and selects the configured key variable correctly.

The external package deliberately omits arbitrary diagnostic prose, so provider suggestions have limited context and must be treated as hypotheses. Screenshot, DOM, and network-body sharing remain unsupported even when legacy sharing flags are present; the run records that limitation.

For OpenRouter's free route, set `OPENROUTER_API_KEY` in the environment of the API process or remote worker, then select **OpenRouter free** in New Crawl. This sets model `openrouter/free` and uses `https://openrouter.ai/api/v1/chat/completions`. A pinned model ID ending in `:free` is also accepted; billable model IDs and custom endpoints are rejected for this provider. The key is never saved in a crawl preset. A crawl with no Level 1 findings records a skipped Level 2 status; a missing key, rate limit, malformed model reply, or provider outage records a failed advisory status while retaining Level 1 results. The separate CLI command also accepts `dpcrawl enrich report.json --provider openrouter-free`. Free model availability and rate limits are set by OpenRouter and can change.

### 9.4 Reports

[src/brain/report/](src/brain/report/) renders JSON, HTML, and Markdown. JSON preserves the structured result; the human-readable renderers show coverage, findings, evidence, and limitations with escaped content.

All three current report formats and the findings API carry the same finding ID, failure class, certainty, and direct evidence references. The dashboard no longer generates unsupported impact or root-cause claims from severity alone. The remote-worker artifact transfer rebases every file-path evidence reference in the finding, including additional references.

The CLI report command can use a saved report or reconstruct one from evidence. Reconstruction is lossy: fallback coverage/completion/safety fields are synthesized because the original engine result is missing. A reconstructed report should not be treated as proof that a fully protected crawl completed successfully.

[report-service.ts](src/dashboard/server/report-service.ts) creates dashboard report records and downloadable artifacts. Report generation is an operation over existing crawl data; it does not rerun the application.

### 9.5 Comparison and baselines

[compare.ts](src/commands/compare.ts) compares findings, coverage, console groups, exceptions, network records, and screenshots. Findings can be new, resolved, persistent, or regressed. It prefers saved report data and can fall back to L1 reconstruction. Screenshot comparison uses the PNG utilities rather than AI interpretation.

The dashboard stores named baseline records pointing to source sessions and comparison records pointing to outputs. Compatibility warnings can identify platform/entry-point differences. A baseline is a reference run, not a copy of the target application's database.

The `accept` command emits reviewable acceptance suggestions; it does not silently rewrite the baseline with every current finding.

## 10. CLI, scenarios, and Git impact

### 10.1 Command inventory

[src/cli.ts](src/cli.ts) registers 13 commands using Commander:

| Command | Implemented responsibility |
| --- | --- |
| `doctor` | Validate profile, dependencies, permissions, and safety capabilities |
| `inspect` | Discover the target without executing the crawl's click queue |
| `run` | Execute a controlled crawl and write outputs |
| `auth` | Configure/capture authentication; interactive caveats apply |
| `accept` | Produce baseline acceptance suggestions for review |
| `scenario` | Run explicit scenario steps |
| `enrich` | Add deterministic or external-provider explanations |
| `validate` | Parse configuration and report profile, safety, URL, and baseline warnings without crawling |
| `capabilities` | Report adapter capabilities |
| `report` | Render report artifacts from saved run information |
| `analyze` | Run evidence analysis, including the optional L2 path |
| `compare` | Compare baseline/current run artifacts |
| `git-impact` | Infer route/feature scope from repository changes |

`run` supports a profile/config file, output override, headed browsing, manual feature include/exclude paths, Git-derived scope, and fail policies `none`, `new`, `any`, `high`, or `critical`. A blocked run yields exit code 2; a matching findings policy yields exit code 1; otherwise the normal successful path yields 0.

### 10.2 Scenario runner

[schema.ts](src/scenarios/schema.ts) validates scenario steps; [runner.ts](src/scenarios/runner.ts) resolves selectors by stable key, test ID, element ID, role, or name. Steps include supported actions, value selection/filling, and assertions such as presence and location. Stop-on-failure is the default.

Scenarios retain safety and retry constraints. They provide an explicit workflow/assertion mechanism, but do not constitute a recorder that can infer every business workflow from the application automatically.

### 10.3 Feature scope and Git impact

[git-impact.ts](src/dashboard/server/git-impact.ts) reads a local Git checkout on the **API machine**, including uncommitted changes. It also accepts a public `https://github.com/OWNER/REPO` URL and reads committed change metadata from GitHub. With no base ref, the GitHub path analyzes the latest commit on the default branch; with base and optional head refs, it compares those refs. Remote analysis never sees uncommitted changes or clones/runs the repository. GitHub API reachability and rate limits apply; private repositories are not supported by this URL path. Oversized comparisons fail instead of silently returning a partial scope.

In **New Crawl → Scope → Suggest from Git Changes**, enter the local path or public GitHub repository URL. To inspect a specific commit, enter its SHA as **Head ref or commit SHA** and leave Base blank. To inspect all changed files in a pull request, enter its numeric **PR number** and leave Base and Head blank. A base/head pair compares refs. Click **Analyze Git Impact**, then check the displayed source, PR number or commit refs, changed files, and inferred paths. **Apply Suggested Scope** copies nonempty include paths into the crawl configuration. If no paths are inferred, inspect the affected areas and enter include paths only if the running target exposes matching routes; an empty list means unrestricted crawling. The crawler still needs a separately configured, running target application at its Entry Point. A repository URL alone cannot start or inspect that application.

PR analysis reads the pull request's base/head commit metadata and paginated changed-file list from GitHub. It rejects pull requests with at least 300 changed files rather than silently suggesting an incomplete scope. GitHub API access is unauthenticated; private repositories and rate-limited requests require a local checkout or a later authentication integration.

For monorepos and Expo/React Native projects, Git impact groups changed files by function directory and screen area and lists changed `*Screen` files separately. These names are inferred from file paths, not verified user-facing functions or browser routes. For example, Pet-Care PR #8 yields authentication, pets, appointments, bookings, and admin areas but no URL include paths. The scope action stays disabled rather than converting screen names into fake routes. To run a function-scoped crawl of an Expo app, a separate screen-aware mapping or operator-defined workflow is still required; the current crawler's `includePaths` filter matches navigation paths, not React Navigation screen identities.

A repository can match the running crawl target and still yield no suggested paths. DP-crawler PR #2 changes crawler adapters, fixtures, tests, and infrastructure without matching the supported browser page-route conventions. The result groups those code areas and reports that no URL scope can be derived; it does not show Expo-specific advice unless changed screen files are present. Selecting a smaller UI-route change set or entering known target paths is necessary for a route-limited crawl.

These route mappings are **inferred**. They are not an AST dependency graph, a proven mapping from every changed function to a page, or a guarantee that all affected behavior was tested. Dynamic routes and shared utility changes require interpretation.

## 11. Dashboard backend and API

### 11.1 Server composition

[server.ts](src/dashboard/server/server.ts) composes Fastify with CORS, Helmet, selected route rate limits, static serving, and WebSocket support. [index.ts](src/dashboard/server/index.ts) listens on `127.0.0.1:4170` by default, with `DPCRAWL_API_HOST` and `DPCRAWL_API_PORT` overrides.

The main services are:

| Service | Role |
| --- | --- |
| `DashboardStorage` | Persist metadata and event/request files |
| `CrawlManager` | Convert presets, preflight, start/cancel crawls, update sessions, write reports |
| `DashboardEventManager` | Sequence events, retain a bounded in-memory history, persist and broadcast |
| `InputRequestManager` | Suspend/resume human-gated interactions through promises and timers |
| Evidence/report services | Locate artifacts, supply metadata/content, generate reports |
| Capability registry | Describe host availability, supported/unverified capabilities, reasons |
| Worker manager | Register/authenticate workers, schedule compatible jobs, track lifecycle |
| Git impact service | Derive suggested feature scope from a local Git checkout or committed changes in a public GitHub repository |

Responses use a success/data/error/timestamp envelope. Errors include codes/messages and correlation information where applicable. Zod validates incoming schemas. When a built frontend exists, the server can serve its assets and non-API SPA routes.

### 11.2 Crawl manager lifecycle

The manager creates a session record, starts local asynchronous work, holds an `AbortController`, injects an input provider when enabled, and calls `runCrawl`. Event callbacks update progress, counters, graph/evidence information, and connection-visible state. Browser frames are forwarded without persisting each image as an event.

Session status distinguishes `queued`, `starting`, `running`, `cancelling`, `cancelled`, `completed`, and `failed`. These dashboard lifecycle states are not the same enum as the core report's three completion statuses.

Session updates are serialized within the manager to reduce overlapping writes. Finalization writes JSON/HTML/Markdown reports, updates the session, and cleans up pending input/active-run state. Restarting the server does not restore the in-memory browser session, abort controller, or suspended input promise.

### 11.3 HTTP API inventory

All paths below are relative to the API host. This table groups the implemented route families; request details are defined in [schemas.ts](src/dashboard/shared/schemas.ts) and [types.ts](src/dashboard/shared/types.ts).

| Routes | Operations |
| --- | --- |
| `/api/health`, `/api/system/status`, `/api/capabilities` | Health, host/connection information, capability matrix |
| `/api/projects`, `/api/projects/:id` | List/create/read/update/delete projects |
| `/api/crawls`, `/api/crawls/:id` | List/create/read sessions |
| `/api/crawls/preflight` | Validate/probe a proposed configuration |
| `/api/crawls/:id/cancel` | Request cancellation |
| `/api/crawls/:id/pause`, `/resume` | Explicit unsupported responses (501) |
| `/api/crawls/:id/events`, `/graph` | Read event history and behavior graph |
| `/api/safety/evaluate-url` | Evaluate a proposed URL against configured rules |
| `/api/crawls/:id/input-requests` | List session input requests |
| `/api/crawls/:id/input-requests/:requestId` | Read/cancel a request |
| Same request path plus `/respond` or `/skip` | Submit values or skip |
| `/api/crawls/:id/evidence` | List evidence for a session |
| `/api/evidence/:id`, `/api/evidence/:id/content` | Evidence metadata and content |
| `/api/findings`, `/api/crawls/:id/findings` | List/filter findings |
| `/api/findings/:id` | Read finding and update triage |
| `/api/crawls/:id/network`, `/:requestId` | Network listing and details |
| `/api/reports`, `/api/reports/:id`, `/:id/download` | Create/list/read/download reports |
| `/api/baselines`, `/api/baselines/:id` | Create/list/read baseline references |
| `/api/comparisons` | Create/list comparisons |
| `/api/workers`, `/api/workers/register`, `/api/workers/:id` | List/register/read workers |
| `/api/workers/:id/heartbeat`, `/revoke` | Worker liveness and revocation |
| `/api/worker-jobs` | List/create jobs |
| `/api/worker-jobs/:workerId/poll`, `/:jobId/complete` | Worker assignment/result lifecycle |
| `/api/git/impact` | Analyze repository changes |
| `/api/search` | Search available dashboard entities |
| `/api/notifications`, `/api/notifications/:id/read` | List and acknowledge notifications |

### 11.4 WebSocket event flow

- `/ws/crawls/:id?since=<seq>` supplies session events and replay after a sequence number.
- `/ws/events` supplies global notifications/events, including pending input visibility.

[event-manager.ts](src/dashboard/server/event-manager.ts) maintains per-session sequence numbers and a bounded 5,000-event memory buffer. Ordinary events are appended to JSONL; live frames are volatile. Persistence is asynchronous, and append failures are caught, so this is not a transactional durable message broker.

The session socket subscribes before replay and buffers concurrent live messages to avoid the straightforward replay/live race. Replay is chunked, and heartbeat pings maintain connection health. Global reconnect replays pending input requests rather than the complete global event history.

The frontend socket client reconnects with exponential backoff and jitter, batches normal events at roughly 150 ms, and delivers frames immediately. The hook deduplicates events, tracks sequence progress per session, bounds client-side history, invalidates relevant queries, and uses polling as a fallback. API health and WebSocket connection state are displayed separately.

## 12. Persistence and the PostgreSQL question

**No PostgreSQL database is implemented in the current system.** There is no PostgreSQL client/ORM-backed persistence path, relational schema, or migration system in the reviewed runtime. The dashboard uses [DashboardStorage](src/dashboard/server/storage.ts), and the crawler writes filesystem evidence.

The default dashboard data root is `.dpcrawl-dashboard`, configurable with `DPCRAWL_DASHBOARD_DATA_DIR`:

```text
.dpcrawl-dashboard/
  projects.json
  sessions.json
  finding-triage.json
  reports.json
  baselines.json
  comparisons.json
  notifications.json
  workers.json
  worker-tokens.json          # Stored worker-token hashes
  worker-jobs.json
  sessions/<sessionId>/
    events.jsonl
    input-requests.json
  runs/<sessionId>/
    report.json
    report.html
    bugs.md
    evidence/<runId>/...      # Web adapter screenshot files
    <runId>/...               # Evidence store run directory
  reports/...
```

Most top-level JSON replacements use a temporary file and rename. Events use append-only JSONL. Input-request persistence has a separate write path. Reports, screenshots, comparison outputs, and optional bodies remain files referenced by metadata.

This design allows a local installation to run without operating a database service and keeps artifacts easy to inspect. Those are consequences of the implementation; the source does not establish a historical architectural decision to reject PostgreSQL.

Current tradeoffs are significant:

- Whole collection files are loaded and rewritten rather than queried through database indexes.
- Atomic rename prevents partial replacement, but does not provide transactions across collections.
- Concurrent read/modify/write operations can lose updates without a broader lock/transaction mechanism.
- Multiple API processes sharing the directory are not a supported transactional deployment model.
- Some read errors and parse failures return empty defaults, which can hide damaged data.
- Active crawls, live images, input promises, and connections are not recoverable runtime state after restart.
- There is no implemented database migration, retention service, or complete backup/restore workflow.

PostgreSQL could later hold projects, sessions, triage, jobs, and indexed event metadata, while large artifacts stay in files/object storage. That would be a future design change, not a description of what exists today.

## 13. Dashboard frontend

### 13.1 Stack and data flow

[dashboard/package.json](dashboard/package.json) defines React 19, React Router, TanStack Query/Table/Virtual, Zustand, React Hook Form with Zod, Radix components, Lucide icons, Recharts, React Flow, drag-and-drop utilities, a zoom/pan viewer, and Sonner toasts. Vite builds the application with feature/vendor chunks and source maps.

[router.tsx](dashboard/src/app/router.tsx) lazily loads primary screens through Suspense. [providers.tsx](dashboard/src/app/providers.tsx) supplies query and UI providers. [client.ts](dashboard/src/services/api/client.ts) wraps the API envelope/errors and aggregates paginated collections where a screen needs complete results; it retains filters and does not silently present a failed partial fetch as a complete aggregate.

Server data belongs in TanStack Query. UI preferences and transient state belong in [ui-store.ts](dashboard/src/stores/ui-store.ts). Theme, density, sidebar state, and the new-crawl draft have local persistence. Settings profiles and webhook definitions are currently in-memory UI collections; they are not a completed backend profile/webhook service.

### 13.2 Screens and implemented behavior

| Screen / route | Main behavior |
| --- | --- |
| Overview `/` | Real session/finding aggregates, attention indicators, health, severity distribution, platform distribution, history-based trends, recent crawls |
| Projects `/projects` | Project list/create/manage and links to associated sessions |
| Project detail `/projects/:projectId` | Project context and related crawl data/actions |
| New Crawl `/crawls/new` | Five-step target/scope/capture/safety/review wizard, summary, presets/import/export, preflight, feature/Git scope |
| Crawl History `/crawls` | Filterable session history and navigation into runs |
| Live Monitor `/crawls/:sessionId` | Status/elapsed time, counters, latest browser image, timeline/logs/screenshots/network/findings/graph/input workspaces, cancel |
| Evidence Explorer `/evidence` | Evidence filtering, lazy image gallery, metadata, enlarged/zoomed viewing, comparison |
| Findings `/findings` | Severity/filter controls, master/detail information, observed/inferred presentation, triage and Kanban view |
| Network Inspector `/network` | Request table, status/details, recorded-timing waterfall and export |
| Reports `/reports` | Generate, inspect, and download report artifacts |
| Baselines `/baselines` | Save reference runs and compare available sessions |
| Workers `/workers` | Host/capability/liveness visibility and worker/job management |
| Settings `/settings` | Appearance/preferences, configuration UI, diagnostics and capability matrix |
| Input Center | Global shell sheet/indicator/modal; not a standalone route |
| Component catalog `/dev/components` | Development-only component showcase |

The Live Monitor virtualizes logs and offers filtering so large histories do not render every row at once. Its browser preview is based on actual frame/screenshot evidence; unsupported capture should remain an honest empty state. Pause is not made functional by displaying a control.

The Network Inspector only has the precision supplied by captured records. Findings trends require historical data. A chart component must not manufacture timing, severity, or outcome values to fill space.

### 13.3 Shared UI system

[tokens.css](dashboard/src/styles/tokens.css) and [globals.css](dashboard/src/styles/globals.css) centralize the visual system: layered surfaces, borders, text hierarchy, accents, status/severity/chart colors, spacing, focus states, typography, and reduced-motion behavior. Inter is used for UI text and JetBrains Mono for technical content. Metrics and durations use tabular numerals.

Shared implementation includes:

- [Badges.tsx](dashboard/src/components/common/Badges.tsx): status, severity, capability, and platform presentation.
- [MetricCard.tsx](dashboard/src/components/common/MetricCard.tsx), [ChartCard.tsx](dashboard/src/components/common/ChartCard.tsx), and [PageHeader.tsx](dashboard/src/components/common/PageHeader.tsx): consistent hierarchy and containers.
- [States.tsx](dashboard/src/components/common/States.tsx): reusable loading/empty/error presentation.
- [DataTable.tsx](dashboard/src/components/data-display/DataTable.tsx): shared sorting, table interaction, and row behavior.
- [components/ui/](dashboard/src/components/ui/): buttons, inputs, selects, segmented controls, popovers, tooltips, sheets, progress, live regions, toasts, and input-request controls.
- [AppShell.tsx](dashboard/src/components/layout/AppShell.tsx): sidebar, header, content scrolling, connection/input indicators, and responsive navigation.
- Command palette, keyboard shortcuts, notification center, details panels, confirmation dialog, timeline, filmstrip, graph, comparison viewer, and waterfall.

The shell separates the persistent header from the scrolling main content to avoid content being hidden behind it. Light/dark/system preferences, compact density, responsive navigation, keyboard focus, accessible names/live announcements, and reduced-motion handling are part of the implementation. Automated axe checks are useful evidence, but do not establish complete WCAG conformance for every dynamic state.

## 14. Workers and distributed execution status

[worker-manager.ts](src/dashboard/server/worker-manager.ts) implements worker registration, generated bearer credentials with stored hashes, heartbeat/liveness tracking, capability-based matching, revocation, job assignment, completion, and timeout handling. Worker records distinguish online/idle/busy/offline states and include host/adapter capability information.

There are two worker implementations:

| Worker | What actually executes |
| --- | --- |
| [Node local worker](src/dashboard/worker/local-worker.ts) | Registers, probes host capabilities, polls for saved project presets, runs `runCrawl` on its host, relays progress and input requests, and uploads report/evidence artifacts for server verification |
| [Windows worker](native/windows-worker/) | Registers/authenticates and performs helper/desktop capability work; job execution does not run the full crawler and stream its artifacts |

The server rejects a worker's completion claim until the uploaded run manifest, evidence streams, screenshot hashes, report target, and configuration hash verify. Worker loss marks the job `unknown` and its crawl session `interrupted`; no action is replayed. Queued remote jobs survive a dashboard restart and can be assigned when a compatible worker connects.

The normal dashboard crawl manager still runs local dashboard crawls directly. The Node worker path now executes actual remote crawls. The separate native Windows helper worker does not implement the same full run/artifact protocol; fleet wide scheduling, durable artifact retry, and multi process storage coordination remain limitations.

## 15. Tests, CI, and verification

### 15.1 Test structure

| Suite | Main purpose |
| --- | --- |
| Architecture | Enforce brain/model dependency boundaries |
| Unit | Brain policy, behavior graph, CLI, dashboard services, transport, scenarios, enrichment, vision, Git scope, workers |
| Contract | Adapter shape, capabilities, unsupported behavior, platform prerequisites |
| Determinism | Stable identities and repeatable report behavior |
| Safety | Deny rules, origin/process boundaries, blocked effects, platform-specific restrictions |
| Integration | Real web fixtures and available Electron/native interaction paths |
| Frontend component tests | Shared UI, input modal behavior, live hooks, pagination, polish/accessibility interactions |
| Playwright | Browser flows, responsive visual snapshots, light/dark themes, axe checks |

The web fixture suite includes 23 behavior scenarios plus saved session-storage replay coverage. Other fixtures cover Electron, Windows UI technologies, Tauri/WebView environments, macOS AppKit, and Java Swing/JavaFX. These are controlled test applications, not evidence that every third-party target is supported.

Native integration coverage depends on platform, installed runtimes, desktop state, and permissions. A test that confirms an unavailable environment is rejected can pass without successfully controlling a native application. Opt-in interactive suites must be interpreted separately from general CI success.

### 15.2 CI

[.github/workflows/](.github/workflows/) contains web, macOS, Windows, and opt-in interactive Windows workflows. They provision appropriate Node/browser/.NET/Java/Swift dependencies, build fixtures/helpers, and run the relevant test groups. Interactive Windows validation uses a suitable self-hosted desktop environment; ordinary headless runners cannot prove unlocked desktop automation.

### 15.3 Phase 9 verification on the macOS development host

The following commands used Node.js 24, pnpm 10.10.0, and the repository-required `rtk` wrapper. Playwright started an API with an isolated temporary data directory; it did not use saved operator projects or crawls.

| Check | Actual result |
| --- | --- |
| `rtk pnpm typecheck`, `rtk pnpm build`, `rtk proxy pnpm exec vitest run --minWorkers=1 --maxWorkers=1` | Passed: root strict TypeScript, ESM/declaration build, **48 test files and 201 tests** |
| `rtk pnpm dashboard:build` | Passed: frontend TypeScript and Vite production build |
| `rtk pnpm dashboard:test` | Passed: **7 test files and 15 tests** |
| `rtk proxy env DPCRAWL_E2E_PORT=4207 pnpm dashboard:e2e -- --project=chromium --workers=2 --retries=0` | Passed: **176 Chromium tests** covering real crawl, GitHub URL, commit and PR selection, input response, visual snapshots, responsive routes, keyboard behavior, and axe scans |
| `rtk proxy env DPCRAWL_E2E_PORT=4211 pnpm dashboard:e2e -- --project=chromium --workers=1 --retries=0 git-impact.spec.ts` | Passed: **5 Git impact browser tests**, including React Native PR screen display and disabled URL scope |
| `rtk proxy git diff --check` | Passed: no whitespace errors |

The route review captures 13 primary route/states, including the unavailable Live Monitor and Input Center, in both themes at 1440, 1280, and 1024 pixels. It checks headings, horizontal overflow, WCAG 2.2 AA axe rules, and 78 screenshots. The separate responsive suite checks 62 screenshots at desktop, tablet, mobile, and theme/control states. The real-crawl E2E test checks a populated Live Monitor, screenshot and log evidence, an input request, and serious/critical axe violations. Git impact E2E checks URL analysis, empty suggestions, PR screen display, and inline API errors. Chromium/macOS baselines are in `dashboard/e2e/polish.spec.ts-snapshots/` and `dashboard/e2e/visual.spec.ts-snapshots/`; the host-dependent macOS native availability badge alone is masked. A parallel root test run hit interactive macOS/Java fixture contention; the three native checks and the complete 201-test suite passed with one worker, without changing assertions.

The review found and fixed an unavailable Live Monitor route with no page heading or recovery path, plus an unnamed log-level select in the populated monitor. Its error-state visual test now waits for the actual API result instead of recording a loading skeleton. Manual screenshot inspection sampled Overview dark, New Crawl light at 1024 pixels, and the Live Monitor error state; the automated screenshot and axe assertions cover the remaining route/width combinations. No horizontal overflow or serious/critical axe violations remained in the exercised states.

Firefox and WebKit executables were not installed on this host, so this run does not establish those browser results. Windows UIA and Windows Tauri interaction require a Windows interactive desktop. macOS AX/Tauri integration tests can pass by verifying a safe block when Accessibility permission is absent; their pass count alone does not prove successful native interaction. No third-party account login or live OpenRouter call was used in this release check.

## 16. Known limitations and implementation gaps

The following are specific observations from the reviewed source. Some are explicit unsupported features; others are wiring defects or correctness risks. They are not all equivalent in severity.

| Area | Source observation | Practical consequence |
| --- | --- | --- |
| Dashboard safety conversion | Fixed in Phase 1: flat profile mapping preserves deny rules and explicit request exceptions; preview uses the same guard | The endpoint editor uses exact method/path matching; legacy core rules retain their existing matching mode |
| Environment verification | Fixed in Phase 1: wizard exposes verification and engine requires both verification and mutation permission | Default remains `NONE`; checking the test-environment box alone does not allow login POSTs |
| Dashboard platform conversion | Fixed in Phase 1: host-aware platform mapping and adapter validation; Electron/Tauri endpoint field exposed | Correct mapping does not add unavailable native capabilities; preflight reports those limitations |
| Other wizard settings | Several timeout/page/capture/policy fields are not mapped into core execution | Stored configuration and effective behavior can differ |
| Login semantics | Input approval and request authorization are separate; generated credentials are not real credentials | Login can remain blocked or rejected even after fields were filled |
| Outcome semantics | DOM reaction can produce `PASS` while `expectedBehaviourVerified` is false | Interaction success must not be presented as business success |
| Interactive auth capture | Fixed in Phase 1; capture and origin-scoped replay tested with real Chromium | Actual account validity still depends on the target and configured authenticated selector |
| CDP compatibility methods | Cookie/local/session-storage round-trip is verified; some other context APIs remain incomplete | Playwright-shaped methods do not guarantee equivalent functionality |
| Trace artifacts | Phase 2 connected bounded CDP JSON metadata, normalized events, actions, correlations, and artifact references to saved evidence | This is not a Playwright trace ZIP; full protocol payloads are deliberately unavailable |
| Worker execution | Assigned workers now call the crawler locally, stream selected progress/input events, upload report and evidence artifacts, and require manifest/hash verification before completion | Each artifact is limited to 64 MiB; remote worker connections require HTTPS; saved auth paths and token environment variables must exist on the worker host |
| macOS Tauri | Verified native AXUIElement fallback can inspect accessible shell controls | No WKWebView renderer automation or Rust invoke interception; Accessibility trust and a matching process are required |
| Pause/resume | API returns 501 | Only cooperative cancellation is implemented |
| Recovery | Startup reconciles queued/active sessions as `interrupted`, cancels orphaned input requests, and reads the last durable action dispatch checkpoint | Browser state and pending input values are not restored; actions, including login and mutations, are never replayed automatically |
| Target-window notifications | Input UI exists in dashboard components | Operator watching only the target does not receive the dashboard modal there |
| Live-frame privacy | Interactive-input sessions, explicit-mask sessions, and sessions with screenshots disabled suppress volatile frames; the web CDP adapter pixel-masks detected sensitive elements in other live frames | Unmarked sensitive text elsewhere in the viewport cannot be identified reliably without additional detection; do not treat these previews as safe for unrestricted sharing |
| Evidence streams | Phase 2 wires normalized diagnostics, action correlations, and bounded body-free CDP network/navigation metadata | Raw metadata is a selected subset; complete protocol payload export remains unavailable by design |
| Network timing | Diagnostic conversion cannot populate all modeled timing fields | Full waterfall fidelity is unavailable for some runs/adapters |
| Exploration scheduling | Newly actionable controls are explored in their discovered state; persistent controls are not clicked again for every UI change | A disappeared menu/dialog state may remain `NOT_TESTED` if it cannot be safely restored |
| State restoration | Web return-to-entry is not data rollback; many adapters do not restore | Actions can leave persistent effects or make later exploration incomplete |
| L1 finding identity | Canonical IDs are stable for the same rule/title/target, excluding volatile action IDs, query strings, and occurrence counts | A changed diagnostic title or endpoint path can legitimately create a new identity |
| Reconstructed reports | Fallback fields are synthesized from incomplete artifacts | Reconstruction cannot establish original coverage/safety/completion guarantees |
| L2 configuration | The dashboard passes Level 2 provider settings into crawl execution and records skipped, completed, or failed advisory status | A selected provider needs a key on the executing host; a checkbox alone does not prove enrichment completed |
| Settings profiles/webhooks | UI collections are in memory; backend delivery/persistence is absent | These are not durable profiles or working webhook integrations |
| Settings adapter names | Some profile UI labels use legacy adapter names | Saved/edited UI profiles need normalization before core use |
| Persistence | Whole-file JSON, partial serialization, no cross-collection transactions | Concurrency, multi-process access, corruption, and scale have limits |
| Dashboard security | No human-user auth/RBAC/tenancy | Current local operator boundary must not be mistaken for hosted-service security |
| Vision/toolchain support | OCR/diff/probe utilities exist without universal execution wiring | The crawler is not a general image-driven agent |

The nine-phase delivery plan is summarized in section 16.2. The rows above describe current limits, including restrictions that intentionally remain after implementation.

### Privacy and redaction follow-up against the agreed nine-phase plan

The web CDP screenshot method now applies opaque pixel masks to matched sensitive controls, including password and configured mask selectors. Invalid or unresolved mask selectors block capture. When a matched mask is present, PNG is used even if JPEG was requested, and the metadata reports the actual format. The same rule applies to the basic screenshot path and to the volatile live-frame path. Disabling screenshot capture also disables live-frame emission.

Submitted interactive-input values are kept in memory for the current crawl and removed from subsequent dashboard events, persisted text evidence, and the returned report. Further screenshots are suppressed after a non-empty interactive value is submitted because the target could echo it outside a maskable control. Request bodies are represented only by redaction and size metadata; sensitive header names are redacted even when their values do not match a token pattern. Tests exercise a seeded password in a plain console message, saved artifacts, reports, screenshot pixels, live-frame pixels, and invalid masks.

Electron renderer and Windows Tauri WebView captures now use the same validated DOM mask resolver as web CDP. The macOS AX, Windows UIA, and Java native helpers have no verified masking contract, so their adapter sessions advertise screenshots as unsupported, refuse helper PNG capture, and report the limitation in the crawl result. The external enrichment provider now sends only generated finding aliases and validated category/severity values; arbitrary finding text and target IDs from independently supplied reports cannot cross that boundary.

Under the agreed nine-phase plan, Phase 3's supported capture and external-sharing paths now have a fail-closed policy. Native screenshot capture remains unavailable until equivalent masking is implemented and tested on the corresponding host OS. CDP selector masks are not a general visual-secret detector: arbitrary text drawn in canvas, images, or unmarked page regions may remain visible. Operators should disable screenshot capture for targets that display such content; live frames then stop too. Platform-specific screenshot verification on Windows and native macOS remains a release-validation limitation.

### Exploration and state handling against the agreed nine-phase plan

The queue identifies safe actions by control, action, and state fingerprint, while login gates, form submissions, and risky actions remain once per run. A hidden gate removed from the queue can be reconsidered when it becomes actionable; no action was dispatched in the hidden state. Web state fingerprints include closed-set selected, expanded, checked, and pressed flags, so tabs and dialogs can change state without changing their control IDs. Newly revealed controls are prioritized. The crawler verifies stale queued controls and tries adapter restoration followed by allowed URL navigation when needed; failed recovery is recorded as `RESTORE_FAILED` rather than silently treating the action as tested.

`maxDepth`, `maxPages`, `maxInteractions`, `maxRunMinutes`, and per-state rediscovery bounds are enforced in the engine. The dashboard and remote worker both pass `maxPages`; CLI profiles default it to 50. Newly discovered controls beyond a page or depth bound receive `NOT_TESTED`, and the run reports `LIMIT_REACHED`. A rediscovery guard records a limitation; it marks the run `LIMIT_REACHED` only if it leaves new controls unexplored. Tests cover tab/dialog rediscovery, hidden login gates, navigation, failed restoration, and each newly wired bound. State restoration remains adapter-dependent; the crawler does not replay prior consequential UI actions to reconstruct a page.

### 16.1 Configured expected workflow results

A crawl profile can specify `successCriteria` for an action key copied from an earlier report. Each rule requires an expected URL path, a visible `data-testid`, or an explicit selected/expanded/checked/pressed state marker. Supplied checks are combined:

```json
{
  "successCriteria": [
    {
      "actionKey": "el_0123456789abcdef",
      "expectedPath": "/dashboard",
      "expectedVisibleTestId": "dashboard-home"
    }
  ]
}
```

The rule belongs at the profile root in CLI JSON, or in the New Crawl review step in the dashboard. Every supplied check must match the state discovered after that action; URL path checks also require the target's HTTP origin. `VERIFIED` means those explicit observations matched; `NOT_VERIFIED` means they did not or discovery failed; `NOT_CONFIGURED` means no rule was supplied. These statuses are separate from `PASS`, which still means the UI reacted. Rules whose action was never completed appear as report limitations. A matching URL and visible element do not prove unseen backend effects or account permissions. Form fields filled without a submit control are `NOT_TESTED`, not a verified submission.

### 16.2 Nine-phase completion matrix

| Phase | Delivered behavior | Verification and remaining boundary |
| --- | --- | --- |
| 1. Configuration and login | Safety and platform mapping, controlled authentication capture, scoped session replay, and explicit login blocking | Regression tests exercise real Chromium login and default-deny requests; account-specific login still depends on the target |
| 2. Evidence and trace | Bounded CDP metadata, normalized events, action correlations, artifact persistence, and report references | Saved-run tests cover referenced artifacts; no complete protocol-payload or Playwright ZIP trace export |
| 3. Privacy | Secret redaction, sensitive-element screenshot masks, suppressed unsafe live frames, and constrained enrichment payloads | Seeded-secret tests pass; native screenshots remain unavailable until masking is verified on each host |
| 4. Exploration | State-aware scheduling, consequential-action deduplication, rediscovery bounds, and explicit restoration failures | Multi-state fixtures pass; restoration cannot undo application data mutations |
| 5. Result verification | Expected URL/element/control-state checks, authenticated-state distinction, and supported baseline comparison | Explicit assertions are separate from interaction reaction; unsupported or unconfigured checks remain visible |
| 6. Diagnosis and reporting | Shared finding identity, classification, certainty, and evidence references across report formats and dashboard | Determinism and report tests pass; incomplete reconstructed reports remain lossy |
| 7. Level 2 analysis | Bounded redacted packages, provider configuration, timeout/response validation, and preserved Level 1 output on provider failure | Mock-provider tests cover success and failures; live external-provider availability and rate limits are outside repository control |
| 8. Embedded-app native fallback | Identity-gated Electron/Tauri renderer or native selection, actual adapter capabilities, and macOS Tauri AX fallback | Contract and available macOS checks pass; Windows interactive desktop and native permissions require their matching hosts |
| 9. Integration and release verification | Root/frontend checks, isolated Chromium browser flows, visual snapshots, and axe route scans | Results are recorded in section 15.3; native host and non-Chromium browser coverage are listed there explicitly |

## 17. Build and run instructions

### 17.1 Prerequisites

- Node.js 24 or newer.
- pnpm 10.10.0, as declared in the root package.
- A compatible Chromium installation for web crawling/testing.
- Platform-specific native tools and permissions only for the adapters being used.

Commands below use the repository's required `rtk proxy` wrapper. Run them from the repository root. They describe normal setup; this review did not reinstall dependencies.

```bash
rtk proxy pnpm install --frozen-lockfile
rtk proxy npm --prefix dashboard install
rtk proxy pnpm exec playwright install chromium
```

### 17.2 Development dashboard

Terminal 1:

```bash
rtk proxy pnpm api:dev
```

Terminal 2:

```bash
rtk proxy pnpm dashboard:dev
```

Open **http://localhost:5174**. [vite.config.ts](dashboard/vite.config.ts) proxies `/api` and `/ws` to **http://127.0.0.1:4170**. `api:dev` builds and launches the server; it is not a backend hot-reload watcher.

### 17.3 Built dashboard served by the API

```bash
rtk proxy pnpm build
rtk proxy pnpm dashboard:build
rtk proxy node dist/dashboard-server.js
```

Open **http://127.0.0.1:4170**. The built frontend must exist in `dashboard/dist` for static serving.

### 17.4 CLI

```bash
rtk proxy node dist/cli.js --help
rtk proxy node dist/cli.js doctor --config crawler.config.json --profile local
rtk proxy node dist/cli.js inspect --config crawler.config.json --profile local --out discovery.json
rtk proxy node dist/cli.js run --config crawler.config.json --profile local --headed --out reports
```

`crawler.config.json` and the `local` profile above are example names, not files created by this review. A minimal profile for an already-running local test application could be:

```json
{
  "profiles": {
    "local": {
      "target": {
        "platform": "web",
        "adapter": "cdp",
        "startUrl": "http://127.0.0.1:3000",
        "allowedOrigins": ["http://127.0.0.1:3000"]
      },
      "limits": {
        "maxDepth": 3,
        "maxInteractions": 200,
        "maxRunMinutes": 30
      }
    }
  }
}
```

Omitted safety settings retain their restrictive defaults. This example does not grant login POSTs, destructive actions, or remote-target access.

### 17.5 Validation commands

```bash
rtk proxy pnpm typecheck
rtk proxy pnpm build
rtk proxy pnpm test
rtk proxy pnpm dashboard:test
rtk proxy pnpm dashboard:build
rtk proxy pnpm dashboard:e2e
```

`pnpm check` combines root typecheck, build, and root tests. Dashboard build performs its own TypeScript build before Vite. Playwright needs its browser dependencies and uses [playwright.config.ts](dashboard/playwright.config.ts). Native interactive tests require the relevant OS/session setup; a cross-platform test command alone cannot provide that environment.

### 17.6 Environment configuration

| Variable | Purpose |
| --- | --- |
| `DPCRAWL_API_HOST`, `DPCRAWL_API_PORT` | Dashboard API binding |
| `DPCRAWL_DASHBOARD_DATA_DIR` | Dashboard metadata/artifact root |
| `CHROMIUM_PATH` | Explicit Chromium executable resolution |
| `DPCRAWL_SERVER_URL` | Server used by the Node worker |
| `DPCRAWL_WORKER_NAME` | Node worker display name |
| `OPENAI_API_KEY` | Default external enrichment provider credential |
| `DP_CRAWLER_LLM_API_KEY` | Alternative external enrichment credential when selected or when `OPENAI_API_KEY` is absent |
| `OPENROUTER_API_KEY` | OpenRouter free-route credential, set on the machine executing enrichment |
| `DPCRAWL_LLM_ENDPOINT` | Optional OpenAI-compatible HTTPS endpoint (loopback HTTP is allowed for local testing) |
| Profile-selected token environment variable | API-token authentication for a target |

Starting `pnpm worker:start` starts the Node worker that executes assigned saved presets. Set `DPCRAWL_SERVER_URL` for a non-default dashboard API; a remote host requires HTTPS and matching `DPCRAWL_WORKER_ENROLLMENT_TOKEN` on the API and worker. The worker host must have the target adapter and any referenced auth files or token environment variables available locally.

The repository root now has `.env.example`. Copy it to `.env` on each machine that needs a key, then set `OPENROUTER_API_KEY` there. `.env` is ignored by Git. `pnpm api:dev` and `pnpm worker:start` load that file at process startup with Node 24's `--env-file-if-exists`; restart after changing it. The dashboard frontend never receives the key. A direct CLI invocation must use `node --env-file=.env dist/cli.js ...` or an already exported environment variable.

## 18. Extension points and maintenance guide

To add a platform, implement the existing model contracts, report conservative capabilities, register the adapter, and add contract/safety/integration tests. Keep native driver imports out of brain/model. Use explicit unsupported results rather than optimistic capability claims.

To add a setting, trace it through the entire path: form field → shared request schema → preset record → `buildTargetDescriptor` → core schema/target → engine or adapter consumer → report/diagnostic evidence. Tests should verify effective behavior, not merely that the setting was serialized.

To add diagnostics, connect collection, redaction, evidence persistence, manifest metadata, API reading, and frontend presentation. A type or JSONL writer alone is not a finished feature. Preserve the distinction between observed data and inferred explanation.

To improve persistence or distributed execution, retain artifact references and event semantics while adding explicit execution ownership, cancellation, durable job transitions, result validation, and recovery. Do not mark a job completed until a real crawl result and its required artifacts exist.

Useful starting points for further maintenance are [crawler.ts](src/brain/crawler.ts), [config.ts](src/config.ts), [crawl-manager.ts](src/dashboard/server/crawl-manager.ts), [server.ts](src/dashboard/server/server.ts), [storage.ts](src/dashboard/server/storage.ts), and [router.tsx](dashboard/src/app/router.tsx). They define the central boundaries through which most implemented features pass.
