# MASTER IMPLEMENTATION PROMPT — DP CRAWLER V5 WEB DASHBOARD (ENHANCED UI EDITION)

## 1. Role and Objective

Act as a Senior Full-Stack Engineer, Software Architect, Principal UI/UX Designer, Design-Systems Engineer, Accessibility Specialist, and Test Automation Engineer.

Design and implement a complete, production-oriented web dashboard for **DP Crawler V5**, an application crawling, inspection, automation, and diagnostic platform.

The dashboard is a centralized "mission control" through which users configure inspection sessions, launch crawls, monitor execution in real time, inspect captured evidence, triage findings, analyze network behavior, compare results, and generate technical reports.

It must integrate with the existing DP Crawler engine.

**Critical:** Do not replace, rewrite, or unnecessarily restructure the existing crawler engine. The UI is an additional interface over existing capabilities.

The final product must be functional, not a collection of static screens or placeholder components. Visual quality is a first-class requirement: the result must feel like a polished professional developer tool (in the class of Linear, Vercel, Sentry, Datadog, and Chrome DevTools), not a generic admin template.

---

## 2. First Step: Inspect the Existing Repository

Before implementing anything, thoroughly inspect the existing project.

Understand:

- Directory and module structure.
- CLI entry points and commands.
- Application startup and execution lifecycle.
- Web/CDP adapter and browser management.
- Electron, Tauri, Windows native, macOS accessibility, Java Swing, and JavaFX integrations.
- Crawl orchestration and scenario execution.
- Safety policies and action restrictions.
- Evidence collection and storage, screenshot capture.
- DOM and accessibility inspection.
- Network monitoring, console and runtime diagnostics.
- Level 1 and Level 2 analysis.
- Report generation, baseline management, comparison functionality.
- Configuration and validation schemas.
- Logging and event mechanisms.
- Existing tests and integration fixtures.

Read `PROJECT_TECHNICAL_AUDIT_REPORT.md` and `POST_AUDIT_REMEDIATION_REPORT.md` if they exist.

Pay particular attention to audit findings concerning:

- TypeScript compilation failures.
- Raw CDP migration.
- Browser startup and ESM issues.
- Electron connection failures.
- Incomplete report and comparison functionality.
- Missing network failure detection.
- Incomplete browser capabilities.

Do not assume that documented features are implemented or operational.

Classify each relevant feature as:

1. Implemented and verified.
2. Implemented but partially working.
3. Planned but not implemented.
4. Unsupported.
5. Not verified.

The UI must accurately reflect these distinctions.

### Repository protection

- Preserve existing uncommitted changes.
- Do not run `git reset`, `git clean`, destructive checkout commands, or anything that discards work.
- Do not delete existing modules merely because they are unused.
- Do not commit or push to GitHub.
- Do not rewrite the crawler architecture without documented technical justification.
- Do not weaken existing tests to make the implementation pass.

---

## 3. Technology Stack

Use the following stack unless the repository has a strong technical constraint requiring an alternative (document any deviation).

### Frontend

- React, TypeScript, Vite
- Tailwind CSS (with CSS-variable design tokens)
- shadcn/ui (Radix primitives) + Lucide React
- React Router
- Zustand (client state) + TanStack Query (server state)
- TanStack Table + TanStack Virtual (large tables and logs)
- React Hook Form + Zod
- Recharts (charts)
- `cmdk` (command palette)
- `react-resizable-panels` (resizable layouts)
- `sonner` (toasts)
- `react-zoom-pan-pinch` or equivalent (screenshot viewer)
- `@xyflow/react` (React Flow) or equivalent, only for the page/screen map and only if real graph data exists
- `date-fns` (time formatting)
- Fonts: Inter (UI) and JetBrains Mono (code, URLs, IDs, logs), self-hosted, not loaded from a third-party CDN at runtime

### Backend

Use the existing Node.js/TypeScript application as the foundation.

- Fastify for the API layer.
- WebSocket for real-time crawl events.
- Zod for request and response validation.
- Existing evidence and report services wherever possible.

Do not introduce a separate backend language or duplicate the crawler engine.

### Packaging

Implement first as a web dashboard. Keep the architecture compatible with future Tauri desktop packaging, but do not make Tauri a dependency of the first working version.

---

## 4. Proposed Architecture

Target architecture:

    DP CRAWLER V5
    |
    |-- Existing Crawler Engine
    |     |-- Crawl Orchestrator
    |     |-- Web / CDP Adapter
    |     |-- Electron Adapter
    |     |-- Tauri Adapter
    |     |-- Windows Native Adapter
    |     |-- macOS Native Adapter
    |     |-- Java Adapter
    |     |-- Scenario Engine
    |     |-- Safety Engine
    |     |-- Evidence Engine
    |     |-- Analysis Engine
    |     |-- Baseline Engine
    |     |-- Reporting Engine
    |
    |-- Dashboard Backend
    |     |-- REST API
    |     |-- WebSocket Gateway
    |     |-- Crawl Job Manager
    |     |-- Session Manager
    |     |-- Event Manager
    |     |-- Project Manager
    |     |-- Capability Registry
    |     |-- Evidence Access Service
    |     |-- Report Access Service
    |
    |-- Dashboard Frontend
          |-- App Shell (sidebar, top bar, command palette, details panel)
          |-- Overview
          |-- Projects
          |-- New Crawl
          |-- Live Monitor
          |-- Crawl History
          |-- Evidence Explorer
          |-- Findings
          |-- Network Inspector
          |-- Reports
          |-- Baselines
          |-- Settings

### Architectural requirements

1. The crawler engine remains independent of React.
2. The CLI must continue to work.
3. The dashboard invokes existing engine functionality through well-defined service interfaces.
4. The backend must not duplicate crawling, browser automation, safety, or analysis logic.
5. API routes contain no crawler implementation logic.
6. Long-running crawls execute as managed background jobs.
7. Frontend components never access the filesystem or crawler internals directly.
8. Evidence is retrieved only through controlled backend services.
9. The architecture supports additional interfaces later, including Tauri.
10. All state transitions are explicit and validated (define a crawl-session state machine, e.g. `queued → starting → running → (pausing → paused → resuming) → cancelling → cancelled | completed | failed`, limited to transitions the engine actually supports).

