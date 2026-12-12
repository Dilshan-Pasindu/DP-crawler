# DP Crawler (`dpcrawl`)

A safety-first, cross-platform UI crawler that discovers interactive controls, explores application behaviour deterministically, and produces evidence-backed offline diagnostic reports (`report.json`, `report.html`, and `bugs.md`).

## Requirements

- Node.js `>= 24.0.0`
- `pnpm@10.10.0` (via Corepack)
- Platform helpers/toolchains as needed:
  - **Web / Electron CDP:** Playwright Chromium (`pnpm exec playwright install chromium`); isolated Electron fixture in `fixtures/electron/`
  - **macOS Native & macOS Swing:** Apple Swift CLT + macOS Accessibility permission (`AXIsProcessTrusted() == true`)
  - **Windows UIA / Java Access Bridge:** `.NET 8` SDK on Windows + unlocked interactive Windows desktop session (`WindowsHelper.csproj` / `JavaJabHelper.csproj`)
  - **Java:** Eclipse Temurin JDK 21 LTS

## Quick Start

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
./dist/cli.js --help
```

## OpenRouter key for Level 2

Copy the root [`.env.example`](.env.example) to `.env`, then set `OPENROUTER_API_KEY` in `.env`. Keep the real key out of `.env.example` and Git. The root `.env` is ignored by Git; `pnpm api:dev` and `pnpm worker:start` load it at process startup with Node's `--env-file-if-exists`. Restart the process after changing the key. For a remote crawl, create `.env` on the **worker PC**; the dashboard form only saves the variable name, never its value.

```bash
cp .env.example .env
chmod 600 .env
# Edit .env and set OPENROUTER_API_KEY to your real key.
pnpm api:dev
```

The CLI does not load `.env` automatically. To use the file with a built CLI command, run `node --env-file=.env dist/cli.js enrich reports/report.json --provider openrouter-free`.

## CLI Commands

| Command | Purpose | Notable Flags & Exit Codes |
|---|---|---|
| `dpcrawl doctor` | Validate config, adapter registration, OS permissions, and helper availability | `--config <file> --profile <name>` (`1` if unavailable) |
| `dpcrawl inspect` | Discovery-only snapshot (`discovery.json`) without clicking any controls | `--config <file> --profile <name> [--out <file>]` |
| `dpcrawl run` | Execute safety-gated crawl writing `report.json`, `report.html`, `bugs.md` | `--config <file> --profile <name> [--out <dir>] [--fail-on none\|new\|any\|high\|critical]` (`2` on `RUN_BLOCKED`, `1` on `--fail-on` match) |
| `dpcrawl auth` | Manage/verify profile authentication state without saving plaintext passwords | `--config <file> --profile <name>` |
| `dpcrawl accept` | Print suggested baseline acceptance JSON from an existing report for human review | `--from-report <report.json>` |
| `dpcrawl scenario` | Execute a deterministic multi-step scenario gated by `evaluateSafety()` | `--config <file> --profile <name> --scenario <file>` (`2` on `RUN_BLOCKED`, `1` on failure) |
| `dpcrawl enrich` | Post-crawl clustering and advisory remediation output without mutating `report.json` | `<report.json> [--provider deterministic\|openai-compatible\|openrouter-free] [--out <file>] [--md <file>]` |

## Platform Validation Status

| Target Platform | Adapter | Status | Reference |
|---|---|---|---|
| Web (`chromium`) | `playwright` | `PROVEN` | Phase 2 (23/23 web fixtures) |
| Electron 35 Renderer | `electron-cdp` | `PROVEN` (renderer only; native OS UI `UNAVAILABLE`) | [phase-4-electron-tauri-validation.md](docs/architecture/phase-4-electron-tauri-validation.md) |
| Tauri macOS (`WKWebView`) | `tauri-webview` / `macos-ax` | `PARTIALLY_PROVEN` (outer shell only) | [phase-4-electron-tauri-validation.md](docs/architecture/phase-4-electron-tauri-validation.md) |
| macOS AppKit | `macos-ax` | `PROVEN` (when TCC Accessibility granted; `BLOCKED_ENVIRONMENT` otherwise) | [phase-5-macos-validation.md](docs/architecture/phase-5-macos-validation.md) |
| Java Swing (`java-macos`) | `java-access-bridge` -> `macos-ax` | `PROVEN` | [phase-6-java-validation.md](docs/architecture/phase-6-java-validation.md) |
| Windows Desktop (Win32/WinForms/WPF/WinUI 3), WebView2, JAB | `windows-uia`, `tauri-webview`, `java-access-bridge` | `UNPROVEN` (contracts/CI staged; requires live Windows runner) | [phase-3-windows-validation.md](docs/architecture/phase-3-windows-validation.md) |
| JavaFX | `java-access-bridge` | `UNPROVEN` (requires provisioned OpenJFX) | [phase-6-java-validation.md](docs/architecture/phase-6-java-validation.md) |

## Architecture & Safety Principles

- **Strict Brain/Adapter Separation:** `src/brain/` and `src/model/` never import platform drivers (`playwright`, `electron`, `flaui`), verified continuously by `tests/architecture/boundaries.test.ts`.
- **Default-Deny Safety & Fail Closed:** Destructive labels, mutating GET requests, cross-origin navigations, hidden/disabled/low-confidence controls, unrelated foreground windows, and missing OS trust permissions fail closed safely.
- **No Unverified Claims:** Unproven Windows runtimes, missing OpenJFX runtimes, and non-CDP native UI surfaces remain explicitly marked `UNPROVEN` or `UNAVAILABLE` in `SafetyCoverageReport`.
