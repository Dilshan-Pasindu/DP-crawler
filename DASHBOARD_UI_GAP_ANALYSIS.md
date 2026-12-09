# DP Crawler V5 Dashboard — UI Gap Analysis

**Generated**: 2026-12-02  
**Scope**: Comparison of current implementation against MASTER IMPLEMENTATION PROMPT + UI ENHANCEMENT PROMPT  
**Status**: Core architecture complete; visual polish, accessibility, and advanced features need work

---

## Executive Summary

The dashboard is **functionally complete** — all 12 routes exist, API client covers all endpoints, WebSocket integration works, state management is solid, and the design token system is in place. However, the **visual quality falls short of "professional developer tool" standards** (Linear, Vercel, Sentry, Datadog, Chrome DevTools). The enhancement pass should focus on:

1. **Design system upgrades** — typography scale, spacing rhythm, elevation shadows, motion tokens
2. **Component catalog completion** — missing primitives (Tooltip, Popover, Sheet, Slider, Select, DatePicker, etc.)
3. **App shell polish** — sidebar density modes, notifications center, live region ARIA, reduced-motion defaults
4. **Page-specific enhancements** — New Crawl wizard UX, Live Monitor "Mission Control", Evidence full-screen viewer, Findings triage detail
5. **Accessibility pass** — WCAG 2.2 AA, keyboard-first, live regions, color-contrast verification

---

## 1. Design System — Tokens & Themes

| Requirement | Current | Gap | Priority |
|-------------|---------|-----|----------|
| **Spacing scale** (4px grid) | Ad-hoc Tailwind classes | No centralized spacing tokens; inconsistent padding/margin | High |
| **Typography scale** | Inter/JetBrains Mono imported | No fluid type scale, no heading hierarchy tokens, no text-balance | High |
| **Elevation/shadows** | Only `shadow-2xl` on dialogs | No elevation system (0–4), no colored shadows for status | Medium |
| **Motion tokens** | Only `prefers-reduced-motion` kill-switch | No duration/easing tokens, no stagger, no spring config | Medium |
| **Density modes** | `comfortable`/`compact` (row height only) | Should also scale padding, font-size, icon size | Medium |
| **Chart palette** | Okabe-Ito 5 colors defined | No sequential/diverging palettes, no palette swap util | Low |
| **Focus ring** | 2px accent, 2px offset | Good — meets WCAG | ✅ Done |
| **Reduced motion** | Global kill-switch | Good — but no per-component `motion-safe` | ✅ Done |

**Action**: Extend `tokens.css` with spacing, typography, elevation, motion tokens. Add `data-theme` attribute handling for light/dark/system.

---

## 2. Component Library — Missing Primitives

| Component | Status | Notes |
|-----------|--------|-------|
| **Button** | Implicit via Tailwind | No CVA variants, no loading state, no icon-only sizes |
| **Input/Textarea/Select** | Native + Radix Select | No unified `FormField` wrapper with label/error/help |
| **Tooltip** | ❌ Missing | Critical for dense tables, icon buttons |
| **Popover** | ❌ Missing | Needed for column picker, filter menus |
| **Sheet/Drawer** | ❌ Missing | Mobile sidebar, filter panels |
| **Slider** | ❌ Missing | Needed for density/zoom controls |
| **DatePicker/Range** | ❌ Missing | Reports date range, crawl scheduling |
| **Tabs** | Radix (used) | Good — but no vertical variant for sidebar |
| **Accordion** | ❌ Missing | Settings sections, advanced options |
| **Combobox/Autocomplete** | ❌ Missing | Project search, origin input |
| **Avatar** | ❌ Missing | User menu, project owner |
| **Progress** | ❌ Missing | Crawl progress, report generation |
| **Skeleton** | Basic `SkeletonCard` | No inline skeleton for table rows, cards |
| **Table** | TanStack Table wrapper | Good — needs column visibility menu, density toggle, virtualized body |

**Action**: Build shared component library under `src/components/ui/` with CVA variants, Storybook-ready. Start with Tooltip, Popover, Sheet, Button, FormField.

---

## 3. App Shell — Navigation, Top Bar, Panels

