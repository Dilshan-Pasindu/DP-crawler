# DP Crawler V5 — Dashboard API & WebSocket Documentation

All REST responses follow:
```json
{
  "success": true,
  "data": {},
  "error": null,
  "timestamp": "2026-12-02T00:00:00.000Z"
}
```
Errors return `{ "success": false, "data": null, "error": { "code", "message", "correlationId", "details?" }, "timestamp" }`.

## REST Endpoints

- **Health & System:** `GET /api/health`, `GET /api/system/status`, `GET /api/capabilities`
- **Projects:** `GET /api/projects`, `POST /api/projects`, `GET /api/projects/:id`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`
- **Crawls:** `GET /api/crawls`, `POST /api/crawls`, `GET /api/crawls/:id`, `POST /api/crawls/:id/cancel`, `POST /api/crawls/:id/pause` (`501`), `POST /api/crawls/:id/resume` (`501`), `GET /api/crawls/:id/events?since=<seq>`, `POST /api/crawls/preflight`, `POST /api/safety/evaluate-url`
- **Evidence:** `GET /api/crawls/:id/evidence`, `GET /api/evidence/:id`, `GET /api/evidence/:id/content`
- **Findings:** `GET /api/crawls/:id/findings`, `GET /api/findings`, `GET /api/findings/:id`, `PATCH /api/findings/:id`
- **Network:** `GET /api/crawls/:id/network`, `GET /api/crawls/:id/network/:requestId`
- **Reports:** `GET /api/reports`, `POST /api/reports` (`pdf` returns `501`), `GET /api/reports/:id`, `GET /api/reports/:id/download`
- **Baselines & Comparisons:** `GET /api/baselines`, `POST /api/baselines`, `GET /api/baselines/:id`, `GET /api/comparisons`, `POST /api/comparisons`
- **Search & Notifications:** `GET /api/search?q=`, `GET /api/notifications`, `POST /api/notifications/:id/read`

## WebSocket Contract (`/ws/crawls/:id?since=<seq>`)

- Replays persisted events with `seq > since` on connect/reconnect.
- Streams `DashboardEventEnvelope` (`eventId`, `seq`, `sessionId`, `type`, `level`, `category`, `message`, `timestamp`, `payload`).
- Emits `{ "type": "ping", "timestamp": "..." }` heartbeats every 15s.
- Rejects non-localhost origins (`1008`).
