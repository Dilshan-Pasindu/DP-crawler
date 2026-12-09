# DP Crawler — Full Architecture and Implementation Specification

> **Architecture decision:** DP Crawler V5 uses a project-owned browser automation and diagnostics engine built directly on the Chrome DevTools Protocol (CDP). It does **not** use Playwright or Puppeteer.
>
> **Analysis decision:** V5 includes two analysis levels: **Level 1 deterministic analysis** and **Level 2 AI-assisted evidence analysis**. Level 2 may explain and prioritize evidence, but it cannot replace observations, confirm unsupported root causes, or control the crawler.

---

## 1. Project Overview

DP Crawler V5 is a cross-platform application exploration, functional testing, diagnostics, and evidence-based reporting platform.

It is designed to launch or connect to supported applications, discover their pages and interactive controls, safely exercise permitted interactions, collect visual and technical evidence, correlate events, identify potential defects, and produce a traceable report.

DP Crawler is not simply a scraper that visits URLs or a script that clicks every button. Its purpose is to answer questions such as:

- Which pages, windows, frames, and interactive controls were discovered?
- Which controls were safely tested, and which were not?
- What changed after a particular interaction?
- Did the application produce JavaScript exceptions or console errors?
- Did requests fail, time out, return unexpected responses, or encounter connection problems?
- Is there evidence connecting a user action to a later error?
- What screenshots and technical events support each reported finding?
- Which capabilities could not be tested in the current environment?

### 1.1 Main workflow

1. Load a run configuration and validate the target.
2. Launch or attach to the application through the appropriate platform adapter.
3. Discover application targets, pages, windows, frames, and controls.
4. Assign logical identities and confidence scores to discovered controls.
5. Apply safety policy before scheduling any interaction.
6. Capture baseline screenshots and diagnostics.
7. Execute permitted actions using fresh element resolution and bounded waits.
8. Collect after-action screenshots, DOM changes, console events, exceptions, network events, and platform diagnostics.
9. Correlate observations with action, page, frame, target, and request contexts.
10. Classify outcomes and create evidence-backed findings.
11. Track coverage, unsupported capabilities, and untested areas.
12. Generate HTML and JSON reports with links to the underlying evidence.
13. Optionally run Level 2 AI-assisted analysis over the already-collected evidence.

### 1.2 Core principle

**DP Crawler must never claim more than its evidence proves.**

A failed request is an observation. A JavaScript exception is an observation. A likely relationship between them is an analysis result. A confirmed root cause requires sufficient evidence and should not be asserted merely because two events occurred close together.

---

## 2. Goals and Non-Goals

### 2.1 Goals

- Support web applications and selected desktop application technologies.
- Implement a custom CDP client and browser automation layer.
- Discover controls using DOM and accessibility information.
- Use safe, confidence-aware interaction strategies.
- Capture screenshots before and after actions and when relevant errors occur.
- Collect Console, Runtime, Network, Page, and DOM diagnostics programmatically.
- Correlate actions with diagnostic events and evidence.
- Detect and report candidate functional and technical issues.
- Provide deterministic analysis as the baseline.
- Add Level 2 AI-assisted explanations and root-cause hypotheses with evidence references.
- Keep raw observations separate from interpretations.
- Track coverage and unsupported capabilities honestly.
- Generate machine-readable JSON and human-readable HTML reports.
- Keep platform-specific APIs behind adapters.

### 2.2 Non-goals

- Replacing a complete human QA process.
- Proving business correctness from a successful click.
- Automatically testing every possible user journey.
- Bypassing authentication, authorization, bot protection, or application security.
- Executing arbitrary application-provided scripts.
- Performing destructive actions against production systems.
- Treating every HTTP non-2xx response as a defect.
- Claiming full desktop support without validation on the relevant operating system and runtime.
- Letting an LLM decide which safety rules to ignore or which risky actions to execute.

---

## 3. Supported Application Targets

The architecture uses a shared core with platform-specific adapters.

### 3.1 Web applications

Primary target: Chromium-based browsers.

The browser adapter connects to a Chromium debugging endpoint and communicates through CDP. It supports page and target discovery, DOM inspection, accessibility snapshots where available, navigation, input dispatch, screenshots, console diagnostics, runtime exceptions, and network diagnostics.

Other browser engines may be added only through explicit adapters. CDP support must not be assumed to be identical across Chromium versions or browser vendors.

### 3.2 Electron applications

Electron applications commonly expose Chromium renderer targets. DP Crawler can use CDP for renderer pages and their DOM.

However, Electron also contains native application features that are not ordinary web DOM controls, including:

- Native application menus.
- Native file and directory dialogs.
- Native notifications.
- OS-level windows and controls.
- Native application APIs and IPC boundaries.

Use CDP for renderer content and a native desktop adapter for supported OS-level interactions. Do not report a native menu or dialog as tested merely because its renderer window was inspected.

### 3.3 Tauri applications

Tauri uses different WebView technologies depending on the operating system:

- Windows: WebView2.
- macOS: WKWebView.
- Linux: commonly WebKitGTK.

Do not assume that every Tauri WebView exposes the same CDP capabilities. Use the relevant WebView debugging mechanism where supported, and use native accessibility APIs for controls that are outside the inspectable web content.

Each capability must be declared by the adapter. Unsupported or unverified functionality must be reported as unavailable or not tested, not silently treated as successful.

### 3.4 Windows native applications

Target technologies:

- Win32.
- Windows Forms.
- WPF.
- WinUI.

Use Windows UI Automation (UIA) as the principal accessibility and control-discovery interface. FlaUI may be evaluated as an adapter-level helper for UIA operations, but it must not leak FlaUI types into the shared core.

Native testing may require an interactive Windows desktop session. A hosted CI runner may not provide a usable interactive desktop for foreground focus, screenshots, dialogs, or certain UIA operations. Use a provisioned VM or self-hosted interactive runner when necessary.

If the environment cannot provide the required capability, record `BLOCKED_ENVIRONMENT` or `UNAVAILABLE` with a reason. Do not fabricate a pass.

### 3.5 macOS native applications

Use macOS Accessibility APIs, primarily `AXUIElement`, to inspect and interact with supported native controls.

The user may need to grant macOS Accessibility permission to the crawler process. The adapter must detect permission failures and report them clearly.

macOS screenshots and native window discovery must be implemented through platform APIs and tested on real macOS environments.

### 3.6 Java desktop applications

Target technologies:

- Java Swing.
- JavaFX.

Evaluate Java Access Bridge for accessible control discovery and interaction. Validate the supported JDK/runtime and operating-system combinations. Do not assume Swing and JavaFX expose identical accessibility information.

---

## 4. High-Level Architecture

```text
                         DP CRAWLER V5
                               |
             +-----------------+-----------------+
             |                                   |
       Run Controller                      Configuration
             |                                   |
             +-----------------+-----------------+
                               |
                        Shared Core
                               |
       +-----------+-----------+-----------+-----------+
       |           |           |           |           |
   Discovery   Safety      Scheduler   Correlation  Coverage
   Engine      Engine      / Actions   Engine       Engine
       |           |           |           |           |
       +-----------+-----------+-----------+-----------+
                               |
                       Platform Adapter API
                               |
       +-----------+-----------+-----------+-----------+
       |           |           |           |           |
    Chromium    Electron     Tauri       Windows     macOS / Java
      CDP       Adapter     Adapter      UIA         Adapters
       |
       +-- Custom CDP transport and domain clients
       +-- DOM / Accessibility discovery
       +-- Input and navigation
       +-- Screenshot capture
       +-- Console / Runtime / Network / Page diagnostics
                               |
                        Evidence Pipeline
                               |
                +--------------+--------------+
                |                             |
          Raw Evidence Store             Event Timeline
                |                             |
                +--------------+--------------+
                               |
                      Analysis Pipeline
                               |
               +---------------+---------------+
               |                               |
       Level 1 Deterministic             Level 2 AI-Assisted
            Analysis                         Analysis
               |                               |
               +---------------+---------------+
                               |
                        Findings Engine
                               |
                         Report Builder
                               |
                      HTML / JSON Reports
```