---

# 5. UI/UX Design System and Experience Specification

This section is mandatory and carries the same weight as functional requirements.

## 5.1 Design Principles

1. **Truthful by design.** The interface never shows data that does not exist. Every number, chart, and status maps to real backend data or an honest state (`Unsupported`, `Not verified`, `Unavailable`, `No data yet`).
2. **Density with clarity.** Information-dense like a developer tool, but with strong hierarchy, generous row heights where needed, and zero clutter.
3. **Glanceable first, detailed on demand.** Every screen gives a status summary in about 3 seconds, with progressive disclosure into details (drawers, expandable rows, tabs).
4. **Keyboard-first, mouse-friendly.** Every primary action is reachable by keyboard; a command palette provides global access.
5. **Calm motion.** Animation only communicates state change (150 to 200 ms). Respect `prefers-reduced-motion`.
6. **Safety is visible.** Safety posture is always visible near any action that can launch or affect an application under test.
7. **Consistent patterns.** The same component pattern solves the same problem everywhere (filters, tables, detail panels, empty states, status badges).

## 5.2 Design Tokens

Implement all visual values as CSS variables, mapped into the Tailwind config. No hard-coded hex values in components.

### Color system (dark theme is default; ship a light theme as well)

Semantic tokens (illustrative values, refine for contrast compliance):

    --bg-canvas:        #0B0E14   (app background)
    --bg-surface:       #11151D   (panels, cards)
    --bg-surface-raised:#171C27   (popovers, dialogs, hover rows)
    --bg-sunken:        #0A0C11   (code blocks, log viewer)
    --border-subtle:    #1E2430
    --border-default:   #2A3140
    --text-primary:     #E6E9F0
    --text-secondary:   #A3ACBD
    --text-muted:       #6B7589
    --accent:           #6E8BFF   (primary actions, focus ring, selection)
    --accent-hover:     #8AA2FF

Status and severity tokens (each with `-fg`, `-bg` subtle tint, and `-border` variants):

    --status-success    (completed, supported)
    --status-warning    (partial, not verified)
    --status-danger     (failed, unsupported-with-error)
    --status-info       (running, informational)
    --status-neutral    (queued, unsupported, cancelled)

    --severity-critical, --severity-high, --severity-medium,
    --severity-low, --severity-info

Rules:

- Never use color alone to convey meaning; pair with an icon and a text label.
- All text and UI-component contrast must meet WCAG 2.2 AA (4.5:1 text, 3:1 UI components and focus indicators).
- Validate severity and status palettes for color-vision deficiencies.
- Charts use a restrained, colorblind-safe categorical palette defined as tokens.

### Typography

- UI: Inter. Mono: JetBrains Mono for URLs, selectors, IDs, headers, logs, JSON.
- Type scale: 12 / 13 / 14 (base) / 16 / 20 / 24 / 30. Tabular numerals (`font-variant-numeric: tabular-nums`) for all metrics, durations, sizes, and table numbers.
- Line height 1.4 to 1.6 for body; 1.2 for headings.
- Truncate long URLs and IDs in the middle (`https://exa…/path/file.js`) with full value in a tooltip and a one-click copy.

### Spacing, shape, elevation

- 4 px spacing grid (4, 8, 12, 16, 24, 32, 48).
- Radius: 6 px (controls), 8 px (cards), 12 px (dialogs).
- Elevation by border and background step, not heavy shadows. Shadows only for popovers and dialogs.
- Focus ring: 2 px accent ring with 2 px offset, always visible on keyboard focus.

### Density modes

Provide Comfortable (default) and Compact density, switchable in Settings and applied to tables, lists, and log rows through tokens.

### Theming

- Dark default, Light, and System options.
- No flash of incorrect theme on load.
- Screenshots and evidence are always shown on a neutral backdrop (checkerboard or mid-gray option) so they are not tinted by the theme.

## 5.3 App Shell and Global Navigation

### Layout

    +-----------+-------------------------------------------------+
    | Sidebar   | Top Bar                                         |
    |           |  [breadcrumbs]     [search/⌘K] [status] [bell]  |
    |           +-------------------------------------------------+
    |           | Page Header (title, description, primary action)|
    |           +-------------------------------+-----------------+
    |           | Main Workspace                | Details Panel   |
    |           |                               | (resizable,     |
    |           |                               |  collapsible)   |
    +-----------+-------------------------------+-----------------+

### Sidebar

- Collapsible to an icon rail; state persisted.
- Sections: Dashboard, Projects, New Crawl (prominent primary button), Crawl History, Evidence Explorer, Findings, Network Inspector, Reports, Baselines, Settings.
- A "Running now" group appears only when at least one real session is running, showing a live pulse indicator, target name, and elapsed time, linking to its Live Monitor.
- Count badges (for example open critical findings) only from real data.
- Footer shows app version and backend connection state.

### Top bar

- Breadcrumbs reflecting the actual route hierarchy (Project → Crawl → Finding).
- **Global command palette (⌘K / Ctrl+K)**: search projects, crawls, findings, reports; run actions (New crawl, Create project, Toggle theme, Go to…); recent items; keyboard hints.
- **Backend status indicator**: Connected / Degraded / Disconnected with tooltip showing API and WebSocket state and last heartbeat.
- **Notification center**: real events only (crawl completed, crawl failed, report ready, connection lost). Persisted, markable as read, never fake.

### Details panel

- Right-side resizable, collapsible panel used consistently for selected finding, evidence item, network request, or event.
- Opens via row click or Enter, closes with Esc, is deep-linkable (selection reflected in URL query params) and restores after refresh.

### Global keyboard shortcuts

- `⌘/Ctrl+K` command palette, `?` shortcut cheat-sheet dialog.
- `g` then `o/p/c/e/f/n/r/b/s` for go-to navigation.
- `/` focus the current screen's search; `Esc` close panel/dialog; `j/k` move row selection; `Enter` open; `[` and `]` previous/next item in viewers.
- Shortcuts are disabled while typing in inputs and are discoverable in tooltips.

## 5.4 Shared Component Library (build once, reuse everywhere)

