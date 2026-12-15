# DP Crawler

![DP Crawler — safety-first UI exploration and evidence-backed diagnostics](dashboard/public/brand/banner.svg)

**Controlled UI exploration and evidence-backed diagnostics for web and desktop applications.**

DP Crawler discovers interactive controls, exercises them within a configured scope, and records what happened. Use the dashboard to watch a run and review its findings, or use the `dpcrawl` CLI for scripted checks and offline reports.

[Quick start](#quick-start) · [CLI reference](#cli-reference) · [Cross-platform workers](#cross-platform-workers) · [Platform coverage](#platform-coverage) · [Documentation](#documentation)

---

## What you can do

| Workflow | What DP Crawler provides |
| --- | --- |
| **Explore an application** | Start from a URL or supported desktop target, limit the run by depth, interactions, time, or route, and define expected outcomes. |
| **Watch a crawl** | Follow progress, screenshots, logs, and network activity in Live Monitor. Respond to requests for human input through Input Center when enabled. |
| **Investigate a finding** | Open a session from Crawl History to review its findings and reports. Use Evidence Explorer and Network Inspector to inspect captured artifacts. |
| **Compare runs** | Save baselines and compare findings or screenshot evidence where the runs are comparable. |
| **Focus on a code change** | Use Git impact analysis to suggest browser paths from a commit or public GitHub PR. Review those suggestions against the running app. Changes with no recognized browser route can still be listed by code area. |
| **Generate reports** | Export HTML, JSON, or Markdown. Add optional Level 2 advisory analysis to interpret Level 1 findings. |

## Quick start

Use **Node.js 24+** and **pnpm 10.10.0**. Run these commands from the repository root. If `pnpm` is unavailable, install the pinned version with `npm install --global pnpm@10.10.0`.

```bash
pnpm install --frozen-lockfile
pnpm --dir dashboard install --frozen-lockfile
```

For web crawls, install Google Chrome or Chromium on the machine that will execute the run. Set `CHROMIUM_PATH` if the crawler cannot locate the executable.

### Open the dashboard

```bash
pnpm dashboard:build
pnpm api:dev
```

Open **[http://127.0.0.1:4170](http://127.0.0.1:4170)**. The API serves the built frontend from `dashboard/dist`.

1. Start a local test application and confirm that it opens in your browser.
2. In **Projects**, create a project for that application. Open **New Crawl**, select the project, and confirm the target URL and scope.
3. Review the capture and safety settings, run the preflight checks, then launch the crawl.
4. From **Crawl History**, open the session to review its findings, evidence, and reports. Use the **Project** and **Crawl** filters in the global Findings and Reports pages to review across runs.

For frontend hot reload, run `pnpm api:dev` and `pnpm dashboard:dev` in separate terminals, then open **[http://localhost:5174](http://localhost:5174)**. Vite proxies API and WebSocket traffic to port 4170.

### Run from the CLI

Create `crawler.config.json`. Replace the example port with the address of your running local test application.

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
      "limits": {
        "maxDepth": 2,
        "maxInteractions": 25,
        "maxRunMinutes": 5
      }
    }
  }
}
```

```bash
pnpm build
node dist/cli.js doctor --config crawler.config.json --profile local
node dist/cli.js inspect --config crawler.config.json --profile local --out discovery.json
node dist/cli.js run --config crawler.config.json --profile local --out reports
```

`doctor` checks the configuration and runtime. `inspect` discovers controls without invoking them. `run` executes the crawl under the configured safety rules. Add `--headed` to display the browser window during a web run.

## CLI reference

Run `node dist/cli.js --help` or `node dist/cli.js <command> --help` for the full options. The package declares the executable as `dpcrawl`.

| Commands | Purpose |
| --- | --- |
| `validate`, `doctor`, `capabilities` | Check a config file, profile readiness, or adapter capabilities. |
| `inspect`, `run`, `scenario` | Discover controls, explore a target, or run a defined sequence. |
| `auth` | Manage and verify saved authentication state for a profile. |
| `git-impact` | Analyze Git changes and suggest paths for a scoped crawl. |
| `report`, `analyze`, `enrich` | Generate reports or run analysis against saved output. |
| `compare`, `accept` | Compare saved runs or print proposed baseline acceptance JSON for review. |

For automated checks, `run --fail-on` accepts `none`, `new`, `any`, `high`, or `critical`. A matching finding returns exit code `1`, and a safety block returns `2`.

## Evidence and analysis

A CLI crawl can produce `report.json`, `report.html`, and `bugs.md`, together with supporting artifacts. Capture depends on the adapter and preset. Where available and enabled, artifacts can include screenshots, action records, console events, and network metadata.

- **Level 1** applies deterministic rules and records the observed result and supporting evidence where available.
- **Level 2** adds advisory explanations. The provider can be deterministic, OpenAI compatible, or OpenRouter free. A provider timeout or failure leaves the Level 1 report available.

<details>
<summary>Configure OpenRouter for Level 2</summary>

Copy the root [`.env.example`](.env.example) to `.env` on the machine executing the crawl and set `OPENROUTER_API_KEY` there. For worker jobs, use the worker machine. Keep `.env` out of Git.

`pnpm api:dev` and `pnpm worker:start` read the root `.env` at startup. Restart the process after changing the key. In **New Crawl → Capture**, enable Level 2 and choose the OpenRouter free provider.

For a saved CLI report, load the file explicitly:

```bash
node --env-file=.env dist/cli.js enrich reports/report.json --provider openrouter-free
```

</details>

## Cross-platform workers

The dashboard API queues jobs and receives their results. A worker registers its adapter capabilities, polls for compatible jobs, executes the selected project preset, and uploads the evidence.

Start a worker with `pnpm worker:start`. Its default API address is `http://127.0.0.1:4170`. For a remote connection, set `DPCRAWL_SERVER_URL` to the dashboard API's HTTPS address and configure the same `DPCRAWL_WORKER_ENROLLMENT_TOKEN` on both the API and worker hosts.