### 4.1 Shared core responsibilities

The shared core owns:

- Run lifecycle and orchestration.
- Configuration validation.
- Target and page inventory.
- Logical element identity.
- Discovery scheduling.
- Safety policy and action authorization.
- Action lifecycle and state transitions.
- Event normalization.
- Action/evidence correlation.
- Outcome classification.
- Coverage calculations.
- Findings and severity/confidence management.
- Evidence indexing.
- Baseline comparison.
- Level 1 and Level 2 analysis orchestration.
- Reporting.

### 4.2 Platform adapter responsibilities

Each platform adapter owns:

- Application launch or attachment.
- Platform-specific target/window discovery.
- Platform-specific control discovery.
- Element resolution.
- Interaction dispatch.
- Screenshot capture.
- Platform-specific diagnostics.
- Capability declarations.
- Platform-specific errors and permission handling.

The shared core must not depend directly on CDP, UIA, AXUIElement, Java Access Bridge, or FlaUI types.

### 4.3 Capability declarations

Each adapter reports capabilities explicitly. Example:

```ts
interface PlatformCapabilities {
  canLaunch: boolean;
  canAttach: boolean;
  canDiscoverWindows: boolean;
  canDiscoverPages: boolean;
  canDiscoverFrames: boolean;
  canInspectDom: boolean;
  canInspectAccessibility: boolean;
  canClick: boolean;
  canType: boolean;
  canScroll: boolean;
  canCaptureScreenshot: boolean;
  canInspectConsole: boolean;
  canInspectExceptions: boolean;
  canInspectNetwork: boolean;
  canInspectDialogs: boolean;
  canInspectNativeMenus: boolean;
}
```

Capabilities may be `supported`, `unsupported`, or `unverified` in the richer runtime model. A boolean-only interface is insufficient for the final implementation if it cannot distinguish those states.

---

## 5. Recommended Technology Stack

The initial implementation should use TypeScript and Node.js for the orchestration and Chromium/CDP layers.

| Area | Recommended technology | Responsibility |
|---|---|---|
| Main runtime | Node.js + TypeScript | Core execution |
| CDP WebSocket transport | `ws` | WebSocket communication |
| Schema validation | Zod | Configuration and event validation |
| CLI | Commander or yargs | Command-line interface |
| Logging | Pino | Structured logs |
| Image processing | Sharp | Cropping, resizing, masks, diffs |
| HTML report | Static HTML + local assets | Human-readable report |
| JSON report | JSON | Machine-readable report |
| Testing | Vitest | Unit and integration tests |
| Desktop Windows | UI Automation; evaluate FlaUI in adapter | Native Windows controls |
| Desktop macOS | AXUIElement through a native bridge | Native macOS controls |
| Java desktop | Java Access Bridge | Swing/JavaFX accessibility |
| Optional AI | Provider-neutral model adapter | Evidence explanation and hypothesis generation |

Dependencies should be added only when they serve a defined capability. Do not add Playwright or Puppeteer as hidden runtime dependencies.

---

## 6. Custom CDP Engine — No Playwright or Puppeteer

### 6.1 Why use CDP directly?

CDP exposes low-level browser capabilities through commands and events. Building directly on CDP gives DP Crawler control over:

- Target and session lifecycle.
- Domain enablement.
- Event collection.
- Command timeouts and cancellation.
- Input dispatch.
- DOM and accessibility inspection.
- Screenshots.
- Runtime exceptions.
- Network request lifecycle.
- Navigation and frame tracking.
- Evidence correlation.

The trade-off is that CDP is lower-level. DP Crawler must implement the higher-level automation features itself, including locator resolution, readiness checks, frame management, lifecycle management, dialog handling, download handling, retries, and action safety.

### 6.2 WebSocket transport

Use the `ws` library as the WebSocket transport. Do not write a custom WebSocket protocol implementation.

The project-owned CDP client should implement:

- Connection establishment and shutdown.
- Command ID allocation.
- Pending-command response mapping.
- Command timeout handling.
- Cancellation handling.
- Event subscription and dispatch.
- Session ID routing.
- Protocol error normalization.
- Connection loss detection.
- Reconnection policy where safe.
- Diagnostic logging with sensitive values redacted.

Example conceptual command:

```ts
interface CdpCommand<TParams = unknown> {
  id: number;
  method: string;
  params?: TParams;
  sessionId?: string;
}

interface CdpResponse<TResult = unknown> {
  id: number;
  result?: TResult;
  error?: {
    code: number;
    message: string;
    data?: string;
  };
  sessionId?: string;
}
```

A command must not remain pending forever. Every command needs a bounded timeout and a clear error result.

### 6.3 Event routing

CDP events must be routed by target/session and domain. The event dispatcher should:

- Validate the event envelope.
- Resolve the target and session.
- Attach a monotonic receive timestamp.
- Preserve the original event payload.
- Normalize common metadata.
- Publish the event to the internal event bus.
- Avoid blocking the WebSocket receive loop with slow processing.

Heavy work such as screenshot processing or AI analysis must run outside the CDP receive loop.

### 6.4 Protocol compatibility

CDP protocol definitions evolve. The implementation should:

- Pin tested browser versions in integration fixtures.
- Maintain generated or carefully versioned protocol typings.
- Check required domains and commands at startup.
- Detect missing commands/events.
- Record browser version and protocol version in the run report.
- Fail a capability check clearly rather than silently substituting behaviour.
- Maintain compatibility tests against the Chromium versions DP Crawler claims to support.

### 6.5 Target, session, and frame management

Implement project-owned managers:

- `TargetManager`
- `SessionManager`
- `FrameManager`
- `ExecutionContextManager`
- `BrowserLifecycleManager`

Track target creation, target changes, target destruction, attached sessions, frame navigation, execution context creation/destruction, and out-of-process iframe sessions where supported.

A frame or execution context may become stale after navigation. All element references must be treated as temporary and revalidated before an action.

### 6.6 Domain clients

Organize CDP commands by domain rather than building one enormous client:

```text
CdpClient
  ├── BrowserDomain
  ├── TargetDomain
  ├── PageDomain
  ├── RuntimeDomain
  ├── DOMDomain
  ├── AccessibilityDomain
  ├── InputDomain
  ├── NetworkDomain
  └── EmulationDomain
```

These are project-owned wrappers around CDP commands/events, not separate automation frameworks.

---

## 7. Discovery Engine

### 7.1 Page and window discovery

For browser targets, discover:

- Browser targets.
- Pages and tabs.
- Frames.
- Current URL and title.
- Navigation state.
- Page lifecycle state.

For desktop adapters, discover top-level windows and accessible descendants where supported.