| Area | Current | Gap | Priority |
|------|---------|-----|----------|
| **Sidebar** | Collapsible, running crawls group | No density mode toggle in sidebar, no user menu, no version badge in expanded | Medium |
| **Top bar** | Breadcrumbs, ⌘K, health, notifications | Notifications dropdown lacks mark-all-read, grouping by type | Medium |
| **Command Palette** | cmdk-based, search + nav | No recent items, no fuzzy scoring customization, no action keywords | Low |
| **Details Panel** | Right-side, JSON pretty-print | No tabs for raw/parsed, no diff view, no copy-path, not resizable (fixed 80/96) | High |
| **Keyboard shortcuts** | ⌘K, ?, /, g+key, j/k, Enter, Esc | Missing: `]`/`[` for next/prev finding, `t` theme toggle, `d` density, `v` screenshot viewer | Medium |
| **Live region** | ❌ Missing | No ARIA live region for crawl events, findings alerts | High (a11y) |
| **Toast/Notifications** | Sonner (toasts) + dropdown | No notification center page, no persistence, no grouping | Medium |

**Action**: Make DetailsPanel resizable via `react-resizable-panels`. Add live region component. Build notification center page.

---

## 4. Page-by-Page Gap Analysis

### 4.1 Overview (`/`)
| Current | Target | Gap |
|---------|--------|-----|
| Health strip, KPI tiles, Recharts pie/bar, recent crawls table, get-started checklist | Same + sparklines in KPIs, real-time updates, density toggle in table | Sparklines missing; table not virtualized; no "needs attention" action buttons |

### 4.2 Projects (`/projects`, `/projects/:id`)
| Current | Target | Gap |
|---------|--------|-----|
| Grid/table view, create/delete dialog, filter/search | Same + project avatar, last-run mini-chart, quick actions menu, duplicate project | No avatar; no inline edit; no duplicate; detail page tabs lack "Evidence" and "Network" |

### 4.3 New Crawl (`/crawls/new`) — **Highest Impact Page**
| Current | Target | Gap |
|---------|--------|-----|
| 5-step wizard + single-page mode, platform cards with capability badges, safety posture banner, pre-flight, URL test, export/import | **Wizard**: step validation, inline help, platform capability matrix expandable, safety posture explanation, pre-flight auto-run on step 4, diff vs. baseline, estimated runtime | Step validation missing; no capability matrix detail; no runtime estimate; no baseline diff; safety help text minimal |

### 4.4 Live Monitor (`/crawls/:id`) — **"Mission Control"**
| Current | Target | Gap |
|---------|--------|-----|
| Sticky header, KPI strip, tabs (logs/screenshots/findings/network/map), virtualized log, "Now" card, WS reconnect | **Phase header** with state machine, timeline scrubber, screenshot filmstrip, finding inline cards, network waterfall, map @xyflow/react, pause/resume (honest unsupported), keyboard `j/k` log nav, `g` goto time | No timeline; no filmstrip; findings not inline; no waterfall; map unsupported (honest); no keyboard nav; no phase header |

### 4.5 Crawl History (`/crawls`)
| Current | Target | Gap |
|---------|--------|-----|
| Table with state filter, link to live monitor | Same + multi-select bulk actions (cancel, delete, export), saved views, column picker | No bulk actions; no saved views; no column picker |

### 4.6 Evidence Explorer (`/evidence`)
| Current | Target | Gap |
|---------|--------|-----|
| Grid with full-screen viewer (zoom/pan, backdrop toggle, metadata sidebar, keyboard nav) | **Full-screen viewer**: filmstrip, EXIF/diagnostic overlay, compare mode (A/B), download all, redact toggle | No filmstrip in viewer; no compare; no download all; no redact toggle |

### 4.7 Findings (`/findings`)
| Current | Target | Gap |
|---------|--------|-----|
| Severity filter bar, search, status filter, table + detail panel with observed/inferred split, confidence meter | **Triage board** (kanban by status), bulk triage, finding linking, evidence deep-link, regex search, export CSV/JSON | No kanban board; no bulk triage; no linking; no regex search; no export |

### 4.8 Network Inspector (`/network`)
| Current | Target | Gap |
|---------|--------|-----|
| Session picker, KPI tiles, filter/search, table, detail panel | **Waterfall view**, request/response preview (headers/body), timing breakdown, HAR export, filter by domain/status/type | No waterfall; no preview; no HAR export; no advanced filters |