Build and document these in a living component catalog (Storybook or an internal `/dev/components` route that is excluded from production builds):

- `StatusBadge` (session state), `SeverityBadge`, `CapabilityBadge` (Supported / Unsupported / Not verified, with reason tooltip), `PlatformChip`, `ConfidenceMeter`, `RedactedValue` (shows a lock icon and "Redacted", never reveals the value).
- `MetricTile` (value, label, optional real delta vs previous period; hidden if no baseline period exists).
- `DataTable` (TanStack Table: sortable, column visibility, resizable columns, sticky header, virtualization, row selection, keyboard navigation, saved views).
- `FilterBar` (chip-based filters, saved filter presets, clear-all, URL-synced).
- `KeyValueList`, `CodeBlock` (copy, wrap toggle, JSON collapse), `CopyButton`, `MiddleTruncate`, `RelativeTime` (relative with absolute tooltip, consistent timezone handling).
- `EmptyState` (icon, explanation, and the single most useful next action), `ErrorState` (message, correlation ID, retry), `UnsupportedState`, `NotVerifiedState`, `PartialDataBanner`.
- `Skeleton` variants that match final layouts (no layout shift).
- `ConfirmDialog` (with typed-confirmation variant for destructive actions).
- `Stepper`, `Timeline`, `SplitPane`, `Drawer`, `Tabs`, `Tooltip`, `Toast`.

## 5.5 Universal State Handling

Every data-driven view must implement all of these states deliberately:

1. **Loading**: skeletons matching the final layout.
2. **Empty (no data yet)**: explains what will appear and links to the action that creates data.
3. **Empty (filtered)**: "No results match these filters" with a one-click clear.
4. **Error**: human-readable message, retry, and a copyable correlation/request ID.
5. **Unsupported**: states what the platform/adapter cannot do and why (when known).
6. **Not verified**: states the capability exists in code but has not been confirmed working.
7. **Partial data**: banner explaining which parts are missing (for example screenshots captured but network monitoring unavailable).
8. **Stale/disconnected**: live views show a clear banner and last-updated time; data is never silently frozen.

## 5.6 Accessibility (WCAG 2.2 AA target)

- Fully keyboard operable; logical focus order; focus is trapped in dialogs and returned on close.
- Correct semantic landmarks and heading hierarchy; ARIA only where native semantics are insufficient.
- Live regions (`aria-live="polite"`) for toasts and important crawl state changes; log streams must not spam screen readers (throttle announcements, announce only state changes).
- Screenshots have meaningful alt text derived from real metadata (page title, URL, step) and the viewer exposes metadata textually.
- Charts provide a table/text alternative and do not rely on color alone.
- Respect `prefers-reduced-motion` and `prefers-color-scheme`; support browser zoom to 200% without loss of function.
- Target hit areas of at least 24x24 px (prefer 32+ for primary controls).
- Automated accessibility checks (axe) in end-to-end tests for every primary route.

## 5.7 Responsive Behavior

- Primary target: desktop 1280 px and wider. Fully functional down to 1024 px.
- Below 1024 px: sidebar becomes a drawer; details panel becomes a full-height sheet; tables switch to prioritized columns with a column picker.
- Mobile/tablet: read-only monitoring and review are fully usable (Overview, Live Monitor summary, Findings, Reports). Complex authoring (New Crawl) may show a "best on desktop" notice but must not break.
- No horizontal page scroll; wide tables scroll within their container.

## 5.8 Motion and Feedback

- Subtle transitions (opacity/transform) for panels, drawers, and toasts only.
- Running state uses a restrained pulse on the status dot, disabled under reduced motion.
- New live events appear with a brief highlight, not bouncing or sliding animation.
- Every user action gets immediate feedback (pending state on buttons, optimistic updates where safe, rollback on failure).
- Destructive actions are never optimistic.

## 5.9 Content and Microcopy

- Plain, precise, developer-appropriate language. No marketing tone.
- Error messages state what happened, why if known, and what to do next.
- Distinguish **Observed** (directly measured facts) from **Inferred** (derived conclusions) with consistent badges wherever both appear.
- Timestamps: relative in lists, absolute (with timezone) on hover and in detail views; durations in a consistent human format.

---

# 6. Dashboard Modules

Each module below specifies functional behavior and the enhanced UI experience. All data must be real.

## Module A: Overview Dashboard

**Purpose:** a glanceable operational view.

Layout, top to bottom:

1. **Health strip**: backend status, WebSocket status, number of running sessions, and a compact adapter capability summary (counts of Supported / Not verified / Unsupported), each linking to detail.
2. **Needs attention** (only when applicable): failed recent crawls, new critical findings, stuck sessions, backend degradation. Each item has a direct action. If nothing needs attention, show a calm "All clear" line instead of an empty block.
3. **KPI tiles**: total projects, total sessions, running, completed, failed, total findings, critical findings. Deltas versus the previous period appear only when enough history exists; otherwise omit the delta.
4. **Charts (Recharts)**:
   - Sessions over time (stacked by outcome).
   - Finding severity distribution.
   - Findings trend per crawl (for a selected project).
   - Platform distribution.
   Each chart has a time-range selector, a hover tooltip, a legend, a text/table alternative, and an empty state.
5. **Recent crawls** table (status, project, platform, duration, findings by severity as a mini stacked bar, started time) with row click to open.
6. **Recent projects** and **Recent system events** feed.
7. **Quick actions**: New crawl, Create project, Open last session.

New-installation state: a guided empty state with a three-step "Get started" checklist (create project, configure crawl, launch crawl) driven by actual completion state, with no invented statistics.

## Module B: Project Management

Allow users to create, edit, delete (confirmation with typed project name), and open projects; store target application information and reusable crawl configurations; view associated crawl history, previous findings, and project-specific evidence.

A project contains: name, description, application type, target URL or application path/identifier, environment, created date, last execution, associated configurations.

Support web and desktop projects. Do not assume every application has a URL; support executable paths, application identifiers, and platform-specific configuration.

### Enhanced UI