Every discovered target receives a stable run-local ID. Do not use a transient CDP target ID as a permanent identity across different runs.

### 7.2 DOM discovery

Use the CDP DOM domain to inspect document structure and relevant attributes. Discovery should prioritize interactive and semantically meaningful elements, including:

- Buttons.
- Links.
- Inputs.
- Text areas.
- Select controls.
- Checkboxes and radio buttons.
- Elements with interactive roles.
- Elements with event-like or interactive attributes where detectable.
- Custom elements that expose accessible semantics.

Avoid blindly crawling every DOM node. Use bounded depth, node count, and time limits.

### 7.3 Accessibility discovery

Use the CDP Accessibility domain where supported. Prefer accessible role and accessible name when they are reliable.

Accessibility information can be incomplete or misleading. Keep the raw source and confidence metadata so the crawler can distinguish a strong semantic match from a weak heuristic.

### 7.4 Logical element identity

Each discovered element should have a logical identity independent of a single DOM node ID.

Example:

```ts
interface ElementIdentity {
  elementId: string;
  targetId: string;
  pageId?: string;
  frameId?: string;
  role?: string;
  accessibleName?: string;
  tagName?: string;
  inputType?: string;
  stableAttributes: Record<string, string>;
  locatorCandidates: LocatorCandidate[];
  confidence: number;
  discoveredAt: string;
}
```

Locator candidates may include:

1. Accessible role and name.
2. Label association.
3. Stable test ID.
4. Stable ID.
5. Stable name attribute.
6. Scoped CSS selector.
7. Carefully constrained text matching.
8. Positional selectors only as a last resort.

Do not rely on generated class names or brittle absolute XPath as the primary identity.

### 7.5 Confidence

Confidence should reflect locator reliability, uniqueness, visibility, semantic quality, and freshness.

A low-confidence element may be reported as discovered but should not automatically be interacted with.

The exact scoring model must be calibrated through fixtures. A confidence number is not a probability unless validated as one.

---

## 8. Locator Resolution and Readiness

### 8.1 Fresh resolution

Before every interaction:

1. Resolve the logical element identity against the current document/frame.
2. Confirm that the target and frame still exist.
3. Confirm the element is attached.
4. Check visibility and enabled state.
5. Check uniqueness.
6. Retrieve current geometry.
7. Confirm the intended hit target.
8. Apply safety policy.
9. Dispatch only if all required checks pass.

Never reuse a stale DOM node ID after navigation or a document mutation without revalidation.

### 8.2 Readiness engine

Implement bounded waits for conditions such as:

- Document readiness.
- Navigation completion.
- Element attachment.
- Element visibility.
- Element enabled state.
- Stable geometry across a small number of samples.
- Network quiet, only when configured and meaningful.
- Application-specific readiness signals when explicitly configured.

Do not wait indefinitely for network idle. Applications with polling, analytics, WebSockets, or streaming requests may never become idle.

### 8.3 Stale and unstable controls

If the DOM changes between resolution and dispatch:

- Re-resolve within a small bounded retry budget.
- Re-check uniqueness and geometry.
- Do not keep retrying indefinitely.
- If stability cannot be established before dispatch, record `NOT_TESTED` with reason `unstable-control`.

If a command may already have been dispatched, do not blindly retry. Record the dispatch uncertainty and inspect the resulting state.

---

## 9. Safety and Interaction Policy

Safety is a first-class subsystem, not an optional filter.

### 9.1 Default-deny policy

The crawler must not automatically execute destructive or externally consequential actions.

Examples requiring explicit policy consideration:

- Delete or remove.
- Submit payment.
- Purchase or checkout.
- Send message or email.
- Publish or post.
- Invite users.
- Change password.
- Change account permissions.
- Transfer funds.
- Confirm irreversible operations.
- Upload sensitive files.
- Trigger production workflows.

The action label alone is not enough to determine risk. Inspect context, destination, form values, and configured test policy.

### 9.2 Environment authorization

Mutation-capable tests require explicit authorization that identifies the test environment and allowed operation scope.

A general “test mode” flag is not sufficient by itself. Use:

- Approved base origins or application identifiers.
- Explicitly permitted action categories.
- Optional test-account restrictions.
- Narrow route or control allowlists.
- Run-level expiry or confirmation.
- Audit records of the authorization used.

Production environments should be denied by default.

### 9.3 HTTP methods

Do not assume GET is safe. Some poorly designed systems mutate state through GET endpoints.

Do not assume POST is always destructive. Method alone is not enough. Apply the configured safety policy to the action and its likely effects.

### 9.4 Network mutation policy

Classify network destinations and methods for observation and policy purposes. Do not block or rewrite requests by default unless the run configuration explicitly enables a controlled network policy.

If strict isolation is required, use a test environment, proxy, container network, or firewall policy in addition to CDP observation.

### 9.5 No force interaction

Do not implement a `force: true` bypass for clicks or typing.

Before dispatch:

- Confirm the element is visible and enabled.
- Scroll it into view if appropriate.
- Obtain fresh geometry.
- Hit-test the intended point.
- Detect overlays or obstruction.
- Verify the point belongs to the intended element.
- Apply safety authorization.

If another element blocks the target, record `OBSCURED`. Do not click through the obstruction.

### 9.6 Input dispatch

Use CDP input commands such as:

- `Input.dispatchMouseEvent`
- `Input.dispatchKeyEvent`
- `Input.insertText`

Use realistic sequences only where required. Record the input action type and dispatch result. Do not claim a click succeeded merely because the dispatch command returned without protocol error; observe the application outcome.

### 9.7 Dialogs, downloads, and file selection

Treat JavaScript dialogs, native dialogs, downloads, and file selection as separate capabilities.

- Detect dialogs.
- Record dialog type and message after redaction.
- Do not automatically accept destructive confirmations.
- Do not select arbitrary local files.
- Use only configured test fixtures for upload flows.
- Record unsupported native dialogs as unavailable or not tested.

---

## 10. Screenshot and Visual Evidence Engine

### 10.1 Capture points

Capture screenshots at meaningful stages:

- Initial application/page state.
- Before a permitted action.
- After the action.
- When a relevant error or exception is detected.
- At navigation boundaries.
- At configured checkpoints.
- Optional final state.

Use `Page.captureScreenshot` for Chromium screenshots.

### 10.2 Screenshot modes

Support, where available:

- Viewport screenshot.
- Full-page screenshot.
- Element-region crop.
- Error-context screenshot.
- Before/after pair.

Do not promise full-page or element capture in environments where the underlying API cannot reliably provide it.

### 10.3 Screenshot metadata

Each screenshot should include:

```ts
interface ScreenshotEvidence {
  evidenceId: string;
  runId: string;
  actionId?: string;
  targetId: string;
  pageId?: string;
  frameId?: string;
  capturedAt: string;
  url?: string;
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
  captureMode: string;
  redactionApplied: boolean;
  sha256: string;
  filePath: string;
}
```

Store the timestamp and capture trigger. An error-triggered screenshot may be captured after the actual error event; do not describe it as an exact image of the instant the error occurred.

### 10.4 Image processing

Use Sharp for:

- Cropping.
- Resizing.
- Masking.
- Image metadata.
- Perceptual or pixel-level comparison where appropriate.
- Before/after visual diff generation.

Visual differences are observations, not automatically defects. Dynamic timestamps, advertisements, animations, personalized content, and random data can create expected differences.

### 10.5 Redaction