### 4.9 Reports (`/reports`)
| Current | Target | Gap |
|---------|--------|-----|
| List, generate dialog (format/type), sandboxed iframe preview, download | **Report builder** (sections toggle), schedule, compare baseline, share link, PDF via headless (honest unsupported) | No builder; no schedule; no share; PDF honest unsupported |

### 4.10 Baselines (`/baselines`)
| Current | Target | Gap |
|---------|--------|-----|
| Save baseline, compare two sessions, diff summary + findings table | **Visual diff** (screenshot compare), baseline promotion, CI gate integration, drift alerts | No visual diff; no promotion; no CI; no alerts |

### 4.11 Settings (`/settings`)
| Current | Target | Gap |
|---------|--------|-----|
| Theme/density, capability matrix, system diagnostics copy | **Profiles** (per-project overrides), notification rules, webhook config, API token management, data retention, backup/restore | No profiles; no webhooks; no API tokens; no retention; no backup |

### 4.12 Component Catalog (`/dev/components`)
| Current | Target | Gap |
|---------|--------|-----|
| Badge/State showcase | **Interactive playground** with knobs, theme/density preview, copy code, a11y audit | Static only; no knobs; no code copy; no a11y |

---

## 5. Accessibility (WCAG 2.2 AA)

| Criterion | Current | Gap |
|-----------|---------|-----|
| **Keyboard focus** | `focus-visible` ring | Good — but some interactive elements lack focus styles (e.g., platform cards in NewCrawl) |
| **ARIA live regions** | ❌ None | Critical — crawl events, findings alerts, toast announcements |
| **Color contrast** | Tokens claim WCAG AA | Need automated verification (axe-core) |
| **Reduced motion** | Global kill-switch | Good — but no `prefers-reduced-motion` media query in Tailwind config |
| **Screen reader** | Semantic HTML mostly | Tables need `caption`, dialogs need `aria-describedby`, icon-only buttons need `aria-label` |
| **Zoom/reflow** | Fluid layout | Test at 200% — sidebar collapse may break |
| **Focus order** | Logical | Verify modal focus trap, skip links |

**Action**: Add `LiveRegion` component. Run axe-core in CI. Add skip-to-main link. Audit all icon-only buttons.

---

## 6. Responsive & Mobile

| Breakpoint | Current | Gap |
|------------|---------|-----|
| **< 640px** | Sidebar off-canvas, tables scroll | Tables need card layout fallback; command palette full-screen; details panel becomes sheet |
| **640–1024px** | Sidebar collapsible, grid 2-col | Details panel overlaps content; no drawer variant |
| **> 1024px** | Full layout | Good |

**Action**: Implement Sheet for mobile sidebar and details panel. Add table → card responsive transform.

---

## 7. Performance

| Metric | Current | Target |
|--------|---------|--------|
| **Bundle size** | Unknown | < 200KB gzipped (code-split by route) |
| **Route lazy loading** | ✅ All routes lazy | Good |
| **Virtualization** | Logs only | Tables, evidence grid, findings list |
| **WebSocket batching** | 150ms | Good |
| **Image optimization** | Raw `/api/evidence/:id/content` | Thumbnail endpoint, WebP, lazy load |
| **Query caching** | 5s staleTime | Tune per endpoint |

**Action**: Add thumbnail API. Virtualize all large lists. Analyze bundle with `vite-bundle-analyzer`.

---

## 8. Data Honesty & Unavailable States

| Page | Current | Gap |
|------|---------|-----|
| **New Crawl** | Capability badges on platform cards | Good — shows `not_verified`/`unsupported` |
| **Live Monitor** | Map tab shows `UnsupportedState` | Good — honest reason |
| **Network** | Shows `UnsupportedState` for non-web/electron | Good |
| **Findings** | `NotVerifiedState` for Level 2 | Good |
| **Settings** | Capability matrix with badges | Good |
| **Reports** | PDF format disabled with label | Good — but should be `UnsupportedState` inline |

**Pattern**: ✅ Consistent use of `UnsupportedState`/`NotVerifiedState`/`PartialDataBanner`. Continue this.

