# Repository Guidelines

## Project Structure & Module Organization

DP Crawler is a safety-first, cross-platform UI crawler. `src/brain/` contains crawl logic and reporting; `src/model/` defines shared contracts; `src/adapters/` implements platform integrations. CLI commands live in `src/commands/`, with supporting evidence, transport, vision, scenario, and enrichment modules alongside them. `src/dashboard/` contains the API and shared dashboard types; `dashboard/` contains the React/Vite frontend and its assets. Native helpers live in `native/`, sample applications in `fixtures/`, and architecture and validation documentation in `docs/`.

Keep brain/model modules independent of adapters, enrichment, and platform drivers; `tests/architecture/boundaries.test.ts` enforces this boundary.

## Build, Test, and Development Commands

Use Node.js 24+ and pnpm 10.10.0.

- `pnpm install --frozen-lockfile`: install root dependencies.
- `pnpm build`: bundle ESM entry points and declarations into `dist/`.
- `pnpm typecheck`: check strict TypeScript without emitting files.
- `pnpm test` / `pnpm test:watch`: run Vitest once or interactively.
- `pnpm check`: run typechecking, build, and root tests.
- `pnpm api:dev`: build and start the dashboard API.
- `pnpm dashboard:dev`: start Vite after installing dependencies in `dashboard/`.
- `pnpm dashboard:build` / `pnpm dashboard:test`: build or test the frontend.
- `pnpm dashboard:e2e`: run Playwright tests; build the dashboard first.

## Coding Style & Naming Conventions

Use strict TypeScript, two-space indentation, semicolons, and the surrounding file's quote style. Root source uses NodeNext ESM: include `.js` extensions in relative imports and use `import type` for types. Prefer camelCase functions/variables, PascalCase types/classes, and descriptive kebab-case module names. No dedicated lint or formatter script is configured.

## Testing Guidelines

Place `*.test.ts` files under the appropriate `tests/` category: unit, contract, integration, architecture, determinism, or safety. Dashboard component tests use Vitest/Testing Library; browser tests live in `dashboard/e2e/`. No numeric coverage threshold is configured. Add focused regression tests for behavior changes, especially safety gates and adapter contracts. Browser integration requires Playwright Chromium; native tests require the corresponding OS, toolchain, and permissions. Report environment-blocked tests explicitly.

## Commit & Pull Request Guidelines

Follow the scoped Conventional Commit style in history, such as `feat(adapters): ...`, `fix(ci): ...`, or `test(web,electron): ...`. Keep commits focused. PRs should explain behavior changes, link relevant issues, list validation and platform limitations, and include screenshots for dashboard UI changes.

## Safety & Agent Instructions

Preserve default-deny behavior and evidence redaction. Never commit credentials, authentication state, or generated reports. Agents must read `@/Users/dilshanpasindu/.codex/RTK.md` and prefix shell commands with `rtk`.