- **Projects list**: switchable grid/table view, search, filter by platform and environment, sort by last execution. Each project card/row shows platform chip, environment tag, last-run status badge, finding severity mini-bar, and last-run time.
- **Project detail** with tabs: Overview, Crawls, Findings, Evidence, Configurations, Settings.
  - Overview: latest session summary, finding trend across sessions, quick "Run crawl with saved config" button.
  - Configurations: named, reusable presets with duplicate, edit, delete, and "Launch with this".
- **Create/Edit project** in a dialog or side sheet, with fields adapting to platform (URL vs executable path vs app identifier), inline validation, and environment tags (Local, Staging, Test, Other). The UI must never offer a "Production" label that implies safety approval.

## Module C: New Crawl Configuration

Implemented as a **guided, non-blocking wizard** with a persistent right-hand summary panel. Steps are also reachable as anchored sections for expert users ("Wizard" / "Single page" toggle).

### Wizard steps

1. **Target**: choose project (or create inline), application type (visual selector cards for Web, Electron, Tauri, Windows native, macOS native, Java desktop; each card shows its `CapabilityBadge` summary so users see platform limits before configuring), and dynamic target fields (URL, executable path, app identifier, debug port, working directory, etc.), with host-OS awareness (for example macOS native options flagged unavailable on non-macOS hosts).
2. **Scope**: crawl depth, maximum pages/screens, maximum interactions, navigation timeout, action timeout, maximum execution duration.
3. **Capture & inspection**: screenshots (when/where/quality), DOM inspection, accessibility inspection, network monitoring, console monitoring, runtime diagnostics, WebSocket monitoring, Level 1 analysis, Level 2 analysis, evidence retention. Each toggle displays its capability state for the chosen platform; unsupported options are disabled with an explanatory tooltip, and not-verified options carry a visible warning badge.
4. **Safety**: see below.
5. **Review & launch**.

### Wizard UX requirements

- Left stepper with per-step validity indicators (valid, has errors, not visited) and click-to-jump.
- Validate per step with Zod (React Hook Form resolver); errors are inline, specific, and summarized in the review step.
- **Presets**: load project saved configs and a small set of built-in conservative templates (for example "Safe smoke inspection", "Deep read-only inspection"). Built-ins are real, documented defaults, not fake data.
- **Import/Export configuration as JSON** (validated on import; unknown fields rejected with clear errors).
- **Draft autosave** locally (no secrets stored) with a "Resume draft" prompt.
- **Pre-flight checks** (real backend calls) before launch: target reachability/availability, adapter readiness, allowed-domain consistency, output directory writability. Results show as a checklist with pass/warn/fail and remediation text.
- **Dirty-state guard** on navigating away.

### Safety configuration (clearly visible, never collapsed by default)

Include: allowed navigation domains, allowed actions, blocked URL patterns, destructive action restrictions, form submission restrictions, external navigation restrictions, HTTP mutation policy, WebSocket inspection policy, test environment confirmation, maximum execution duration, maximum action count.

Enhanced UX:

- **Safety posture banner** at the top of the wizard and persisted in the summary panel: "Safe (read-only)" vs "Elevated" vs "Unrestricted", computed from the actual selected options with a plain-language list of what is permitted.
- Defaults are the safest posture. Loosening any restriction requires an explicit toggle, an inline warning explaining the consequence, and re-confirmation at launch.
- Allowed domains and blocked patterns use a tag-input with live validation and a "test a URL against these rules" mini-tool (backed by the real safety engine, not reimplemented in the frontend).
- Test-environment confirmation is a required, explicit acknowledgment checkbox with clear wording.

### Review & launch

- Full read-only configuration summary grouped by section, with "Edit" links back to each step and a diff against the project's last-used config when available.
- Warnings list (not-verified capabilities selected, elevated safety, large limits).
- **Explicit confirmation required before launch** (dialog restating target, safety posture, and limits; for elevated posture require typed confirmation).
- On launch, navigate directly to the Live Monitor for the new session.

Validate the complete configuration with Zod on both frontend and backend using a single shared schema package.

## Module D: Live Crawl Monitor ("Mission Control")

This is the most important module. It must feel alive, precise, and trustworthy.

### Header (sticky)

- Session ID (copyable), project, target, platform chip.
- Large `StatusBadge` with explicit state machine state, elapsed time (ticking from the server start time, not a client counter that drifts), and connection indicator (Live / Reconnecting / Disconnected with last event time).
- Controls: Pause, Resume, Cancel, **shown only when the engine supports them** (otherwise hidden or disabled with an explanation). Cancel uses a confirmation dialog.
- "Open full report" appears when completed.

### KPI strip

Pages/screens discovered, elements inspected, actions executed, screenshots captured, findings detected (with severity mini-bar), network requests, failed requests, console errors. Values update live with a subtle highlight on change. Show progress bars only where progress is genuinely measurable (for example against a configured max pages/actions); otherwise show indeterminate "in progress" without fake percentages.

### Workspace (resizable split layout)

Left/center area with tabs; right area for the details panel and a persistent "Now" card.

**"Now" card** (always visible): current URL or screen, current step/action, latest screenshot thumbnail (fetched through the controlled evidence endpoint, refreshed on `screenshot.captured` metadata events; never pushed as image data over WebSocket).

**Tabs**:

1. **Overview**: session configuration summary (collapsible), safety posture, live KPIs, recent findings, recent events (last N), capability coverage for this session.
2. **Timeline**: horizontal, zoomable timeline with swimlanes (Navigation, Interactions, Screenshots, Network failures, Console errors, Findings). Hover shows event details; click opens the details panel and links to related evidence. For completed sessions, a **replay scrubber** lets users step through recorded events and view the associated screenshot at each point (only where evidence exists).
3. **Logs**: virtualized log viewer with level filters (debug/info/warn/error), category filters, text search with match highlighting, regex toggle, timestamps (relative/absolute toggle), expandable structured payloads, copy/download of the filtered view (redacted), and auto-scroll with a "Paused: N new events" jump-to-latest pill when the user scrolls up.
4. **Screenshots**: live gallery with lazy-loaded thumbnails, grouping by page/screen, and click to open the full viewer (see Module E).
5. **Network**: compact live request table (shared component with Module G), with failure highlighting and capability state banner if unsupported or not verified.
6. **Findings**: live finding stream with severity badges and quick open to the finding detail.
7. **Map** (only when real discovery data exists): graph of discovered pages/screens and navigation edges, nodes colored by finding severity, click to filter logs/findings to that page. If the adapter does not produce a navigation graph, show an `UnsupportedState` rather than inventing edges.