---

## 9. Implementation Priority Order

### Phase 1: Foundation (Week 1)
1. Extend `tokens.css` — spacing, typography, elevation, motion
2. Build `src/components/ui/` — Tooltip, Popover, Sheet, Button, FormField, Input, Select, Slider
3. Make DetailsPanel resizable (`react-resizable-panels`)
4. Add `LiveRegion` component + integrate in AppShell
5. Add skip-to-main link, focus trap verification

### Phase 2: App Shell Polish (Week 1–2)
6. Notification center page + mark-all-read + grouping
7. Keyboard shortcuts: `]`/`[` findings, `t` theme, `d` density, `v` viewer
8. Sidebar density toggle, user menu, version badge
9. Command palette: recent items, fuzzy scoring
10. Mobile: Sheet for sidebar + details panel

### Phase 3: High-Impact Pages (Week 2–3)
11. **New Crawl**: Step validation, capability matrix detail, runtime estimate, baseline diff, safety help
12. **Live Monitor**: Phase header, timeline scrubber, screenshot filmstrip, finding inline cards, `j/k` log nav
13. **Evidence Explorer**: Viewer filmstrip, compare mode (A/B), download all, redact toggle
14. **Findings**: Kanban triage board, bulk actions, regex search, export CSV/JSON

### Phase 4: Remaining Pages (Week 3–4)
15. **Network**: Waterfall, request/response preview, HAR export
16. **Reports**: Builder, schedule, share link
17. **Baselines**: Visual diff (screenshot compare @xyflow/react), promotion
18. **Settings**: Profiles, webhooks, API tokens, retention
19. **Projects**: Inline edit, duplicate, evidence/network tabs in detail
20. **Crawl History**: Bulk actions, saved views, column picker

### Phase 5: Quality Gates (Week 4)
21. axe-core CI integration
22. Bundle analysis + optimization
23. Visual regression tests (Playwright + pixelmatch)
24. Lighthouse CI (perf/a11y/best practices)
25. Documentation: component catalog interactive playground

---

## 10. File Tree — Target Structure

