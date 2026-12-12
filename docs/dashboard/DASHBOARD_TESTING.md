# DP Crawler V5 — Dashboard Testing Guide

## Commands

- **Root TypeScript Check:** `npm run typecheck`
- **Backend & Engine Unit/Integration Tests:** `npm test` (or `npx vitest run tests/unit/dashboard-server.test.ts`)
- **Frontend Unit & Component Tests:** `npm run dashboard:test`
- **Frontend Production Build:** `npm run dashboard:build`
- **Playwright E2E & Axe Accessibility Tests:** `npm run dashboard:e2e`

## Coverage Summary
- `tests/unit/dashboard-server.test.ts`: Fastify API validation, capability matrix, project CRUD, safety URL evaluation, and `501` unsupported endpoints.
- `dashboard/src/__tests__/components.test.tsx`: Shared badges (`StatusBadge`, `SeverityBadge`, `CapabilityBadge`, `RedactedValue`, `ObservedBadge`) and universal state components.
- `dashboard/e2e/dashboard.spec.ts`: Full browser journey against a live Fastify backend and local HTTP target (Project creation → New Crawl Wizard → Safety confirmation → Pre-flight → Live Monitor completion → Settings Capability Matrix → Theme toggle → Responsive 1024/768 → `⌘K` Command Palette → `@axe-core/playwright` accessibility scan).