### Real-time event stream

Use WebSocket to stream actual execution events. Support (adapt names to the existing event model if one exists):

- `crawl.started`, `crawl.progress`, `crawl.completed`, `crawl.failed`
- `page.discovered`, `screen.discovered`
- `navigation.started`, `navigation.completed`
- `interaction.started`, `interaction.completed`
- `screenshot.captured`
- `network.request`, `network.failure`
- `console.error`
- `finding.detected`
- `analysis.completed`
- `evidence.created`

Do not invent a second incompatible event system.

### Reliability behavior

- Automatic reconnection with exponential backoff and jitter; on reconnect, request missed events since the last received sequence number and de-duplicate by event ID.
- Execution state recovery after page refresh from backend-persisted state and events.
- A WebSocket disconnect must **not** cancel a crawl. The backend is the authoritative source of job state.
- Banner on disconnect: "Connection lost. The crawl continues on the server. Reconnecting…"
- Event batching (for example flush at most every 100 to 250 ms) to keep the UI smooth under high throughput.
- Completed/failed sessions open in the same layout in "review mode" using persisted events.
- Failed sessions surface the failure reason, last successful step, and a link to relevant logs.

## Module E: Evidence Explorer

An inspection workspace for all captured evidence.

### Layout

Three-region layout: filter/tree rail (by session, page/screen, evidence type), central grid/list/timeline, and details panel.

### Views

- **Gallery grid** (virtualized, lazy-loaded thumbnails, adjustable size), **List**, and **Timeline** modes.
- Group by page/screen, by interaction, by finding, or by time.
- Filter by evidence type (screenshot, DOM, accessibility, console, network), crawl session, finding association, time range.

### Screenshot viewer (full-screen overlay)

- Zoom (wheel/pinch/keyboard `+`/`-`/`0`), pan, fit-to-screen/100%, rotate not required.
- Previous/next navigation (`[`/`]` or arrow keys), filmstrip of neighbors, position counter.
- Neutral backdrop options (dark, checkerboard, mid-gray).
- Metadata sidebar: evidence ID (copy), timestamp, dimensions, size, session, page/screen, URL, interaction, associated findings, capture metadata.
- **Element overlays** (bounding boxes) only when the evidence actually contains element geometry; toggleable. Never draw fabricated highlights.
- **Before/after comparison**: side-by-side, swipe/slider, and difference overlay modes, with alignment/size mismatch warnings. Available only when two real comparable screenshots exist.
- Download of the (already redacted) image where policy allows.

### Other evidence types

- Console: structured list with level, message, source location, stack (redacted).
- Network: link to Module G with the relevant request preselected.
- DOM/Accessibility: read-only structured tree viewer with search, expand/collapse, and sensitive-value redaction; show `Unsupported`/`Not verified` when the adapter cannot provide them.

### Evidence item details

Evidence ID, timestamp, type, related session, related page/screen, related interaction, associated finding(s), capture metadata. Cross-links are navigable in both directions (finding ↔ evidence ↔ interaction ↔ event).

Never invent evidence. Apply the existing redaction policy before any evidence is exposed, and show a `RedactedValue` indicator where content was masked.

## Module F: Analysis and Findings

A structured triage workspace.

### Findings list

- Master/detail layout: dense `DataTable` on the left, details panel on the right; keyboard navigation (`j/k`, `Enter`).
- Columns: severity, title, category, affected page/screen, platform, session, detection time, analysis level (L1/L2), confidence, status.
- Top summary bar: counts by severity (clickable to filter), total, and trend vs previous session of the same project when real history exists.
- Filters: severity, category, application type, crawl session, status, analysis level, text search; saved filter views; URL-synced.
- Group by: category, page/screen, severity, root cause (when available). Duplicate/similar findings grouped with an occurrence count when the engine provides fingerprints; otherwise no grouping is invented.
- Bulk actions (only if persistence supports them): change status, export selection.

Severity levels: Critical, High, Medium, Low, Informational.

### Status workflow (only if persisted by the backend)

Open → Acknowledged → Resolved / False positive / Won't fix. If the backend lacks finding-status persistence, implement it in the storage layer (documented) or hide the control; never fake it client-side.

### Finding detail view (structured sections)

1. **Header**: title, severity badge, category, status, analysis level, confidence meter, detection timestamp.
2. **Summary**.
3. **Technical description**.
4. **Impact**.
5. **Detection method** (which analyzer/rule/engine produced it).
6. **Evidence**: related screenshot (with overlay if geometry exists), relevant network and console evidence, DOM/accessibility snippets, each deep-linking into the Evidence Explorer.
7. **Root-cause analysis**: if available. Every statement carries an **Observed** or **Inferred** badge. Inferred content is visually distinct (for example dashed border, "Inferred" label) with the basis for the inference shown.
8. **Recommended remediation**.
9. **History**: occurrences across sessions for the same project (when fingerprints exist), first seen, last seen, and whether persistent/new/resolved.

Do not present unavailable Level 2 analysis as completed analysis; show an explicit "Level 2 analysis not available for this session/platform" state with the reason.

## Module G: Network Inspector

A DevTools-quality network experience.

### Layout

Filter bar on top; request table (with optional waterfall column) in the main area; request details in the details panel.

### Request table

Columns (toggleable, resizable): status, method, URL (middle-truncated), type, initiator (if available), size (request/response where available), time, waterfall. Virtualized for large volumes. Row coloring and icons for failures (4xx/5xx/failed/blocked), with a text status as well.

### Features

- Search (URL, header names, status), regex toggle.
- Filters: method, status class (2xx/3xx/4xx/5xx/failed), resource type, domain, duration threshold, "failures only".
- **Waterfall/timeline view** showing real timing phases where the adapter provides them (otherwise total duration only).
- Summary strip: total requests, failed count, total transferred, slowest request, error rate, all computed from real data.
- **Details panel tabs**: Headers (request/response, safe values only), Payload (only if capturing is enabled and policy-safe, redacted), Response preview (size-limited, redacted), Timing, Related finding/evidence.
- WebSocket connections list with frames summary where supported, otherwise a clear `Unsupported` or `Not verified` state.
- Copy as cURL only with sensitive headers/tokens stripped (placeholders inserted).
- Export filtered view as redacted JSON.