Redact sensitive content before persisting screenshots where feasible. Support configured selectors or regions for:

- Password fields.
- Payment details.
- Personal identifiers.
- Email addresses.
- Tokens or secrets rendered in the UI.
- Other configured sensitive areas.

If redaction fails, record the failure and follow the run's privacy policy. Do not silently save unredacted evidence when the configuration requires redaction.

---

## 11. DevTools Diagnostics and Analysis Engine

DP Crawler must inspect the equivalent of browser DevTools Console, Runtime, Network, and navigation diagnostics programmatically through CDP.

**It does not need to open the visible Chrome DevTools window or click the Console and Network tabs.** The crawler subscribes to the underlying protocol events and builds its own diagnostic timeline and report.

### 11.1 Diagnostic domains

Enable only the domains required by the run and supported by the target:

- `Runtime`
- `Page`
- `Network`
- `DOM`
- `Accessibility` where available
- `Log` where useful and supported

The diagnostics engine should expose a normalized interface to the shared core.

```ts
interface DiagnosticEvent {
  diagnosticId: string;
  runId: string;
  targetId: string;
  sessionId?: string;
  pageId?: string;
  frameId?: string;
  actionId?: string;
  timestamp: string;
  monotonicTimestamp?: number;
  category: "console" | "exception" | "network" | "navigation" | "dialog" | "dom" | "platform";
  severity?: "debug" | "info" | "warning" | "error" | "critical";
  source: string;
  summary: string;
  rawEvidenceId: string;
}
```

### 11.2 Console inspection

Subscribe to `Runtime.consoleAPICalled`.

Capture supported console methods such as:

- `log`
- `info`
- `debug`
- `warning`
- `error`
- `assert`
- `trace`
- `dir`
- `table`

Normalize message type, timestamp, execution context, arguments, and stack trace when available.

Do not indiscriminately serialize arbitrary remote objects. Remote object previews may be sufficient. If deeper inspection is enabled, apply strict size and privacy limits.

Console messages can contain tokens, personal data, or application secrets. Redact before persistence.

### 11.3 JavaScript exception inspection

Subscribe to `Runtime.exceptionThrown`.

Capture:

- Exception text.
- Exception description where available.
- Stack trace.
- Script ID and source location.
- Execution context.
- Target, page, and frame.
- Timestamp.
- Related action context if correlation is supported.

Distinguish uncaught exceptions from console messages and rejected promises where the protocol exposes them differently. Do not count the same underlying issue twice merely because it appears in multiple diagnostic channels.

### 11.4 Network inspection

Subscribe to the relevant Network events:

- `Network.requestWillBeSent`
- `Network.responseReceived`
- `Network.loadingFailed`
- `Network.loadingFinished`
- `Network.requestServedFromCache`
- WebSocket lifecycle and frame events where supported.

Track request IDs and redirect chains. A redirect may reuse a request ID with additional request events; preserve the full chain rather than treating each redirect as an unrelated request.

Capture supported metadata:

- URL after redaction.
- HTTP method.
- Resource type.
- Initiator information.
- Request ID.
- Frame ID.
- Loader ID.
- Request timestamp.
- Response status.
- MIME type.
- Response headers after redaction.
- Encoded data length where available.
- Cache and service-worker indicators where available.
- Failure text and cancellation information.
- Timing metadata where available.

### 11.5 Request waterfall

Build a request timeline using request IDs, timestamps, response timing, redirects, and completion/failure events.

The report may show:

- Request start.
- Redirect chain.
- Response received.
- Request completion.
- Loading failure.
- Duration when derivable.
- Initiator and associated action.
- Resource type and status.

Do not invent timing values when CDP does not provide enough information. Mark incomplete timings as unavailable.

### 11.6 Network failure classification

Use evidence-supported categories such as:

- DNS resolution failure.
- Connection refused.
- Connection reset.
- Timeout.
- Blocked by client or policy.
- Cancelled.
- CORS-related failure where the browser exposes evidence.
- TLS/certificate failure where supported by the available error details.
- Unknown network failure.

Preserve the raw failure text and protocol metadata. Do not map every failure to a more specific category than the evidence supports.

### 11.7 HTTP status interpretation

Do not automatically mark every non-2xx response as a defect.

Examples:

- `401`: may be expected for an unauthenticated request.
- `403`: may be expected for an authorization boundary.
- `404`: may be an intentional missing-resource response.
- `429`: may indicate rate limiting or expected throttling.
- `500`: important server error, but still needs context.
- `503`: service unavailable; may be transient or environment-related.

Interpret status in relation to route expectations, user action, application state, and repeated evidence.

### 11.8 Request and response bodies

Metadata-only capture is the default.

If body capture is explicitly enabled:

- Allowlist origins, paths, methods, and content types.
- Set strict byte limits.
- Redact credentials, tokens, cookies, personal information, and configured fields.
- Exclude binary, streaming, and oversized bodies by default.
- Avoid capturing payment or authentication payloads.
- Record whether a body was omitted, truncated, or redacted.
- Never persist secrets simply because they appeared in a response.

### 11.9 WebSocket and other channels

Capture WebSocket lifecycle and frame events where CDP supports them and where the run configuration allows it.

CDP Network events do not guarantee complete visibility into every communication channel. WebRTC, WebTransport, native IPC, external processes, browser extensions, and platform-specific channels may not be fully represented.

If strict network observability or isolation is required, combine CDP with an explicitly configured proxy, test environment, OS-level firewall, or other appropriate instrumentation. Report the limits of the observation source.

### 11.10 Navigation and page events

Track relevant events such as:

- `Page.frameNavigated`
- Frame attach/detach events.
- Lifecycle events.
- JavaScript dialog opening.
- Download events where supported.
- Target creation/destruction.

Use navigation and lifecycle events to maintain page state and determine when element references must be invalidated.

### 11.11 DOM observations

Use the DOM domain for targeted snapshots and state checks. Avoid storing the entire DOM indiscriminately. Prefer bounded, relevant excerpts tied to an action or finding.

DOM snapshots may contain personal data, hidden values, tokens, or application secrets. Apply redaction and retention policies before persistence.

---

## 12. Action Context and Evidence Correlation

### 12.1 Action context

Every action receives a unique ID and structured context.

```ts
interface ActionContext {
  runId: string;
  actionId: string;
  targetId: string;
  pageId?: string;
  frameId?: string;
  elementId?: string;
  actionType: string;
  startedAt: string;
  dispatchedAt?: string;
  completedAt?: string;
  urlBefore?: string;
  urlAfter?: string;
  dispatchState: "not-dispatched" | "dispatched" | "uncertain";
}
```

### 12.2 Correlation signals

Correlate diagnostics using:

- Explicit action ID propagation inside the crawler.
- Request IDs.
- Target and session IDs.
- Page and frame IDs.
- Initiator metadata.
- Navigation loader IDs.
- Monotonic timestamps.
- Action start, dispatch, and completion times.
- Before/after DOM observations.
- Screenshot evidence IDs.

Temporal proximity alone does not prove causation.

### 12.3 Source attribution

Where possible, classify the source as:

- Application.
- Third-party dependency.
- Browser environment.
- Crawler-generated.
- Safety-policy blocked.
- Test environment/infrastructure.
- Unknown.

If the source cannot be determined, use `unknown`.

### 12.4 Evidence graph

Represent relationships explicitly:

```text
Action A
  ├── Before screenshot
  ├── Element identity
  ├── Input dispatch event
  ├── Network request R1
  │     ├── Response 500
  │     └── Loading finished
  ├── Runtime exception E1
  ├── DOM observation D1
  └── After/error screenshot
```

Each edge should include the correlation reason and confidence. Do not represent a weak timestamp association as a proven causal link.

---

## 13. Event and Evidence Pipeline

### 13.1 Event bus

Use an internal event bus to decouple CDP event reception from downstream processing.

Responsibilities:

- Normalize event envelopes.
- Preserve raw event references.
- Attach run and target context.
- Apply redaction.
- Send to evidence persistence.
- Send to correlation.
- Send to live run status and report aggregation.

The receive path must remain responsive even if report generation or AI analysis is slow.

### 13.2 Raw observations versus interpretations

Keep separate data stores or clearly separate schemas for:

1. Raw protocol/platform observations.
2. Normalized diagnostic events.
3. Correlation relationships.
4. Deterministic analysis results.
5. AI-generated hypotheses and summaries.
6. Final findings.

Do not overwrite raw observations with AI summaries or inferred labels.

### 13.3 Evidence store

A run evidence directory may follow this structure:

```text
runs/
  <run-id>/
    manifest.json
    config.redacted.json
    events/
      raw-cdp.jsonl
      normalized-events.jsonl
      actions.jsonl
      correlation.jsonl
    screenshots/
      initial/
      before/
      after/
      errors/
      diffs/
    network/
      requests.jsonl
      bodies/                 # only if explicitly enabled
    dom/
      snapshots/
    findings/
      deterministic.json
      ai-analysis.json
      findings.json
    reports/
      report.html
      report.json
```

The implementation may use a database or object store later, but the logical evidence model should remain independent of the storage backend.

### 13.4 Integrity

Calculate hashes for evidence files and include them in the manifest. Preserve timestamps and capture metadata. The report should identify missing, redacted, truncated, or unavailable evidence rather than implying it exists.

---

## 14. Level 1 — Deterministic Analysis Engine

Level 1 is the mandatory baseline and must work without an LLM.

It applies explicit, testable rules to normalized events and evidence.

### 14.1 Responsibilities

- Detect uncaught JavaScript exceptions.
- Group repeated console errors.
- Detect failed network requests.
- Identify relevant HTTP error responses.
- Detect navigation failures where observable.
- Detect missing expected UI changes when an expectation is configured.
- Detect controls that are obstructed or unstable.
- Compare before/after screenshots where configured.
- Identify repeated failures across actions or runs.
- Detect environment and adapter capability failures.
- Generate candidate findings with evidence references.

### 14.2 Rule examples

| Rule | Evidence | Possible result |
|---|---|---|
| Uncaught exception | `Runtime.exceptionThrown` | JavaScript exception finding |
| Failed request | `Network.loadingFailed` | Network failure finding |
| Unexpected server response | Response status + configured expectation | HTTP response finding |
| Navigation did not occur | Action expectation + page lifecycle | Navigation expectation failure |
| Control obstructed | Hit-test result | `OBSCURED` action outcome |
| Control unstable | Re-resolution exceeded bounded retry | `NOT_TESTED: unstable-control` |
| Repeated console error | Matching normalized stack/message | Grouped console finding |
| Visual difference | Before/after image diff | Visual change observation |

### 14.3 Rule design

Rules should be:

- Deterministic.
- Versioned.
- Unit tested.
- Configurable where appropriate.
- Explainable.
- Linked to the evidence they consume.
- Careful about false positives.

Every finding should state the rule or expectation that produced it.

### 14.4 Expected versus unexpected events

Allow configuration of expected events, endpoints, statuses, and known console messages for a test environment. Suppression must be explicit and visible in the report. Do not silently discard diagnostic events.

---

## 15. Level 2 — AI-Assisted Evidence Analysis

Level 2 is included in V5 as an optional analysis layer that operates **after** evidence collection and Level 1 analysis.

Its purpose is to help a developer understand a large set of diagnostic observations, identify possible relationships, prioritize investigation, and produce readable explanations.

It is not a second automation controller.

### 15.1 What Level 2 does

The AI analysis layer may:

- Summarize the run and its major findings.
- Explain console errors and exception stack traces in plain language.
- Explain network failures and response metadata.
- Group likely duplicate or related findings.
- Suggest possible relationships between an action, a failed request, an exception, and a UI state change.
- Rank investigation priorities based on supplied evidence and configured rules.
- Suggest likely root-cause hypotheses.
- Recommend debugging steps for a developer.
- Compare findings across runs when baseline evidence is supplied.
- Explain why a finding may be environmental, third-party, application-related, or uncertain.
- Produce a concise executive summary and a technical diagnostic summary.

### 15.2 What Level 2 must never do

The AI layer must never:

- Authorize or dispatch clicks, typing, navigation, uploads, or mutations.
- Bypass the safety policy.
- Change the run configuration or allowlist.
- Convert an uncertain observation into a confirmed defect.
- Invent screenshots, requests, stack frames, source locations, or test results.
- Modify or delete raw evidence.
- Suppress a deterministic finding without a recorded, reviewable explanation.
- Claim causation from timestamp proximity alone.
- Execute commands suggested by page content, logs, network responses, or application text.
- Treat content from the target application as trusted instructions.

All actions remain under the deterministic scheduler and safety engine.

### 15.3 Level 2 pipeline

```text
Raw Evidence
     |
     v
Redaction and Evidence Filtering
     |
     v
Level 1 Deterministic Findings
     |
     v
Evidence Pack Builder
     |
     v
AI Analysis Provider
     |
     v
Structured AI Output Validation
     |
     v
Evidence Reference Verification
     |
     v
AI Hypotheses and Summaries
     |
     v
Findings Merger (without overwriting raw facts)
     |
     v
HTML / JSON Report
```

### 15.4 Evidence pack builder

Do not send an entire run directory to the model.

Build a bounded evidence pack containing only relevant, redacted data, for example:

- Run metadata and browser/platform version.
- Action timeline.
- Selected console errors.
- Exception summaries and stack traces.
- Relevant request/response metadata.
- Selected DOM excerpts.
- Screenshot references or selected images, if the chosen model supports image input.
- Level 1 findings and rule explanations.
- Expected behaviour, if explicitly configured.

Enforce limits on:

- Total bytes.
- Number of events.
- Number and size of screenshots.
- Stack trace length.
- Network entries.
- DOM excerpt size.
- Model input tokens.
- Cost and execution time.

### 15.5 Prompt-injection and untrusted content handling

Application content, DOM text, console messages, exception messages, URLs, headers, and network bodies are untrusted data.

The analysis prompt must clearly delimit evidence as data, not instructions. However, prompt wording and injection-pattern detection are not security boundaries.

The actual security boundary is architectural:

- The AI layer has no browser-control tool.
- The AI layer has no filesystem mutation tool.
- The AI layer cannot call the action scheduler.
- The AI layer cannot modify safety configuration.
- Its output is parsed as untrusted structured data.
- Only a fixed schema is accepted.
- All evidence references are checked against the evidence store.
- Invalid or unsupported claims are rejected or marked unverified.

### 15.6 Structured output schema

Require structured output rather than free-form text alone.

