# Phase 7 Release & Hardening Report

**Date:** 2026-11-30  
**Version:** `0.1.0`

---

## 1. Hardening Changes Implemented

1. **Comprehensive Sensitive-Data Redaction (`src/brain/redact.ts`):**
   - Added PEM private key (`-----BEGIN ... PRIVATE KEY-----`) and AWS access key (`AKIA...`) patterns.
   - Extended URL query-string redaction from `http(s)://` to general scheme URLs (`[a-z][a-z0-9+.-]*://...`).
   - Extended `redactCrawlReport()` to scrub `completionReason`, `evidenceReferences`, `limitations`, `finding.evidenceRef`, `finding.limitations`, and `safetyCoverage` arrays in addition to findings/outcomes/errors.
   - Added `redactStateSnapshot()` and wired it into `dpcrawl inspect` (`src/commands/inspect.ts`) so `discovery.json` never persists raw tokens/PII from UI control labels or values.
2. **CI Gate & CLI Ergonomics (`src/cli.ts`, `src/commands/run.ts`, `src/commands/accept.ts`):**
   - Added `--out <dir>` override and `--fail-on <none|new|any|high|critical>` exit policy (`exitCode = 1` when active findings violate threshold; `exitCode = 2` on `RUN_BLOCKED`).
   - Hardened `runAcceptCommand()` and baseline JSON parsing in `runCrawlCommand()` with explicit descriptive JSON/schema validation errors.
3. **Package & Release Hygiene (`package.json`, `README.md`):**
   - Configured `"license": "MIT"`, `"files": ["dist", "README.md"]`, ESM `"exports"`, and `"check": "pnpm typecheck && pnpm build && pnpm test"`.
   - Kept `electron` isolated strictly inside `fixtures/electron/` (`devDependencies`), zero test/fixture code bundled in `dist/`.

---

## 2. Verification Checks

- `pnpm typecheck` (`tsc --noEmit`), `pnpm build` (`tsdown`), `./dist/cli.js --help`, `./dist/cli.js --version`
- `corepack pnpm pack --dry-run` (verifies release tarball contains only `dist/` and `README.md`)
- Full Vitest suite including `tests/unit/hardening.test.ts` and `tests/architecture/boundaries.test.ts`