Sensitive headers, tokens, cookies, and credentials are redacted server-side and displayed through `RedactedValue`.

If a platform cannot provide network information, display `Unsupported` or `Not verified` with the reason, never an empty table that implies a clean result.

## Module H: Reports

A report management workspace that reuses the existing reporting engine (no frontend report generator).

### Capabilities

Crawl summary, technical findings report, evidence-backed report, Level 1 report, Level 2 report (where implemented), comparison report; export as HTML, JSON, PDF (only formats actually supported; others shown as unavailable with reason).

### UI

- Reports table: title, project, crawl session, type, generated date, finding counts by severity, status (Queued / Generating / Ready / Failed), size, download action.
- **Generate report dialog**: choose session(s), report type, format(s), options (include evidence, include network, redaction level where applicable), with a summary of what will be included.
- **In-app preview** for HTML reports (sandboxed iframe with strict sandbox attributes and no script execution), with open-in-new-tab and download actions.
- Generation progress and failure reasons are shown; generation is a backend job whose state survives refresh.
- Downloads go through the controlled endpoint with safe filenames and correct content types.

## Module I: Baselines and Comparison

Only expose comparison features that are implemented and verified.

- Baseline list with project, source session, created date, notes, and finding counts.
- Create baseline from a completed session (confirmation, optional note).
- **Comparison workspace**: select two sessions (or baseline vs session) from filtered pickers; summary cards for New, Resolved, Persistent findings with counts and severity breakdown.
- Tabs: Findings diff (three-column or grouped list with clear New/Resolved/Persistent badges), Screenshot diff (side-by-side, slider, difference overlay with page matching shown explicitly), Network/console differences where supported.
- Clear warnings when sessions are not comparable (different platform, config, or target) and when matching is approximate.
- Export comparison report via the reporting engine.

## Module J: Settings

Sections: General, Appearance (theme, density), Default crawl configuration, Evidence storage, Screenshots, Logging, Safety defaults, Adapter capabilities, Backend connection status, Application version, System diagnostics, Keyboard shortcuts.

- **Adapter capability matrix**: a table of platforms (rows) by capabilities (columns) using `CapabilityBadge`, with reason and last-verified information where known, sourced from the Capability Registry. This is the single place that explains platform limitations in depth.
- **Diagnostics**: backend version, Node version, uptime, API and WebSocket health, storage usage (sizes only, no paths beyond safe display), recent backend errors (redacted), and a "Copy diagnostics" action for bug reports.
- Do not expose secrets or sensitive filesystem contents.

---

# 7. Backend API Design

Implement a REST API that exposes existing crawler functionality.

### Health and system

- `GET /api/health`
- `GET /api/system/status`
- `GET /api/capabilities`

### Projects