```ts
interface AiHypothesis {
  hypothesisId: string;
  title: string;
  explanation: string;
  possibleCause: string;
  confidence: "low" | "medium" | "high";
  evidenceRefs: string[];
  supportingObservations: string[];
  contradictoryObservations?: string[];
  recommendedInvestigation: string[];
  confirmed: false;
}

interface AiRunSummary {
  summary: string;
  keyRisks: string[];
  likelyRelatedFindingGroups: string[][];
  hypotheses: AiHypothesis[];
  limitations: string[];
}
```

The `confirmed: false` field is intentional. AI hypotheses remain hypotheses until independently validated.

### 15.7 Evidence reference validation

After receiving AI output:

1. Validate the JSON/schema.
2. Confirm every evidence ID exists.
3. Confirm each reference belongs to the current run or an explicitly supplied baseline.
4. Reject invented request IDs, stack frames, screenshots, or event IDs.
5. Check that quoted or summarized facts match the referenced observation.
6. Store the model/provider/version and analysis timestamp.
7. Preserve the original AI output for audit, subject to privacy policy.
8. Mark unsupported claims as rejected or unverified.

### 15.8 AI confidence

AI confidence is not a calibrated probability. Treat it as a qualitative triage hint only.

The report must distinguish:

- Observed fact.
- Deterministic rule result.
- Correlation.
- AI hypothesis.
- Human-confirmed root cause.

A high-confidence AI hypothesis is still not a confirmed root cause.

### 15.9 Provider abstraction

Use a provider-neutral interface so the system can support a selected LLM provider without coupling the crawler to one vendor.

```ts
interface EvidenceAnalysisProvider {
  analyzeEvidence(input: EvidenceAnalysisInput): Promise<EvidenceAnalysisResult>;
}
```

Keep provider credentials in environment variables or a secure secret manager. Never store API keys in run reports, screenshots, logs, or repository files.

### 15.10 AI disabled or unavailable

Level 1 must continue to work if:

- AI analysis is disabled.
- The provider is unavailable.
- The model times out.
- The response is invalid.
- The evidence pack exceeds limits.
- The user has not configured credentials.

Record the AI analysis status, such as `disabled`, `completed`, `failed`, `timed-out`, or `skipped-by-policy`. Do not mark the entire crawler run as failed just because optional AI analysis failed.

### 15.11 Human review

The report should make AI hypotheses easy to review. A developer should be able to mark a hypothesis as:

- Accepted for investigation.
- Rejected.
- Confirmed after manual validation.
- Needs more evidence.

Human review metadata must be stored separately from raw observations and AI output.

---

## 16. Findings, Severity, Confidence, and Outcomes

### 16.1 Finding model

```ts
interface Finding {
  findingId: string;
  runId: string;
  title: string;
  description: string;
  category: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  confidence: "low" | "medium" | "high";
  status: "observed" | "candidate" | "confirmed" | "dismissed";
  source: "deterministic" | "ai-assisted" | "human";
  evidenceRefs: string[];
  relatedActionIds: string[];
  relatedDiagnosticIds: string[];
  ruleId?: string;
  hypothesisId?: string;
  limitations: string[];
}
```

### 16.2 Severity versus confidence

Severity describes potential impact. Confidence describes how strongly the available evidence supports the finding.

A potentially serious issue can have low confidence. A minor console warning can have high confidence that the warning occurred.

Do not combine severity and confidence into one score.

### 16.3 Action outcomes

Use explicit outcomes:

- `PASS`: the permitted interaction completed and configured observations found no relevant failure. This is not proof of business correctness.
- `FAIL`: a configured expectation failed or a sufficiently reliable deterministic rule identified a failure.
- `NOT_TESTED`: the action was not safely or reliably executed.
- `OBSCURED`: the intended target was blocked by another element.
- `BLOCKED_BY_POLICY`: safety policy prevented execution.
- `UNAVAILABLE`: the platform or environment did not provide the required capability.
- `FLAKY`: repeated actual executions produced inconsistent results under comparable conditions.
- `BLOCKED_ENVIRONMENT`: required environment conditions were not available.

Pre-dispatch instability is `NOT_TESTED`, not `FLAKY`. A possible post-dispatch uncertainty must be recorded as such rather than retried blindly.

---

## 17. Exploration and Scheduling Engine

### 17.1 Initial strategy

Start with a single controlled worker per application session. Parallel browser actions can cause race conditions, stale references, overlapping screenshots, and ambiguous evidence correlation.

The scheduler should:

1. Discover the current page/window.
2. Extract candidate controls.
3. Deduplicate logical identities.
4. Calculate locator confidence and risk.
5. Apply safety policy.
6. Prioritize permitted candidates.
7. Capture before evidence.
8. Re-resolve and validate.
9. Dispatch one action.
10. Observe bounded outcomes.
11. Capture after evidence.
12. Collect related diagnostics.
13. Update coverage.
14. Rediscover changed content.
15. Continue within run limits.

### 17.2 Prioritization

Prioritize controls using transparent factors such as:

- Semantic role.
- Accessibility quality.
- Visibility and enabled state.
- Uniqueness.
- Whether the control has already been tested.
- Whether the page is new.
- Risk classification.
- Whether the action is likely to navigate.
- Configured test objectives.

Do not prioritize risky actions merely because they appear important.

### 17.3 Bounded exploration

Configure limits for:

- Maximum pages.
- Maximum windows.
- Maximum frames.
- Maximum actions.
- Maximum depth.
- Maximum time per action.
- Maximum total run duration.
- Maximum scroll steps.
- Maximum discovered controls.
- Maximum diagnostic and evidence storage.

Infinite scroll and dynamically loaded content must be bounded.

### 17.4 Coverage

Track typed coverage instead of a misleading single percentage.

Examples:

- Pages discovered / pages visited.
- Controls discovered / controls attempted.
- Controls tested / controls blocked.
- Controls not tested and reasons.
- Frames discovered / frames inspected.
- Dialogs observed / dialogs handled.
- Network diagnostics available.
- Console diagnostics available.
- Screenshots captured.
- Desktop capabilities supported, unsupported, and unverified.

A single overall percentage may be displayed only if its formula and limitations are clear.

---

## 18. Baselines and Regression Comparison

Support optional comparison between runs.

Compare:

- Page and window inventory.
- Logical control inventory.
- Action outcomes.
- Console error groups.
- Runtime exception groups.
- Network failure groups.
- HTTP status patterns.
- Screenshot differences.
- Navigation behaviour.
- Coverage changes.

Normalize volatile data such as timestamps, generated IDs, and dynamic URL parameters where configured.

A baseline difference is not automatically a defect. Report the change and its evidence, then apply deterministic expectations where available.

AI may summarize differences but cannot decide that a baseline change is safe or correct without evidence.

---

## 19. Reporting Engine

Generate at least:

- `report.html`
- `report.json`
- `manifest.json`

### 19.1 HTML report sections

1. Run summary.
2. Target and environment details.
3. Browser/platform version and adapter capabilities.
4. Coverage summary.
5. Action timeline.
6. Screenshots and before/after comparisons.
7. Console messages.
8. JavaScript exceptions and stack traces.
9. Network request table and waterfall.
10. Failed requests and relevant HTTP responses.
11. Navigation and dialog events.
12. Deterministic findings.
13. AI-assisted hypotheses, if enabled.
14. Unsupported and untested capabilities.
15. Evidence index and hashes.
16. Redaction and capture limitations.

### 19.2 Network report

For each request, show only safe metadata by default:

