# DP Crawler V5 — Dashboard Design System

## Design Tokens (`dashboard/src/styles/tokens.css`)
- **Dark Theme (Default):** `--bg-canvas: #0B0E14`, `--bg-surface: #11151D`, `--bg-surface-raised: #171C27`, `--bg-sunken: #0A0C11`, `--accent: #6E8BFF`
- **Light Theme:** `--bg-canvas: #F6F8FB`, `--bg-surface: #FFFFFF`, `--bg-surface-raised: #F1F4F9`, `--accent: #3B5BDB`
- **Self-Hosted Fonts:** `@fontsource/inter` (UI) and `@fontsource/jetbrains-mono` (URLs, IDs, logs, code).
- **Density Modes:** `comfortable` (`--row-height: 40px`) and `compact` (`--row-height: 30px`).

## Shared Components & Universal States
- Badges always pair color with an icon and text label (`StatusBadge`, `SeverityBadge`, `CapabilityBadge`, `PlatformChip`, `ConfidenceMeter`, `RedactedValue`, `ObservedBadge`).
- Universal states: `SkeletonCard`, `EmptyState`, `ErrorState` (with correlation ID & retry), `UnsupportedState`, `NotVerifiedState`, `PartialDataBanner`.
- Living dev-only component catalog available at `/dev/components` in dev mode (`import.meta.env.PROD === false`).

## Global Keyboard Shortcuts
- `⌘K` / `Ctrl+K`: Command palette
- `?`: Keyboard shortcuts dialog
- `/`: Focus search input
- `Esc`: Close details panel or modal
- `g` then `o / p / c / e / f / n / r / b / s`: Navigate to Overview, Projects, Crawls, Evidence, Findings, Network, Reports, Baselines, Settings