- `GET /api/projects`, `POST /api/projects`
- `GET /api/projects/:id`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`

### Crawl sessions

- `GET /api/crawls`, `POST /api/crawls`
- `GET /api/crawls/:id`
- `POST /api/crawls/:id/cancel`, `POST /api/crawls/:id/pause`, `POST /api/crawls/:id/resume`
- `GET /api/crawls/:id/events?since=<seq>` (event replay and recovery)
- `POST /api/crawls/preflight` (configuration pre-flight checks)
- `POST /api/safety/evaluate-url` (evaluate a URL against a safety config using the real safety engine)

Only implement lifecycle endpoints supported by the underlying engine.

### Evidence

- `GET /api/crawls/:id/evidence`
- `GET /api/evidence/:id`
- `GET /api/evidence/:id/content` (supports thumbnails via a size parameter where feasible)

### Findings

- `GET /api/crawls/:id/findings`, `GET /api/findings`
- `GET /api/findings/:id`
- `PATCH /api/findings/:id` (status changes, only if persistence is implemented)

### Network

- `GET /api/crawls/:id/network`
- `GET /api/crawls/:id/network/:requestId`

### Reports

- `GET /api/reports`, `POST /api/reports`
- `GET /api/reports/:id`, `GET /api/reports/:id/download`

### Baselines and comparisons

- `GET /api/baselines`, `POST /api/baselines`, `GET /api/baselines/:id`
- `POST /api/comparisons`

### Search and notifications

- `GET /api/search?q=` (backs the command palette)
- `GET /api/notifications`, `POST /api/notifications/:id/read`

### WebSocket

- `/ws/crawls/:id`

Use a consistent response structure:

    {
      "success": true,
      "data": {},
      "error": null,
      "timestamp": "ISO-8601"
    }

Errors use proper HTTP status codes, a stable error `code`, a human-readable `message`, and a correlation ID.

Add pagination (cursor or offset with total where cheap) to all collection endpoints, plus sorting and filtering parameters that match the UI's filters.

Validate all inputs. Do not return raw internal objects that could expose secrets or internal filesystem paths.

Do not fabricate endpoints that return hardcoded demonstration data. If an existing service cannot support an endpoint, return an explicit `501`/unsupported response or leave the capability unavailable.

---

# 8. Data Model and Persistence

Inspect existing persistence mechanisms before introducing a database. Reuse existing project/session/evidence storage where appropriate. If persistence is missing, introduce a small, clearly documented storage layer.

Potential entities: Project, CrawlConfiguration (presets), CrawlSession, CrawlEvent (with monotonically increasing sequence per session), EvidenceMetadata, Finding (with status and fingerprint), Report, Baseline, Comparison, Notification, UserPreferences.

Do not duplicate large screenshot files or evidence blobs. Store metadata and use the existing evidence storage for content.

Support session recovery, execution history, project relationships, evidence references, report metadata, consistent UTC timestamps, and versioned migrations.

---

# 9. Real-Time Event Architecture

    Crawler Engine -> Event Publisher -> Backend Event Manager -> WebSocket Gateway -> React Dashboard

Requirements:

- Typed event definitions shared between backend and frontend (shared schema package).
- Event validation, crawl-session association, timestamps, and per-session sequence numbers.
- Ordering where possible, duplicate handling by event ID.
- Reconnection with catch-up via `since` sequence.
- Backpressure handling and bounded buffers.
- Persist important events so a refresh does not lose history.
- Heartbeat/ping so the UI can accurately show connection health.
- Do not rely exclusively on frontend state for execution status.

---

# 10. Security and Safety Requirements

Implement:

- Strict API input validation.
- Path traversal protection and local filesystem access restrictions.
- URL validation.
- Origin restrictions and secure WebSocket origin validation.
- Sensitive information redaction (server-side, before data leaves the backend).
- Safe report download handling and sandboxed HTML report preview.
- Protection against unauthorized crawl execution.
- Explicit user confirmation for dangerous operations (enforced by the backend, not only the UI).
- Restricted CORS configuration.
- Secure handling of environment variables; no secrets in frontend bundles.
- No arbitrary filesystem path exposure.
- No unrestricted shell execution from API endpoints.
- Content Security Policy and standard security headers for the served dashboard.
- Rate limiting on expensive endpoints (crawl launch, report generation).

If the backend is exposed beyond localhost, implement suitable authentication and authorization before allowing access. For local operation, bind to localhost by default.

The dashboard must not introduce new destructive crawler behavior. The backend re-validates all safety settings regardless of what the frontend sends.

---

# 11. Frontend Code Architecture

Organize by feature:

    dashboard/
      src/
        app/
          App.tsx
          router.tsx
          providers.tsx

        components/
          layout/          (AppShell, Sidebar, TopBar, DetailsPanel, CommandPalette)
          common/          (StatusBadge, SeverityBadge, CapabilityBadge, EmptyState, ErrorState, ...)
          charts/
          data-display/    (DataTable, FilterBar, CodeBlock, KeyValueList, ...)
          dialogs/
          ui/              (shadcn/ui primitives)

        features/
          dashboard/
          projects/
          crawl-configuration/
          crawl-monitor/
          evidence/
          findings/
          network/
          reports/
          baselines/
          settings/

        hooks/
        services/
          api/
          websocket/

        stores/
        schemas/           (consume shared Zod schema package)
        types/
        utils/
        styles/            (tokens.css, globals.css)

Use reusable components, typed API clients, feature-specific hooks, centralized error handling, query caching and invalidation tied to events, controlled forms, consistent loading states, error boundaries (per route and per major panel), and lazy-loaded routes with code splitting.

Keep UI state separate from server state: TanStack Query for backend data, Zustand for shared client state (layout, theme, density, selection, live-event buffers). Reflect shareable UI state (filters, selected item, active tab) in the URL.

Avoid giant components; set a soft limit (for example ~250 lines) and extract hooks/subcomponents.

---

# 12. Testing Requirements

The UI must be tested as a real application.

### Frontend tests (unit/component)

Navigation, command palette, project creation and editing, crawl configuration validation (per step and full), capability-based disabling, safety posture computation display, launch confirmation, live event rendering, WebSocket disconnection/reconnection and catch-up, log virtualization and auto-scroll behavior, screenshot viewer (zoom, navigation, comparison), finding filtering and detail rendering (Observed vs Inferred), network filtering and redaction display, report generation and downloads, all empty/error/unsupported/not-verified/partial states.

### End-to-end tests (Playwright)

Cover the primary user journeys against a real running backend and a controlled local test application, including keyboard-only navigation, light/dark themes, and responsive breakpoints (1440, 1024, 768).

### Accessibility tests

Run axe checks on every primary route and key dialogs; verify focus management, live-region behavior, and reduced-motion handling.

### Visual regression

Capture baseline screenshots of key screens and shared components (using a controlled seeded backend dataset for tests only, clearly separated from production code and never shipped) to detect unintended UI changes.

### Backend tests

API validation, project CRUD, crawl lifecycle and state machine, session persistence, event publishing and sequencing, WebSocket communication and catch-up, evidence retrieval, report retrieval, safety restrictions enforced server-side, path traversal protection, redaction.

### Integration tests

1. Create a project.
2. Configure a web crawl through the wizard.
3. Pass pre-flight and launch the existing crawler.
4. Receive actual execution events in the Live Monitor.
5. Capture screenshots.
6. Retrieve evidence in the Evidence Explorer.
7. Retrieve actual findings and open a finding detail.
8. Inspect network data (or the honest unsupported state).
9. Generate and download a report.
10. Reopen the session after a refresh and inspect its history in review mode.

Use a controlled local test application. Do not use production websites. Do not weaken existing crawler tests.

---

# 13. Performance and Reliability

Targets (measure and report actual results):

- Initial route interactive in under ~2 s on a typical developer machine (production build, local backend).
- Smooth interaction (no long main-thread tasks over ~50 ms) while ingesting at least ~500 events/second in the Live Monitor.
- Tables and logs remain responsive with 100k rows through virtualization and pagination.
- Initial JS bundle budget documented and enforced (route-level code splitting; heavy libraries like charts, graph, and viewer lazy-loaded).

Implement: event batching, log virtualization, pagination, lazy-loaded and size-appropriate thumbnails, efficient image rendering, WebSocket cleanup, request cancellation (AbortController), error boundaries, background job isolation, controlled concurrency, and memory leak prevention (bounded in-memory event buffers with eviction and "load more from server" for history).

Do not send full-resolution screenshots through WebSocket events. Send metadata and retrieve the image through a controlled evidence endpoint. The dashboard must not block the crawler's execution.

---

# 14. Implementation Strategy

Implement incrementally, but deliver a complete integrated application.

### Stage 1 — Architecture and Integration Assessment
Inspect the repository; identify reusable services and missing backend capabilities; define API boundaries and event contracts; document the integration architecture; identify blockers from the audit; produce the feature classification (Section 2).

### Stage 2 — Backend Foundation
API server; health and capability endpoints; Capability Registry; project management; crawl-session management and state machine; integrate the existing orchestrator; event publishing, persistence, and WebSocket communication.

### Stage 3 — Design System and Frontend Foundation
Initialize React/TypeScript; configure Tailwind, tokens, shadcn/ui; build the shared component library and catalog (Section 5.4); implement the app shell, sidebar, top bar, command palette, details panel, theming, and density; API integration, global error handling, notifications, and keyboard shortcuts.

### Stage 4 — Core Dashboard
Overview, Projects, New Crawl wizard (with pre-flight and safety posture), Live Monitor, Crawl History.

### Stage 5 — Inspection and Analysis
Evidence Explorer (including the viewer), Findings triage, Network Inspector, technical diagnostics, Level 1 and Level 2 interfaces where supported.

### Stage 6 — Reports and Baselines
Report management, preview, downloads, baseline creation, session comparison.

### Stage 7 — Settings, Polish, and Hardening
Capability matrix, safety defaults, diagnostics, accessibility audit and fixes, responsive pass, motion/reduced-motion pass, visual polish review of every screen against Section 5, security hardening, performance optimization.

### Stage 8 — Integration Verification
Run frontend, backend, e2e, accessibility, and visual tests; run existing crawler tests; run TypeScript compilation and production builds; test an actual local web crawl; test Electron integration where possible; verify screenshot/evidence retrieval and report generation.

Do not skip integration verification.

---

# 15. Capability-Aware UI

Mandatory requirement.

DP Crawler supports different platforms with different inspection capabilities. Create a Capability Registry that exposes the actual status of each adapter and inspection feature.

Example (illustrative only; populate from actual adapter capabilities and verified status):

    {
      "platform": "electron",
      "capabilities": {
        "navigation": { "state": "supported", "reason": null, "verifiedAt": "ISO-8601" },
        "screenshots": { "state": "supported", "reason": null, "verifiedAt": "ISO-8601" },
        "domInspection": { "state": "unsupported", "reason": "..." },
        "networkMonitoring": { "state": "not_verified", "reason": "..." },
        "accessibility": { "state": "not_verified", "reason": "..." }
      }
    }

Three states: **Supported**, **Unsupported**, **Not verified**.

The UI explains why a feature is unavailable when that information exists, and uses `CapabilityBadge` consistently in the New Crawl wizard, Live Monitor, Evidence Explorer, Network Inspector, Findings (analysis level availability), and Settings.

Never present an unsupported capability as working. Never mark a capability supported merely because a class or method exists; "Supported" requires verification by an actual test or documented verified run.

---

# 16. Documentation

Create:

- `DASHBOARD_ARCHITECTURE.md`
- `DASHBOARD_API_DOCUMENTATION.md`
- `DASHBOARD_SETUP.md`
- `DASHBOARD_TESTING.md`
- `DASHBOARD_DESIGN_SYSTEM.md` (tokens, components, states, accessibility rules, shortcuts)
- `DASHBOARD_IMPLEMENTATION_REPORT.md`

Document architecture, frontend and backend setup, API endpoints, WebSocket event contracts (including sequencing and catch-up), environment variables, how the dashboard starts the existing crawler, how evidence is retrieved, the capability registry and its verification basis, testing commands, known limitations, and unverified capabilities.

Provide straightforward commands, for example:

    npm run dashboard:dev
    npm run dashboard:build
    npm run api:dev
    npm run dashboard:test
    npm run dashboard:e2e

Adapt scripts to the actual repository and do not break existing CLI commands.

---

# 17. Definition of Done

The implementation is complete only when:

- The dashboard and backend start successfully and communicate correctly.
- Existing CLI functionality remains intact.
- Projects can be created and managed.
- Crawl configurations can be validated (wizard, pre-flight) and submitted.
- The existing crawler can be launched through the dashboard.
- Actual execution events appear in real time; crawl status survives browser refresh; reconnection catches up without duplicates.
- Screenshots and evidence can be inspected with the full viewer.
- Actual findings can be triaged and viewed with Observed vs Inferred clarity.
- Network data is displayed where supported, honest states elsewhere.
- Reports can be generated, previewed, and downloaded where implemented.
- Platform capabilities are accurately represented everywhere.
- Safety restrictions are enforced by the backend.
- Every screen implements loading, empty, filtered-empty, error, unsupported, not-verified, partial, and disconnected states where applicable.
- Accessibility checks pass (no serious/critical axe violations on primary routes); keyboard-only operation verified.
- Dark and light themes both pass contrast checks; responsive layouts verified at 1440, 1024, and 768 widths.
- Frontend, backend, e2e, and existing crawler tests pass (report actual results).
- TypeScript compilation and production builds succeed.
- Performance targets measured and reported.
- Documentation is complete.

If any requirement cannot be completed because an existing crawler feature is broken or missing, document the blocker and expose an honest UI state instead of implementing a fake result.

---

# 18. Final Instructions

Start by inspecting the repository and existing technical audit reports. Then present a concise implementation plan based on the actual codebase, including the feature classification and the list of UI states that must show Unsupported/Not verified.

Proceed with implementation, making incremental and reversible changes.

Do not stop after generating a design or frontend mockup. Do not use hardcoded sample data as if it were real crawler data. Do not rebuild existing crawler functionality unnecessarily. Do not silently ignore TypeScript errors, failed tests, missing capabilities, or integration problems. Preserve the existing CLI and engine architecture. Do not commit or push anything to GitHub.

Before declaring the UI complete, perform a visual self-review of every screen against Section 5 (tokens, hierarchy, density, states, accessibility, responsiveness) and fix deviations.

At completion, provide a detailed implementation report covering:

1. Architecture implemented.
2. New files and directories.
3. Existing files modified.
4. Backend functionality implemented.
5. Frontend functionality implemented (per module, including UI enhancements delivered).
6. API endpoints implemented.
7. WebSocket events implemented.
8. Existing crawler integrations.
9. Tests executed and their actual results (unit, e2e, accessibility, visual).
10. Production build results and performance measurements.
11. Remaining limitations.
12. Unsupported and unverified capabilities.
13. Exact commands to start the dashboard and backend.

**Final objective:** Transform DP Crawler V5 from a primarily CLI-operated inspection tool into a complete, professional, interactive application-inspection platform with a polished, accessible, capability-honest web dashboard, while preserving the existing crawler engine and its architecture.
