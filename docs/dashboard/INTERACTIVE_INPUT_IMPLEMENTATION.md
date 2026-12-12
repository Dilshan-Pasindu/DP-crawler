# Interactive Input Requests Implementation Plan

## Overview
Add human-in-the-loop crawling for gated elements (login forms, OTP, CAPTCHA, multi-step forms). When the crawler encounters a gated element, it pauses that branch, requests user input via dashboard, and continues after submission.

## Phase 1: Engine Hooks (Core Engine)
### 1.1 Extend UniversalNode with gated classification
- Add `gated?: boolean` and `gateType?: "login" | "otp" | "captcha" | "consent" | "payment" | "custom"` to UniversalNode
- Add `gateContext?: Record<string, unknown>` for contextual data

### 1.2 Add InputProvider interface to AdapterSession
```typescript
interface InputProvider {
  readonly requestInput: (request: InputRequest) => Promise<InputResponse>;
  readonly cancelInput: (requestId: string) => Promise<void>;
}
```

### 1.3 Add InputRequest/InputResponse types
- InputRequest: id, sessionId, elementKey, gateType, prompt, fields[], timeoutMs, allowSkip
- InputResponse: requestId, submitted: boolean, values: Record<string, string>, skipped: boolean

### 1.4 Modify runCrawl to detect gated elements and pause
- In exploration loop, check if node.gated === true
- If gated and InputProvider available, emit "input.requested" event, await response
- On submit: populate setValue actions from response.values, continue
- On skip: mark outcome as "SKIPPED", continue exploration
- On timeout: mark outcome as "BLOCKED", continue

### 1.5 Update safety evaluation
- Allow setValue on gated elements when user explicitly provided values
- Redact secrets in evidence (password fields, OTP codes)

## Phase 2: Backend (Dashboard Server)
### 2.1 Input Request Manager
- In-memory store for pending requests with TTL
- Persist to storage (JSON files per session)
- Timeout handling (default 5 min, configurable)
- Retry logic (max 3 retries)

### 2.2 API Endpoints
- POST /api/crawls/:id/input-requests - Create input request (engine calls this)
- GET /api/crawls/:id/input-requests - List pending/completed requests
- GET /api/crawls/:id/input-requests/:requestId - Get request status
- POST /api/crawls/:id/input-requests/:requestId/respond - Submit response
- POST /api/crawls/:id/input-requests/:requestId/skip - Skip request
- DELETE /api/crawls/:id/input-requests/:requestId - Cancel request

### 2.3 WebSocket Events
- "input.requested" - New input request created
- "input.responded" - User submitted response
- "input.skipped" - User skipped request
- "input.timeout" - Request timed out
- "input.cancelled" - Request cancelled

### 2.4 State Machine Updates
- Add "paused_for_input" to CrawlSessionState
- Session transitions: running → paused_for_input → running
- Pause only the branch with gated element, not entire crawl

### 2.5 Capability Registry
- Add `inputRequests: CapabilityStatus` to AdapterCapabilityMatrixEntry
- Web/Electron CDP adapters: "supported"
- Others: "not_verified"

## Phase 3: Safety Integration
### 3.1 Secret Redaction
- Mark password/OTP fields as sensitive in InputRequest
- Redact values in evidence store, logs, WebSocket events
- Never persist raw secrets to disk

### 3.2 Safety Policy for Input Requests
- Only allow setValue on gated elements with explicit user consent
- Validate that submitted values don't contain dangerous patterns
- Rate-limit input requests per session

## Phase 4: Frontend (Dashboard)
### 4.1 Global Input Listener (AppShell)
- Listen for "input.requested" WebSocket events globally
- Show non-blocking toast + minimized indicator in header
- Keyboard shortcut (⌘I) to open input center

### 4.2 Input Request Modal (Sheet)
- Radix Dialog-based sheet (side: right, size: lg)
- Form generated from InputRequest.fields (Zod + React Hook Form)
- Field types: text, password, email, tel, select, checkbox, hidden
- "Submit" and "Skip" buttons
- Auto-focus first field
- Show timeout countdown
- Accessibility: ARIA live region for screen readers

### 4.3 Minimized Indicator
- Badge in AppShell header showing pending count
- Click to open Input Center (list view of all pending requests)
- Persist across page navigation

### 4.4 Live Monitor Integration
- New "Input Requests" tab in LiveMonitorPage
- Real-time list of pending/completed requests for current session
- Click to open modal for pending requests

### 4.5 Crawl Wizard Integration
- In NewCrawlPage, add "Enable Interactive Input" toggle
- When enabled, show gateType detection preview
- Explain behavior: crawl pauses at login/OTP, waits for user

### 4.6 Evidence/Findings Badges
- In EvidenceExplorerPage, FindingsPage: badge "Human Input" on elements with gateType
- Tooltip showing gateType and whether skipped/submitted

## Phase 5: Tests & Quality
### 5.1 Unit Tests
- Input request manager (timeout, retry, persistence)
- Engine gated element detection
- Safety redaction of secrets

### 5.2 E2E Tests
- Full flow: crawl → gated element → dashboard modal → submit → continue
- Skip flow
- Timeout flow
- Multiple concurrent input requests

### 5.3 Accessibility
- axe-core tests for modal, form, indicator
- Keyboard navigation
- Screen reader announcements

### 5.4 Documentation
- Update ARCHITECTURE.md with input request flow
- Update API docs (OpenAPI)
- User guide for interactive crawling

## Files to Modify/Create

### Core Engine
- src/model/universal-node.ts - Add gated fields
- src/model/session.ts - Add InputProvider interface
- src/model/actions.ts - May need new action types
- src/brain/crawler.ts - Main crawl logic modifications

### Backend
- src/dashboard/server/input-request-manager.ts (NEW)
- src/dashboard/server/crawl-manager.ts - Integrate input requests
- src/dashboard/server/event-manager.ts - Add input events
- src/dashboard/server/server.ts - Add API endpoints
- src/dashboard/server/storage.ts - Add persistence
- src/dashboard/shared/types.ts - Add input request types
- src/dashboard/shared/schemas.ts - Add validation schemas

### Frontend
- dashboard/src/components/ui/InputRequestModal.tsx (NEW)
- dashboard/src/components/ui/InputRequestIndicator.tsx (NEW)
- dashboard/src/components/layout/InputCenter.tsx (NEW)
- dashboard/src/features/crawl-monitor/LiveMonitorPage.tsx - Add Input tab
- dashboard/src/features/crawl-configuration/NewCrawlPage.tsx - Add toggle
- dashboard/src/features/evidence/EvidenceExplorerPage.tsx - Add badges
- dashboard/src/features/findings/FindingsPage.tsx - Add badges
- dashboard/src/components/layout/AppShell.tsx - Add indicator + listener
- dashboard/src/stores/ui-store.ts - Add input request state

### Tests
- dashboard/e2e/input-requests.spec.ts (NEW)
- src/dashboard/server/__tests__/input-request-manager.test.ts (NEW)