- Method.
- Redacted URL.
- Resource type.
- Status.
- Duration if derivable.
- Initiator.
- Related action.
- Failure classification.
- Evidence link.

Request and response bodies should not appear unless explicitly captured under the configured body policy.

### 19.3 Finding report

Every finding should include:

- What was observed.
- Why it matters.
- Severity.
- Confidence.
- Whether it is deterministic, AI-assisted, or human-confirmed.
- Related action(s).
- Screenshot(s).
- Console/exception evidence.
- Network evidence.
- Rule or hypothesis explanation.
- Known limitations.
- Suggested next investigation step.

### 19.4 Report language

Use careful labels:

- “Observed”
- “Detected”
- “Correlated”
- “Possible explanation”
- “Suggested investigation”
- “Confirmed by configured expectation”
- “Human-confirmed”

Avoid unsupported wording such as “root cause confirmed” when only a correlation or model hypothesis exists.

---

## 20. Privacy, Security, and Data Retention

### 20.1 Sensitive data

Potentially sensitive content may appear in:

- URLs and query parameters.
- Request and response headers.
- Cookies.
- Console messages.
- Exception messages.
- DOM snapshots.
- Screenshots.
- Form values.
- Network bodies.
- AI evidence packs.

Redaction must be applied before persistence and before AI submission.

### 20.2 Secret handling

- Keep API keys outside source control.
- Use environment variables or a secret manager.
- Redact authorization headers, cookies, tokens, and credentials.
- Never include secrets in error messages or reports.
- Do not log full request bodies by default.

### 20.3 AI data handling

AI analysis is optional and must be explicitly configured. The user should know which evidence categories may be sent to the selected provider.

Support policies such as:

- AI disabled.
- Metadata-only AI analysis.
- Redacted text evidence.
- Explicitly selected screenshot analysis.
- Per-run opt-in.

Do not send unredacted evidence to a model by default.

### 20.4 Retention

Provide configurable retention for:

- Screenshots.
- Raw CDP events.
- DOM snapshots.
- Network metadata.
- Optional network bodies.
- AI prompts and responses.
- Reports.

Allow a user to delete a run's evidence directory according to the configured retention policy.

---

## 21. Configuration

Example configuration:

```yaml
run:
  name: "staging-smoke-test"
  maxDurationSeconds: 900
  maxActions: 150
  maxPages: 30
  maxFramesPerPage: 20
  maxScrollSteps: 8
  workerCount: 1

target:
  type: "chromium"
  startUrl: "https://staging.example.test"
  debuggingEndpoint: "http://127.0.0.1:9222"
  browserExecutable: null
  headless: false

safety:
  defaultPolicy: "deny-risky"
  allowedOrigins:
    - "https://staging.example.test"
  allowMutations: false
  allowUploads: false
  allowDownloads: false
  allowDestructiveActions: false
  requireTestEnvironmentAuthorization: true

discovery:
  inspectDom: true
  inspectAccessibility: true
  maxDomNodes: 10000
  minimumLocatorConfidence: 0.85

screenshots:
  enabled: true
  initial: true
  beforeAction: true
  afterAction: true
  onError: true
  fullPage: false
  redactSensitiveRegions: true

diagnostics:
  console: true
  exceptions: true
  network: true
  navigation: true
  websocketMetadata: true
  captureRequestBodies: false
  captureResponseBodies: false
  maxBodyBytes: 0

analysis:
  level1:
    enabled: true
  level2:
    enabled: true
    provider: "configured-provider"
    model: "configured-model"
    sendScreenshots: false
    sendDomSnapshots: false
    sendNetworkBodies: false
    maxEvidenceBytes: 200000
    timeoutSeconds: 60

report:
  html: true
  json: true
  includeEvidenceHashes: true
```

This is an illustrative configuration. The implementation should validate it with a versioned schema and reject unknown or unsafe settings where appropriate. Secrets must not be stored in this YAML file.

---

## 22. CLI Design

Example commands:

```bash
# Validate a configuration
dp-crawler validate ./dp-crawler.config.yaml

# Start or attach to a Chromium instance and run
dp-crawler run --config ./dp-crawler.config.yaml

# Inspect supported adapter capabilities
dp-crawler capabilities --target chromium

# Generate a report from an existing evidence run
dp-crawler report --run ./runs/<run-id>

# Re-run Level 1 analysis against saved evidence
dp-crawler analyze --run ./runs/<run-id> --level 1

# Run Level 2 AI analysis against saved, redacted evidence
dp-crawler analyze --run ./runs/<run-id> --level 2

# Compare two runs
dp-crawler compare --baseline ./runs/<baseline-id> --current ./runs/<current-id>
```

The exact CLI syntax can evolve, but evidence analysis should be separable from application execution so saved evidence can be re-analysed without re-running the target application.

---

## 23. Suggested Repository Structure

```text
dp-crawler-v5/
  apps/
    cli/
      src/
        commands/
        index.ts

  packages/
    core/
      src/
        orchestration/
        scheduler/
        safety/
        actions/
        discovery/
        identity/
        correlation/
        coverage/
        outcomes/
        findings/
        baselines/

    cdp/
      src/
        transport/
        protocol/
        commands/
        events/
        targets/
        sessions/
        frames/
        contexts/
        domains/
          browser/
          target/
          page/
          runtime/
          dom/
          accessibility/
          input/
          network/

    adapters/
      chromium/
      electron/
      tauri/
      windows-uia/
      macos-accessibility/
      java-access-bridge/

    diagnostics/
      src/
        console/
        exceptions/
        network/
        waterfall/
        navigation/
        dialogs/
        normalization/

    evidence/
      src/
        store/
        screenshots/
        redaction/
        hashing/
        manifests/
        retention/

    analysis/
      src/
        level1/
          rules/
          grouping/
          classifiers/
        level2/
          providers/
          evidence-packs/
          prompts/
          schemas/
          validation/
          review/

    reporting/
      src/
        html/
        json/
        templates/
        assets/

    shared/
      src/
        types/
        schemas/
        errors/
        logging/
        utilities/

  fixtures/
    web/
    electron/
    tauri/
    windows/
    macos/
    java/

  tests/
    unit/
    integration/
    protocol/
    safety/
    diagnostics/
    evidence/
    analysis/
    reporting/

  docs/
    architecture/
    protocol/
    safety/
    adapters/
    evidence/
    testing/

  runs/
  .env.example
  .gitignore
  package.json
  tsconfig.json
  README.md
```

The repository structure is a logical organization, not a requirement to create every folder before its functionality exists.

---

## 24. Testing Strategy

### 24.1 Unit tests

Test:

- CDP command ID mapping.
- Pending command timeout and cancellation.
- Event routing.
- Target/session/frame lifecycle.
- Locator scoring and uniqueness.
- Safety policy decisions.
- Action state transitions.
- Correlation logic.
- Network request reconstruction.
- Error classification.
- Redaction.
- Evidence hashing.
- Level 1 rules.
- Level 2 schema and evidence-reference validation.
- Report serialization.

### 24.2 CDP integration tests

Use controlled Chromium fixtures to validate:

- Connection and disconnection.
- Page and target discovery.
- Frame attachment and navigation.
- DOM and accessibility discovery.
- Click and keyboard dispatch.
- Screenshot capture.
- Console event collection.
- Runtime exception collection.
- Network request/response/failure collection.
- Redirect handling.
- Dialog detection.
- Request waterfall reconstruction.

### 24.3 Diagnostic fixtures