```
dashboard/
├── src/
│   ├── app/
│   │   ├── App.tsx
│   │   ├── providers.tsx
│   │   └── router.tsx
│   ├── components/
│   │   ├── common/           # Badges, States, MetricTile, CopyButton, etc. (EXISTING)
│   │   ├── data-display/     # DataTable, VirtualList, Sparkline (EXISTING + NEW)
│   │   ├── layout/           # AppShell, CommandPalette, DetailsPanel, ShortcutsDialog, LiveRegion, NotificationCenter (EXISTING + NEW)
│   │   └── ui/               # NEW: Button, Input, Select, Tooltip, Popover, Sheet, Slider, FormField, Avatar, Progress, Skeleton, Tabs, Accordion, Combobox, DatePicker, Table (TanStack wrapper)
│   ├── features/
│   │   ├── dashboard/        # OverviewPage (EXISTING)
│   │   ├── projects/         # ProjectsPage, ProjectDetailPage (EXISTING)
│   │   ├── crawl-configuration/ # NewCrawlPage (EXISTING)
│   │   ├── crawl-monitor/    # LiveMonitorPage, CrawlHistoryPage (EXISTING)
│   │   ├── evidence/         # EvidenceExplorerPage (EXISTING)
│   │   ├── findings/         # FindingsPage (EXISTING)
│   │   ├── network/          # NetworkInspectorPage (EXISTING)
│   │   ├── reports/          # ReportsPage (EXISTING)
│   │   ├── baselines/        # BaselinesPage (EXISTING)
│   │   ├── settings/         # SettingsPage (EXISTING)
│   │   └── dev/              # ComponentCatalogPage (EXISTING)
│   ├── services/
│   │   ├── api/client.ts     # (EXISTING)
│   │   └── websocket/crawl-ws.ts # (EXISTING)
│   ├── stores/
│   │   └── ui-store.ts       # (EXISTING)
│   ├── styles/
│   │   ├── globals.css       # (EXISTING)
│   │   └── tokens.css        # (EXISTING — NEEDS EXTENSION)
│   └── utils/
│       ├── cn.ts             # (EXISTING)
│       └── format.ts         # (EXISTING)
├── package.json              # (EXISTING)
├── tailwind.config.ts        # NEEDS: motion-safe, custom tokens
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## 11. Quick Wins (Can Do Today)

| Task | Effort | Impact |
|------|--------|--------|
| Add `focus-visible` to platform cards in NewCrawl | 5 min | A11y |
| Add `aria-label` to all icon-only buttons | 15 min | A11y |
| Add `LiveRegion` + wire to crawl events | 30 min | A11y |
| Make DetailsPanel resizable | 1 hr | UX |
| Add tooltip to KPI tiles (show full number) | 10 min | UX |
| Add density toggle to DataTable header | 20 min | UX |
| Fix `prefers-reduced-motion` in Tailwind config | 5 min | A11y |
| Add `caption` to all DataTables | 20 min | A11y |
| Add skip-to-main link in AppShell | 10 min | A11y |

---

## 12. Verification Checklist (Definition of Done)

- [ ] All routes load without console errors
- [ ] `npm run build` passes (TypeScript strict, no unused vars)
- [ ] `npm run test` passes (unit + component)
- [ ] `npm run e2e` passes (Playwright critical paths)
- [ ] axe-core CI: 0 violations AA
- [ ] Lighthouse: Perf ≥ 90, A11y ≥ 95, Best Practices ≥ 90
- [ ] Bundle: < 200KB gzipped initial
- [ ] Visual regression: 0 pixel diffs vs. approved baselines
- [ ] Keyboard-only navigation: all pages reachable
- [ ] Screen reader (NVDA/VoiceOver): no traps, all announcements clear
- [ ] Mobile (375px): no horizontal scroll, touch targets ≥ 44px
- [ ] Reduced motion: all animations disabled
- [ ] High contrast mode: tokens adapt (verify in OS settings)
- [ ] Data honesty: every unavailable capability shows `UnsupportedState`/`NotVerifiedState`

---

## 13. Risk Areas

| Risk | Mitigation |
|------|------------|
| **Custom CDP backend not ready** | Dashboard uses mock/fallback data via `UnsupportedState` — no blocker |
| **Level 2 AI enrichment missing** | `NotVerifiedState` already shown — honest |
| **Pause/Resume unsupported** | Already shown as disabled with tooltip — honest |
| **Visual diff needs @xyflow/react** | Already in deps — implement in Baselines Phase 4 |
| **PDF reports need headless Chrome** | Mark disabled with `UnsupportedState` — honest |

---

## 14. Appendix: Current vs. Target Component Inventory

### Existing (17 files)
```
components/common/Badges.tsx
components/common/States.tsx
components/data-display/DataTable.tsx
components/layout/AppShell.tsx
components/layout/CommandPalette.tsx
components/layout/DetailsPanel.tsx
components/layout/ShortcutsDialog.tsx
components/dialogs/ConfirmDialog.tsx
features/dashboard/OverviewPage.tsx
features/projects/ProjectsPage.tsx
features/projects/ProjectDetailPage.tsx
features/crawl-configuration/NewCrawlPage.tsx
features/crawl-monitor/LiveMonitorPage.tsx
features/crawl-monitor/CrawlHistoryPage.tsx
features/evidence/EvidenceExplorerPage.tsx
features/findings/FindingsPage.tsx
features/network/NetworkInspectorPage.tsx
features/reports/ReportsPage.tsx
features/baselines/BaselinesPage.tsx
features/settings/SettingsPage.tsx
features/dev/ComponentCatalogPage.tsx
```

### To Create (18+ files in `components/ui/`)
```
Button.tsx, Button.stories.tsx
Input.tsx, Textarea.tsx, Select.tsx
FormField.tsx, FormError.tsx, FormHelp.tsx
Tooltip.tsx
Popover.tsx
Sheet.tsx
Slider.tsx
Avatar.tsx
Progress.tsx
Skeleton.tsx
Tabs.tsx (vertical variant)
Accordion.tsx
Combobox.tsx
DatePicker.tsx
Table.tsx (TanStack wrapper + column menu + virtualization)
LiveRegion.tsx
NotificationCenter.tsx
```

---

**Next Step**: Begin Phase 1 — extend `tokens.css` and create `components/ui/` primitives.