In **Workers**, select a project, a saved preset, and an optional OS requirement, then dispatch the job. The target URL in the preset is resolved from the worker. For example, a Windows worker can reach a test app running on that same PC at `http://localhost:5173`.

## Platform coverage

Validation applies to the documented fixtures and surfaces. Use the dashboard capability matrix or `node dist/cli.js capabilities` to check adapter availability on your host.

| Target | Adapter | Validation |
| --- | --- | --- |
| Chromium web apps | `cdp` | Validated with browser fixtures. |
| Electron | `electron-cdp` | Renderer coverage is documented. Native surfaces have separate adapter requirements. [Electron and Tauri validation](docs/architecture/phase-4-electron-tauri-validation.md) |
| Tauri | `tauri-webview`, native accessibility fallback | Coverage varies by host and surface. Fallback requires a matching application identity. [Native fallback validation](docs/architecture/phase-8-validation.md) |
| macOS AppKit | `macos-ax` | Validated with Accessibility permission. Helper builds require Swift tooling. [macOS validation](docs/architecture/phase-5-macos-validation.md) |
| Java Swing on macOS | `java-access-bridge` with macOS accessibility | Swing fixture coverage is documented. JavaFX still requires runtime validation. [Java validation](docs/architecture/phase-6-java-validation.md) |
| Windows desktop and Java Access Bridge | `windows-uia`, `java-access-bridge` | Live validation requires an interactive Windows session. Helper builds require .NET 8. [Windows validation](docs/architecture/phase-3-windows-validation.md) |

## Architecture

```mermaid
flowchart LR
    Dashboard["React dashboard"] --> API["Fastify API"]
    API --> Engine["Crawl engine"]
    API -->|Dispatches jobs| Worker["Worker host"]
    Worker -->|Runs the engine locally| Engine
    CLI["dpcrawl CLI"] --> Engine
    Engine --> Adapters["Platform adapters"]
    Engine --> Evidence["Evidence and reports"]
```

The engine owns exploration and safety decisions. Adapters handle platform interactions. The dashboard stores records and artifacts on disk, under `.dpcrawl-dashboard` by default. Set `DPCRAWL_DASHBOARD_DATA_DIR` to change that location.

Safety defaults restrict destructive actions, mutations, and out-of-scope navigation. Use a test environment and review any exceptions before a run. Keep credentials, saved authentication state, and generated evidence out of source control.

## Development checks

| Command | What it checks |
| --- | --- |
| `pnpm check` | Root TypeScript, build, and test suite. |
| `pnpm dashboard:test` | Dashboard unit and component tests. |
| `pnpm dashboard:build` | Dashboard TypeScript and production bundle. |
| `pnpm dashboard:e2e` | Dashboard browser tests. Build the root and dashboard first and install the browsers required by the configured Playwright projects. |

Native integration checks require the corresponding operating system, toolchain, permissions, and interactive session.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Documentation index](docs/README.md) | Repository guides and validation records. |
| [Implementation and architecture](docs/reports/crawer_implementation.md) | Execution, adapter boundaries, evidence persistence, workers, and limitations. |
| [Dashboard setup](docs/dashboard/DASHBOARD_SETUP.md) | Local setup and runtime configuration. |
| [Dashboard API](docs/dashboard/DASHBOARD_API_DOCUMENTATION.md) | Endpoints and dashboard events. |
| [Dashboard testing](docs/dashboard/DASHBOARD_TESTING.md) | Test workflows and browser verification. |
| [Repository guidelines](AGENTS.md) | Project structure, code conventions, and contribution checks. |