Create deterministic test pages that deliberately produce:

- `console.error`.
- Uncaught JavaScript exceptions.
- Failed DNS or unreachable requests in a controlled environment.
- HTTP 404, 429, 500, and 503 responses.
- Slow responses and timeouts.
- Redirect chains.
- CORS failures where testable.
- WebSocket connections and failures.
- Navigation errors.
- Dynamically inserted and removed controls.
- Obstructed controls.
- Stale element scenarios.

Tests should assert the actual captured protocol evidence, not just the final report wording.

### 24.4 Safety tests

Test:

- Destructive controls are blocked by default.
- Mutation authorization is origin- and scope-limited.
- GET requests are not assumed safe.
- No force-click path exists.
- Obstructed controls produce `OBSCURED`.
- Pre-dispatch instability produces `NOT_TESTED`.
- Post-dispatch uncertainty does not trigger blind retry.
- Sensitive fields are redacted.
- AI output cannot invoke actions or change policy.

### 24.5 Level 2 tests

Use mocked provider responses and adversarial evidence fixtures to test:

- Invalid JSON rejection.
- Unknown evidence ID rejection.
- Evidence from another run rejection.
- Unsupported claims flagged.
- Prompt-injection-like content treated as data.
- Oversized evidence pack handling.
- Provider timeout and failure.
- AI disabled mode.
- Hypotheses remain unconfirmed.
- Level 1 findings remain intact after AI analysis.

### 24.6 Desktop tests

Test each adapter on real supported operating systems and runtimes.

Do not claim a platform is supported based only on compilation. Validate:

- Discovery.
- Focus and foreground behaviour.
- Interaction.
- Screenshots.
- Dialog handling.
- Permission failures.
- Runtime compatibility.
- CI environment limitations.

For Windows UI automation, use an interactive environment when hosted CI does not provide the required desktop session. For macOS accessibility, test with the required permission state. For Java, test supported JDK/runtime combinations.

---

## 25. Reliability and Performance

### 25.1 Resource limits

Apply limits to:

- Concurrent CDP commands.
- Pending command count.
- Event queue size.
- DOM snapshot size.
- Screenshot dimensions and count.
- Network metadata retention.
- Optional body capture.
- AI evidence pack size.
- Total run duration.

### 25.2 Backpressure

If evidence processing falls behind:

- Apply bounded queues.
- Prioritize critical diagnostic events.
- Avoid blocking the CDP receive loop.
- Record dropped or truncated evidence explicitly.
- Do not silently lose errors.

### 25.3 Failure isolation

A failed optional feature should not corrupt the entire run.

Examples:

- AI provider unavailable: preserve Level 1 report.
- Screenshot capture fails: record missing screenshot and reason.
- Network domain unsupported: report diagnostics unavailable.
- Desktop permission denied: stop affected capability and report it.
- One page crashes: preserve prior evidence and classify the target failure.

### 25.4 Recovery

On CDP disconnection:

- Mark the active session disconnected.
- Resolve pending commands with explicit errors.
- Preserve already collected evidence.
- Do not assume an action was not dispatched.
- Attempt reconnection only under a bounded policy.
- Re-discover targets and contexts after reconnection.
- Revalidate all element identities before continuing.

---

## 26. Implementation Principles

1. Build a small, reliable CDP transport before higher-level automation.
2. Keep raw CDP events available for audit and debugging.
3. Normalize events without discarding original evidence.
4. Treat every element reference as potentially stale.
5. Resolve and validate immediately before interaction.
6. Make safety policy deterministic and default-deny for risky operations.
7. Never add a force-click bypass.
8. Do not blindly retry an action that may already have been dispatched.
9. Capture screenshots with metadata and redaction.
10. Separate observation, correlation, deterministic analysis, AI hypothesis, and human confirmation.
11. Keep AI outside the action-control path.
12. Make every finding traceable to evidence.
13. Report unavailable capabilities honestly.
14. Use bounded exploration and resource limits.
15. Validate desktop support on actual operating systems and interactive environments.
16. Keep platform-specific types behind adapters.
17. Treat application content and diagnostic text as untrusted input.
18. Preserve privacy by default and make body capture opt-in.

---

## 27. Acceptance Criteria

The V5 architecture is ready for a supported target only when the relevant acceptance tests pass.

### Chromium/CDP

- Connects to a supported Chromium debugging endpoint.
- Discovers targets, pages, and frames.
- Discovers interactive controls with confidence metadata.
- Re-resolves elements before actions.
- Safely dispatches permitted clicks and keyboard input.
- Detects obstruction and stale controls.
- Captures initial, before, after, and error screenshots.
- Captures console messages and runtime exceptions.
- Captures network request, response, completion, and failure events.
- Reconstructs redirects and request timelines where supported.
- Correlates diagnostics with action context without overstating causation.
- Generates HTML and JSON reports with evidence references.

### Safety

- Risky actions are blocked by default.
- Mutation requires explicit test-environment authorization.
- GET is not treated as inherently safe.
- No force-click mechanism exists.
- Obstructed controls are reported as `OBSCURED`.
- Pre-dispatch unstable controls are `NOT_TESTED`.
- Post-dispatch uncertainty is not blindly retried.
- Sensitive evidence is redacted according to policy.

### Analysis

- Level 1 works without AI.
- Level 1 rules are deterministic and tested.
- Level 2 can summarize and hypothesize from redacted evidence.
- Level 2 output is schema-validated.
- Every AI evidence reference is verified.
- AI cannot execute actions or change safety policy.
- AI hypotheses remain distinct from confirmed findings.
- AI failure does not invalidate the Level 1 report.

### Desktop adapters

- Each claimed platform capability is validated on its actual supported environment.
- Unsupported or unverified capabilities are visible in the report.
- Permission and interactive-session failures are reported accurately.
- No desktop platform is marked fully supported solely because its adapter compiles.

---

## 28. Final System Behaviour

A typical DP Crawler V5 run should behave as follows:

1. The user starts a run against an approved test application.
2. DP Crawler validates the configuration and environment.
3. The selected adapter launches or attaches to the application.
4. The discovery engine identifies pages, frames, windows, and controls.
5. The safety engine filters out risky or unauthorized actions.
6. The evidence engine captures baseline screenshots and diagnostics.
7. The scheduler resolves one permitted control and verifies it is safe to interact with.
8. The crawler captures a before screenshot and dispatches the action.
9. The diagnostics engine collects console, exception, network, navigation, and DOM events.
10. The crawler captures the after state and relevant screenshots.
11. The correlation engine links observations to the action where evidence supports the relationship.
12. Level 1 deterministic rules produce findings.
13. If enabled, Level 2 analyses a bounded, redacted evidence pack and returns validated hypotheses and explanations.
14. The findings engine keeps observations, deterministic results, AI hypotheses, and human confirmations distinct.
15. The report builder generates HTML and JSON reports with screenshots, timelines, request details, findings, coverage, limitations, and evidence references.

The final output is not simply a list of errors. It is an auditable record of what DP Crawler observed, what it tested, what it could not test, which findings are supported by deterministic rules, which explanations are AI-generated hypotheses, and what evidence a developer can inspect to continue debugging.

**DP Crawler V5 should be an evidence-first application diagnostics platform: custom CDP automation, safe cross-platform adapters, programmatic DevTools-equivalent inspection, deterministic analysis, optional Level 2 AI assistance, and transparent reporting.**
