# DP Crawler V5 — Dashboard Architecture

## 1. High-Level Architecture

The DP Crawler V5 Web Dashboard is an additive Mission Control interface layered cleanly over the existing DP Crawler engine (`src/brain/`, `src/adapters/`, `src/evidence/`, `src/commands/`), with zero duplication of crawling, browser automation, safety, or reporting logic.

```
[ React + Vite Dashboard (dashboard/) ]
        |  HTTPS/REST (/api/*) + WebSocket (/ws/crawls/:id)
        v
[ Fastify 5 Backend (src/dashboard/server/) ]
   |-- CrawlJobManager     --> runCrawl() + AbortController + evaluateHttpRequestSafety()
   |-- DashboardEventManager --> monotonic seq + bounded ring buffer + events.jsonl
   |-- CapabilityRegistry  --> createDefaultRegistry() + adapter.checkAvailability()
   |-- EvidenceAccessService --> loadRunEvidence() + redactText() + path containment
   |-- ReportAccessService --> renderHtmlReport / renderJsonReport / renderMarkdownReport
   |-- DashboardStorage    --> .dpcrawl-dashboard/*.json (metadata & triage state)
        |
        v
[ Existing DP Crawler V5 Engine (CLI untouched) ]
```

## 2. Feature Classification

| Capability / Platform | Status | UI Representation |
| :--- | :--- | :--- |
| Web (`cdp`) Crawl, Screenshots, Network, Console, Level 1 | **Implemented & Verified** | `Supported` |
| Electron (`electron-cdp`) Renderer Inspection & Dialogs | **Implemented & Verified** | `Supported` (accessibility/stateRestore `Unsupported`) |
| Level 1 Deterministic Analysis & HTML/JSON/MD Reports | **Implemented & Verified** | `Supported` |
| Baseline Comparison & PNG Visual Diff | **Implemented & Verified** | `Supported` |
| Crawl Cancellation (`AbortController`) | **Implemented & Verified** | `Supported` |
| Pause / Resume Mid-Crawl | **Unsupported** | Disabled with `Unsupported` tooltip (`501`) |
| PDF Report Export | **Unsupported** | Disabled in format selector (`501`) |
| Cross-Page Navigation Graph Map | **Unsupported** | `UnsupportedState` banner |
| Level 2 External LLM Enrichment | **Host/Env Gated** | `Not verified` when API key absent |
| macOS Native (`macos-ax`) & Tauri WKWebView | **Host/Permission Gated** | `Not verified` / `Unsupported` for inner DOM |
| Windows UIA (`windows-uia`) & Windows JAB | **Not Verified on macOS** | `Not verified` |

## 3. Session State Machine

`queued → starting → running → (cancelling → cancelled) | completed | failed`

Pause/resume transitions are intentionally omitted because `runCrawl()` executes sequentially without pause hooks.
