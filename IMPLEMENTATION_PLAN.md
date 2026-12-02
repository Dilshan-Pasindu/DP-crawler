# DP-Crawler Implementation Plan: Spec Compliance & Enhancement

## Phase 1: Core Infrastructure (Week 1-2)
- [ ] 1.1 Evidence Pipeline & Event Bus
- [ ] 1.2 Enhanced Screenshot Engine with metadata & diffs
- [ ] 1.3 Network Diagnostics Enhancement (waterfall, failure classification)
- [ ] 1.4 Accessibility Discovery Integration

## Phase 2: Level 1 Deterministic Analysis Engine (Week 2-3)
- [ ] 2.1 Normalized Event Types & Analysis Rule Framework
- [ ] 2.2 Uncaught Exception Detection Rule
- [ ] 2.3 Console Error Grouping Rule
- [ ] 2.4 Network Failure Detection Rule
- [ ] 2.5 HTTP Error Response Rule
- [ ] 2.6 Navigation Failure Detection Rule
- [ ] 2.7 Repeated Failure Detection Rule
- [ ] 2.8 Capability Failure Detection Rule
- [ ] 2.9 Analysis Engine Orchestration

## Phase 3: CLI Commands (Week 3)
- [ ] 3.1 `validate` command
- [ ] 3.2 `capabilities` command
- [ ] 3.3 `report` command (regenerate from evidence)
- [ ] 3.4 `analyze` command (re-run analysis on saved evidence)
- [ ] 3.5 `compare` command (baseline vs current)

## Phase 4: Configuration & Reporting (Week 3-4)
- [ ] 4.1 Extended Configuration Schema (diagnostics, screenshots, analysis)
- [ ] 4.2 Enhanced HTML Report Sections
- [ ] 4.3 Manifest with Evidence Hashes
- [ ] 4.4 Finding Report Enhancements

## Phase 5: Level 2 AI Analysis Pipeline (Week 4-5)
- [ ] 5.1 Evidence Pack Builder
- [ ] 5.2 Provider-Neutral Interface
- [ ] 5.3 Structured Output Schemas
- [ ] 5.4 Evidence Reference Validation
- [ ] 5.5 Human Review Workflow

## Phase 6: Adapter Enhancements (Week 5-6)
- [ ] 6.1 Capability Declarations (supported/unsupported/unverified)
- [ ] 6.2 Windows Adapter: CI Validation
- [ ] 6.3 macOS Adapter: Permission Detection
- [ ] 6.4 Java Adapter: JDK/Runtime Validation
- [ ] 6.5 Electron/Tauri: Native Menu/Dialog Capabilities

---

## Implementation Order (Dependencies)

```
1.1 Event Bus → 1.2 Screenshots → 1.3 Network Diagnostics → 1.4 Accessibility
                                                              ↓
2.1 Rule Framework ← 2.2-2.8 Rules ← 2.9 Analysis Engine
                                                              ↓
3.1-3.5 CLI Commands (use Analysis Engine + Evidence Store)
                                                              ↓
4.1 Config → 4.2-4.4 Reporting (use Analysis Engine output)
                                                              ↓
5.1-5.5 AI Pipeline (uses Evidence Store + Analysis Engine)
                                                              ↓
6.1-6.5 Adapter Enhancements (independent)
```

---

## File Structure to Create

```
src/
├── brain/
│   └── analysis/
│       └── level1/
│           ├── index.ts                    # AnalysisEngine
│           ├── types.ts                    # NormalizedEvent, AnalysisRule, Finding
│           ├── rules/
│           │   ├── index.ts
│           │   ├── uncaught-exception.ts
│           │   ├── console-error-group.ts
│           │   ├── network-failure.ts
│           │   ├── http-response.ts
│           │   ├── navigation-failure.ts
│           │   ├── repeated-failure.ts
│           │   └── capability-failure.ts
│           └── rule-registry.ts
├── evidence/
│   ├── event-bus.ts
│   ├── store.ts
│   ├── screenshot.ts
│   ├── manifest.ts
│   ├── types.ts
│   └── network-diagnostics.ts
├── adapters/
│   └── web/
│       ├── discovery.ts          # Enhanced with Accessibility
│       ├── network-diagnostics.ts
│       └── cdp-accessibility.ts
├── commands/
│   ├── validate.ts
│   ├── capabilities.ts
│   ├── report.ts
│   ├── analyze.ts
│   └── compare.ts
├── enrichment/
│   ├── level2/
│   │   ├── evidence-pack.ts
│   │   ├── provider.ts
│   │   ├── schemas.ts
│   │   ├── validator.ts
│   │   └── review.ts
│   └── types.ts
└── config.ts                      # Extended schema
```

---

## Start Phase 1.1: Evidence Pipeline & Event Bus