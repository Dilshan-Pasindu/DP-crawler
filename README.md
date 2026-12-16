<div align="center">

<a href="https://www.npmjs.com/package/dp-crawler">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Dilshan-Pasindu/DP-crawler/dev/assets/banner-dark.svg">
    <img alt="DP Crawler: safety-first UI exploration and evidence-backed diagnostics" src="https://raw.githubusercontent.com/Dilshan-Pasindu/DP-crawler/dev/assets/banner-light.svg" width="100%">
  </picture>
</a>

<br><br>

[![npm version](https://img.shields.io/npm/v/dp-crawler?style=flat-square&logo=npm&color=cb3837)](https://www.npmjs.com/package/dp-crawler)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A524-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-6366f1?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-web%20%C2%B7%20Electron%20%C2%B7%20Tauri%20%C2%B7%20macOS%20%C2%B7%20Windows%20%C2%B7%20Java-0ea5e9?style=flat-square)](#platform-coverage)
[![Status](https://img.shields.io/badge/status-beta-f59e0b?style=flat-square)](#known-limitations)

**Find what breaks. Prove it with evidence. Never damage the application you test.**

[Installation](#installation) &nbsp;·&nbsp; [Quick start](#quick-start) &nbsp;·&nbsp; [Dashboard](#dashboard) &nbsp;·&nbsp; [CLI](#cli-reference) &nbsp;·&nbsp; [Configuration](#configuration) &nbsp;·&nbsp; [Safety](#safety-and-privacy) &nbsp;·&nbsp; [Platforms](#platform-coverage) &nbsp;·&nbsp; [FAQ](#faq)

</div>

<br>

```bash
npm install -g dp-crawler && dpcrawl serve
```

One command installs the tool. The second starts the API, the dashboard, and a local worker, then opens `http://127.0.0.1:4170`.

---

## Overview

DP Crawler explores an application the way a careful tester would. It discovers interactive controls, decides whether each action is safe, exercises the ones that are within your scope, and records exactly what happened. Every finding is backed by captured evidence: screenshots, console output, exceptions, and network metadata.

You can operate it from a **live dashboard** for interactive review, or from the **`dpcrawl` CLI** for scripts and CI. Both drive the same crawl engine.

```mermaid
flowchart LR
    A["Discover<br/>controls"] --> B["Safety<br/>gate"]
    B --> C["Act within<br/>scope"]
    C --> D["Capture<br/>evidence"]
    D --> E["Analyze<br/>findings"]
    E --> F["Report"]
    style B fill:#312e81,stroke:#818cf8,color:#fff
    style D fill:#064e3b,stroke:#34d399,color:#fff
    style E fill:#4a044e,stroke:#e879f9,color:#fff
```

> [!NOTE]
> A `PASS` means an interaction produced a correlated reaction with no attributed application error. It does **not** prove that a login succeeded or that data was saved. Use [success criteria](#verifying-expected-outcomes) to verify real outcomes.

### At a glance

| | |
| --- | --- |
| **Targets** | Chromium web apps, Electron, Tauri, macOS AppKit, Windows desktop, Java Swing |
| **Interfaces** | Web dashboard and `dpcrawl` CLI |
| **Analysis** | 7 deterministic rule families (Level 1) plus optional advisory analysis (Level 2) |
| **Outputs** | HTML, JSON, and Markdown reports with linked evidence |
| **Safety** | Default-deny action policy, separate network guard, redaction, and pixel masking |
| **Runtime** | Node.js 24+, local-first, no database required |

## Key capabilities

<table>
<tr>
<td width="33%" valign="top">

**Default-deny safety**<br>
Destructive actions, unknown mutations, payments, and out-of-scope navigation are blocked unless you explicitly allow them. Clicks and network requests are evaluated independently.

</td>
<td width="33%" valign="top">

**Evidence for every finding**<br>
Screenshots, action records, console events, exceptions, and network metadata, with secrets redacted and sensitive fields pixel-masked.

</td>
<td width="33%" valign="top">

**Live monitoring**<br>
Follow a crawl in real time: browser frames, timeline, logs, network activity, and findings, with one-click cancellation.

</td>
</tr>
<tr>
<td valign="top">

**Human in the loop**<br>
The crawl pauses at login, OTP, and consent gates and waits for input in the dashboard. Submitted values are never persisted.

</td>
<td valign="top">

**Deterministic analysis**<br>
Level 1 rules classify findings with no AI provider required. Level 2 adds advisory explanations and never controls the crawl.

</td>
<td valign="top">

**Baselines and comparison**<br>
Save a reference run and identify new, resolved, persistent, and regressed findings, plus screenshot differences.

</td>
</tr>
<tr>
<td valign="top">

**Git impact scoping**<br>
Suggest routes to crawl from a commit, a local diff, or a public GitHub pull request.

</td>
<td valign="top">

**Distributed workers**<br>
Dispatch jobs to workers that run crawls on their own machine and upload verified evidence.

</td>
<td valign="top">

**CI friendly**<br>
Fail a pipeline by severity or by new findings, with documented exit codes.

</td>
</tr>
</table>

---

## Installation

### Requirements

| Requirement | Details |
| --- | --- |
| **Node.js 24 or newer** | Check with `node -v`. |
| **A Chromium browser** | Chrome, Edge, Brave, or Chromium for web crawls. Set `CHROMIUM_PATH` if it is not detected. |
| **Native helpers** *(optional)* | Needed only for Windows, macOS, or Java targets. See [Platform coverage](#platform-coverage). |

### Install from npm

```bash
npm install -g dp-crawler
```

> [!IMPORTANT]
> The package is named **`dp-crawler`**. The command it installs is **`dpcrawl`**. Do not run `npm install -g dpcrawl`; that is a different package.

Verify the installation:

```bash
dpcrawl --version
dpcrawl --help
```

<details>
<summary><b>Other ways to install and manage</b></summary>

<br>

**Run without installing**

```bash
npx dp-crawler@latest serve
```

**Update or uninstall**

```bash
npm install -g dp-crawler@latest
npm uninstall -g dp-crawler
```

**Install from source** (for contributors; requires pnpm 10.10.0)

```bash
git clone https://github.com/Dilshan-Pasindu/DP-crawler.git
cd DP-crawler

npm install --global pnpm@10.10.0
pnpm install --frozen-lockfile
pnpm --dir dashboard install --frozen-lockfile

pnpm build:all
node dist/cli.js serve        # or: pnpm start
```

**Permission error on a global install?** Do not use `sudo`. Install Node with [nvm](https://github.com/nvm-sh/nvm) or configure a user-level npm prefix.

</details>

---

## Quick start

### 1. Launch the application

```bash
dpcrawl serve
```

This starts the API, serves the dashboard on the same address, registers a local worker, and opens your browser.

| Flag | Description | Default |
| --- | --- | --- |
| `--port <n>` | Listening port | `4170` |
| `--host <addr>` | Bind address | `127.0.0.1` |
| `--data-dir <path>` | Storage for projects, sessions, and evidence | `./.dpcrawl-dashboard` |
| `--ui-dir <path>` | Serve a custom dashboard build | bundled UI |
| `--no-open` | Do not open the browser | opens |
| `--no-worker` | Do not start the local worker | starts |

```bash
dpcrawl serve --port 4200 --data-dir ~/DP-Crawler-Evidence --no-open
```

> [!WARNING]
> The dashboard has **no user authentication**. It is a local operator tool and binds to `127.0.0.1` by default. Do not expose it to a network or the internet.

> [!TIP]
> Use an ordinary port. A few numbers (for example `4190`) are on the list that Node's `fetch` refuses, which prevents the local worker from reaching the API. If a port is busy, pass another with `--port`.

### 2. Run your first crawl

1. Start a **test application** and confirm it opens in your browser.
2. In **Projects**, create a project for it.
3. Open **New Crawl**, select the project, and confirm the target URL and scope.
4. Review the capture and safety settings, run the **preflight checks**, then launch.
5. Open the session from **Crawl History** to review findings, evidence, and reports.

> [!IMPORTANT]
> Always crawl a **test environment**. Even with safe defaults, a crawler interacts with a real application.

### 3. Or crawl from the command line

Create `crawler.config.json` and point it at your running test application:

```json
{
  "profiles": {
    "local": {
      "target": {
        "platform": "web",
        "adapter": "cdp",
        "startUrl": "http://127.0.0.1:3000/",
        "allowedOrigins": ["http://127.0.0.1:3000"]
      },
      "limits": { "maxDepth": 2, "maxInteractions": 25, "maxRunMinutes": 5 }
    }
  }
}
```

```bash
dpcrawl doctor  --config crawler.config.json --profile local                       # verify setup
dpcrawl inspect --config crawler.config.json --profile local --out discovery.json  # discover, no clicks
dpcrawl run     --config crawler.config.json --profile local --out reports         # run the crawl
```

Add `--headed` to display the browser window during a web run.

<!--
SCREENSHOTS: add images to assets/ and uncomment.

## Screenshots

| Live Monitor | Findings |
| :-: | :-: |
| ![Live Monitor](assets/screenshot-live-monitor.png) | ![Findings](assets/screenshot-findings.png) |
| **Evidence Explorer** | **Network Inspector** |
| ![Evidence Explorer](assets/screenshot-evidence.png) | ![Network Inspector](assets/screenshot-network.png) |
-->

---

## Dashboard

| Screen | Purpose |
| --- | --- |
| **Overview** | Session and finding aggregates, health, severity and platform charts, recent crawls |
| **Projects** | Manage applications under test and their history |
| **New Crawl** | Five-step wizard (target, scope, capture, safety, review) with presets and preflight checks |
| **Crawl History** | Filterable list of every session |
| **Live Monitor** | Status, counters, live browser frame, timeline, logs, network, findings, graph, cancel |
| **Evidence Explorer** | Filter, zoom, and compare screenshots and artifacts |
| **Findings** | Severity filters, observed vs. inferred, triage, and a Kanban board |
| **Network Inspector** | Request table with details and a timing waterfall |
| **Reports** | Generate, inspect, and download reports |
| **Baselines** | Save reference runs and compare sessions |
| **Workers** | Connected hosts, capabilities, and job dispatch |
| **Settings** | Appearance, diagnostics, and the capability matrix |

The interface supports light, dark, and system themes, compact density, a command palette, and keyboard shortcuts.

<details>
<summary><b>Interactive input (login, OTP, consent)</b></summary>

<br>

When the crawler reaches a recognized gate, it pauses that branch, raises a request in the **Input Center**, and continues after you submit values or skip. Requests time out after five minutes by default.

- Submitted values stay in memory. They are never written to persisted events, evidence, or reports.
- Requests appear in the **dashboard window**, not in the target browser. If you only watch the target, check the dashboard.
- Approving input lets the crawler fill fields. A login `POST` remains subject to the [network guard](#safety-and-privacy).

</details>

<details>
<summary><b>Git impact analysis</b></summary>

<br>

In **New Crawl, Scope, Suggest from Git Changes**, enter a local repository path or a public `https://github.com/OWNER/REPO` URL, plus a commit SHA, PR number, or base and head refs. DP Crawler lists changed files and infers routes to crawl.

- Routes are inferred from file paths, not a dependency graph.
- If no browser route is recognized, changes are grouped by code area and the scope action stays disabled.
- A repository URL alone cannot start your application; a running target is still required.
- Remote analysis uses the unauthenticated GitHub API. Private repositories and rate-limited requests need a local checkout.

</details>

---

## CLI reference

Run `dpcrawl <command> --help` for every option.

| Command | Purpose |
| --- | --- |
| `serve` | Start the API, dashboard, and local worker with one command |
| `doctor` | Validate a config, runtime dependencies, permissions, and safety capabilities |
| `validate` | Parse a config and report warnings without crawling |
| `capabilities` | Show adapter capabilities on this host |
| `inspect` | Discover controls without clicking |
| `run` | Execute a safety-gated crawl |
| `scenario` | Run a deterministic multi-step scenario with assertions |
| `auth` | Capture and verify saved authentication state |
| `report` | Regenerate HTML, JSON, or Markdown from saved evidence |
| `analyze` | Re-run Level 1 (and optional Level 2) analysis |
| `enrich` | Add explanations to a saved `report.json` |
| `compare` | Compare a baseline run with a current run |
| `accept` | Print suggested baseline acceptance JSON for review |
| `git-impact` | Suggest paths for a scoped crawl from Git changes |

> `doctor`, `validate`, `inspect`, and `run` require `--config <file>` and `--profile <name>`.

### Continuous integration

```bash
dpcrawl run --config crawler.config.json --profile local --out reports --fail-on high
```

| `--fail-on` | The run fails when |
| --- | --- |
| `none` | Never |
| `new` | A finding is new compared with the baseline |
| `any` | Any active finding exists |
| `high` | A high or critical finding exists |
| `critical` | A critical finding exists |

| Exit code | Meaning |
| :-: | --- |
| `0` | Success |
| `1` | Findings matched the `--fail-on` policy |
| `2` | The run was blocked by a safety rule |

---

## Configuration

A config file holds a `profiles` map. Each profile combines a target, limits, safety rules, authentication, and evidence options.

| Setting | Default | Range |
| --- | :-: | --- |
| `maxDepth` | 3 | 0 to 20 |
| `maxInteractions` | 200 | 1 to 10,000 |
| `maxRunMinutes` | 30 | up to 240 |
| `maxPages` | 50 *(CLI)* | n/a |
| `maxElementRetries` | 1 | 0 to 5 |
| `maxRediscoveryPerState` | 3 | 1 to 20 |

**Platforms:** `web`, `windows`, `macos`, `java-windows`, `java-macos`
**Adapters:** `cdp`, `electron-cdp`, `tauri-webview`, `windows-uia`, `macos-ax`, `java-access-bridge`

<details>
<summary><b>Authentication modes</b></summary>

<br>

| Mode | Behavior |
| --- | --- |
| `none` | No saved authentication |
| `replay` | Load saved browser state (cookies, local and session storage) |
| `api-token` | Read a token from an environment variable and set auth headers |
| `interactive` | Capture a manual login with `dpcrawl auth` |

Saved authentication files are sensitive. Keep them out of source control.

</details>

### Verifying expected outcomes

Add `successCriteria` to check the state after an action. Every check you supply must match.

```json
{
  "successCriteria": [
    { "actionKey": "el_0123456789abcdef", "expectedPath": "/dashboard", "expectedVisibleTestId": "dashboard-home" }
  ]
}
```

| Status | Meaning |
| --- | --- |
| `VERIFIED` | The explicit observations matched |
| `NOT_VERIFIED` | They did not match, or discovery failed |
| `NOT_CONFIGURED` | No rule was supplied |

<details>
<summary><b>Environment variables</b></summary>

<br>

| Variable | Purpose |
| --- | --- |
| `DPCRAWL_API_HOST`, `DPCRAWL_API_PORT` | API bind address and port (`127.0.0.1`, `4170`) |
| `DPCRAWL_DASHBOARD_DATA_DIR` | Data directory (default `.dpcrawl-dashboard`) |
| `CHROMIUM_PATH` | Path to Chrome or Chromium |
| `DPCRAWL_SERVER_URL` | Dashboard API address for a remote worker |
| `DPCRAWL_WORKER_ENROLLMENT_TOKEN` | Shared worker enrollment token |
| `OPENROUTER_API_KEY` | Key for the OpenRouter free Level 2 provider |

</details>

---

## Evidence and reports

```text
<data-dir>/
├── runs/<sessionId>/
│   ├── report.html · report.json · bugs.md
│   └── <runId>/evidence/
│       ├── screenshots/
│       ├── console-messages.jsonl
│       ├── exceptions.jsonl
│       └── network-requests.jsonl
├── sessions/<sessionId>/events.jsonl
└── reports/
```

By default the data folder is `./.dpcrawl-dashboard` in the directory where you run the command. Use `--data-dir` to choose a fixed location.

### Level 1: deterministic analysis

Seven rule families run with no external service: uncaught exceptions, console error groups, network failures, HTTP error responses, navigation failures, repeated failures, and capability failures. Each finding carries a stable ID, a **failure class** (`application`, `automation`, `environment`, `inconclusive`), a **certainty** (`observed`, `likely`, `hypothesis`), and direct evidence references.

### Level 2: advisory analysis

Level 2 adds explanations and remediation hints through a deterministic, OpenAI-compatible, or OpenRouter free provider. It never decides which UI actions run, and a provider failure leaves the Level 1 report intact. Providers receive only generated finding aliases and closed-set categories, never raw URLs, screenshots, DOM, network bodies, titles, or error text.

<details>
<summary><b>Set up OpenRouter (free)</b></summary>

<br>

Copy `.env.example` to `.env` on the machine running the crawl, set `OPENROUTER_API_KEY`, and keep `.env` out of Git. Restart the process after changing it, then enable Level 2 in **New Crawl, Capture** and choose **OpenRouter free**.

```bash
node --env-file=.env $(which dpcrawl) enrich reports/report.json --provider openrouter-free
```

Keys stay in the process environment and are never stored in a preset. Free-model limits are set by OpenRouter.

</details>

### Baselines and comparison

`dpcrawl compare` labels findings as **new**, **resolved**, **persistent**, or **regressed**, and compares screenshots with PNG utilities (no AI). A missing finding counts as fixed only if the run completed and the element was actually tested. `dpcrawl accept` prints suggestions for review and never silently rewrites a baseline.

---

## Safety and privacy

DP Crawler is designed so that it does not damage the application it tests.

| Layer | Behavior |
| --- | --- |
| **Action policy** | Global deny terms, target boundaries, profile rules, identity and visibility checks, and default rules for submit, save, delete, and payment. Exceptions target an exact element and action and require a reason. |
| **Network guard** | Allowed origins, denied endpoints, payment limits, and mutation rules. Unknown mutating requests are blocked, WebSockets need their own allowance, and service workers are blocked. |
| **Login requests** | Require an exact method and path exception, explicit mutation permission, and `MEDIUM` or `HIGH` environment verification. Ticking "test environment" alone is not enough. |
| **Redaction** | Credentials, tokens, private keys, auth values, emails, phone numbers, and sensitive query strings are redacted. Hostile labels are escaped. Request bodies are stored as metadata only. |
| **Pixel masking** | Password and configured mask selectors are masked in screenshots and live frames. A capture fails closed if a mask cannot be resolved. |

> [!WARNING]
> **"Redacted" does not mean "safe to share."** Masking covers matched controls and known patterns. Arbitrary secrets, canvas content, images, or unmarked text can still appear. For sensitive targets, disable screenshot capture (this also stops live frames) and review all evidence before sharing it.

> [!NOTE]
> Browser interception is not a machine sandbox. It does not cover native IPC, OS-level effects, WebRTC, Electron main-process networking, or Rust-side Tauri operations. Keep authentication files and evidence out of source control.

---

## Platform coverage

Run `dpcrawl capabilities` to see what is available on your machine.

| Target | Adapter | Notes |
| --- | --- | --- |
| **Chromium web apps** | `cdp` | Custom Chrome DevTools Protocol client; validated with browser fixtures |
| **Electron** | `electron-cdp` | Renderer coverage via CDP. Native AX/UIA fallback requires a matching app identity and excludes IPC and the main process |
| **Tauri (Windows)** | `tauri-webview` | WebView2 CDP, or identity-gated UIA fallback |
| **Tauri (macOS)** | `tauri-webview` | Accessible shell controls via AXUIElement; no inner WKWebView DOM |
| **macOS AppKit** | `macos-ax` | Requires Accessibility permission; Swift tooling to build helpers |
| **Java Swing** | `java-access-bridge` | Windows via Java Access Bridge, macOS via accessibility |
| **Windows desktop** | `windows-uia` | Requires an interactive session; .NET 8 to build helpers |

> [!NOTE]
> Native helpers (.NET, Swift, Java) are not bundled in the npm package yet. Web crawling works out of the box; native adapters need helpers built for your operating system.

### Distributed workers

The API queues jobs. A worker registers its capabilities, polls for compatible jobs, runs the crawl **on its own machine**, and uploads evidence. The server verifies the manifest and hashes before accepting a result.

- `dpcrawl serve` already includes a local worker.
- For a remote worker, set `DPCRAWL_SERVER_URL` to the API's HTTPS address and use the same `DPCRAWL_WORKER_ENROLLMENT_TOKEN` on both hosts.
- A preset's target URL is resolved **from the worker**, so a Windows worker can reach an app at `http://localhost:5173` on its own PC.
- Artifacts are limited to 64 MiB each. A lost worker marks the job `unknown`, and nothing is replayed.

---

## Architecture

```mermaid
flowchart TB
    subgraph Operate
        D["React dashboard"]
        C["dpcrawl CLI"]
    end
    D --> API["Fastify API"]
    API --> E
    C --> E["Crawl engine<br/><sub>exploration, safety, analysis</sub>"]
    API -->|dispatch| W["Worker host"]
    W -->|runs locally| E
    E --> A["Platform adapters"]
    E --> R["Evidence and reports"]
    A --> A1["Chromium CDP"]
    A --> A2["UIA, AX, Java helpers"]
    style E fill:#312e81,stroke:#818cf8,color:#fff
    style R fill:#064e3b,stroke:#34d399,color:#fff
```

The engine owns exploration and safety decisions; adapters handle platform interactions. The `brain` and `model` layers never import adapters or driver packages, and an architecture test enforces it.

| Path | Responsibility |
| --- | --- |
| `src/brain/` | Exploration, identity, safety, correlation, L1 rules, reports |
| `src/model/` | Platform-independent contracts |
| `src/adapters/` | Web, Electron, Tauri, Windows, macOS, Java |
| `src/dashboard/` | API server, shared schemas, worker |
| `dashboard/` | React frontend |
| `native/`, `fixtures/` | C# and Swift helpers; validation sample applications |

---

## Known limitations

DP Crawler is at **v0.1.0 (beta)**. Review these before relying on it:

- **Local operator tool.** No user authentication, roles, or tenancy. Do not host it publicly.
- **No pause or resume.** Only cancellation is implemented.
- **No PDF export.** Use HTML, JSON, or Markdown.
- **Local storage.** JSON, JSONL, and files; no database or cross-collection transactions.
- **State restoration depends on the adapter.** Returning to the start page is not a data rollback.
- **Native adapters** disable screenshots until masking is verified and need OS permissions plus an interactive desktop.
- **Reconstructed reports** cannot prove original coverage or safety guarantees.
- **Level 2** is advisory and needs a key on the executing host.
- **Node.js 24+** is required; there is no standalone binary yet.

The full list is in the [implementation report](docs/reports/crawer_implementation.md#16-known-limitations-and-implementation-gaps).

---

## FAQ

<details>
<summary><b>Is it safe to run against production?</b></summary>

<br>

No. Use a test or staging environment. The safety layers reduce risk but a crawler still interacts with a live application, and browser-level interception is not a sandbox.

</details>

<details>
<summary><b>Why does the install command differ from the command I run?</b></summary>

<br>

The npm package is `dp-crawler` and the executable it provides is `dpcrawl`. Install with `npm install -g dp-crawler`, then run `dpcrawl`.

</details>

<details>
<summary><b>Where is my evidence stored?</b></summary>

<br>

In the data directory, `./.dpcrawl-dashboard` by default (relative to where you ran the command). Use `--data-dir` or `DPCRAWL_DASHBOARD_DATA_DIR` to choose a fixed location.

</details>

<details>
<summary><b>Can I share the screenshots with my team?</b></summary>

<br>

Review them first. "Redacted" means matched sensitive regions were masked, not that the image is clean. See [Safety and privacy](#safety-and-privacy).

</details>

<details>
<summary><b>The server says the port is in use, or the worker crashes with "bad port".</b></summary>

<br>

Stop the process holding the port, or choose another with `--port`. Avoid ports on Node's blocked list (for example `4190`).

</details>

<details>
<summary><b>Do I need an AI key?</b></summary>

<br>

No. Level 1 analysis is fully deterministic. A key is only needed if you enable the optional Level 2 provider.

</details>

---

## Development

```bash
pnpm install --frozen-lockfile
pnpm --dir dashboard install --frozen-lockfile
pnpm exec playwright install chromium

pnpm api:dev          # API on 127.0.0.1:4170
pnpm dashboard:dev    # Vite on http://localhost:5174 (proxies /api and /ws)
```

| Command | What it checks |
| --- | --- |
| `pnpm check` | Typecheck, build, and the full test suite |
| `pnpm dashboard:test` | Dashboard unit and component tests |
| `pnpm dashboard:build` | Dashboard TypeScript and production bundle |
| `pnpm dashboard:e2e` | Dashboard browser tests (build first; install Playwright browsers) |

The suite contains **206 tests across 49 files** covering unit, contract, architecture, determinism, safety, and integration scenarios. Native checks require the matching OS, toolchain, permissions, and an interactive session. CI workflows for web, macOS, and Windows are in `.github/workflows/`.

<details>
<summary><b>Releasing</b></summary>

<br>

```bash
pnpm check && pnpm build:all
npm pack --dry-run
npm publish --tag beta
```

`prepublishOnly` runs `pnpm check && pnpm build:all` automatically. A published version can never be reused, so bump the version before each release.

</details>

### Contributing

Contributions are welcome. Please follow [AGENTS.md](AGENTS.md): strict TypeScript, [Conventional Commits](https://www.conventionalcommits.org) (for example `feat(cli): add serve command`), and tests alongside changes. Open an issue to discuss larger changes first.

---

## Documentation

| Guide | Covers |
| --- | --- |
| [Documentation index](docs/README.md) | All guides and validation records |
| [Implementation and architecture](docs/reports/crawer_implementation.md) | Execution, adapters, evidence, workers, limitations |
| [Complete architecture](docs/architecture/DP_Crawler_Complete_Architecture.md) | Design and planning |
| [Dashboard setup](docs/dashboard/DASHBOARD_SETUP.md) | Local setup and configuration |
| [Dashboard API](docs/dashboard/DASHBOARD_API_DOCUMENTATION.md) | REST endpoints and the WebSocket contract |
| [Dashboard testing](docs/dashboard/DASHBOARD_TESTING.md) | Test workflows and browser verification |
| Platform validation | [Windows](docs/architecture/phase-3-windows-validation.md), [Electron and Tauri](docs/architecture/phase-4-electron-tauri-validation.md), [macOS](docs/architecture/phase-5-macos-validation.md), [Java](docs/architecture/phase-6-java-validation.md), [Native fallback](docs/architecture/phase-8-validation.md) |
| Audit reports | [Technical audit](docs/reports/PROJECT_TECHNICAL_AUDIT_REPORT.md), [Remediation](docs/reports/POST_AUDIT_REMEDIATION_REPORT.md), [Electron CDP investigation](docs/reports/ELECTRON_CDP_INVESTIGATION_REPORT.md) |

---

<div align="center">

**DP Crawler** &nbsp;·&nbsp; Built for testers who want proof, not guesses.

Released under the [MIT License](LICENSE) &nbsp;·&nbsp; Created by [Dilshan Pasindu](https://github.com/Dilshan-Pasindu)

</div>
