# DP Crawler V5 — Dashboard Setup Guide

## Prerequisites
- Node.js `>= 24.0.0`
- Google Chrome / Chromium installed for Web CDP crawls

## Install & Build
```bash
npm install
npm --prefix dashboard install
npm run build
npm run dashboard:build
```

## Running Locally

### Production Mode (Single Server serving API + Built Frontend)
```bash
npm run api:dev
```
Open `http://127.0.0.1:4170`.

### Development Mode (Hot-Reload Frontend + Backend API)
Terminal 1 (Fastify API on `127.0.0.1:4170`):
```bash
npm run api:dev
```
Terminal 2 (Vite Dev Server on `http://localhost:5174` with `/api` & `/ws` proxy):
```bash
npm run dashboard:dev
```

## Environment Variables
- `DPCRAWL_API_HOST` (default `127.0.0.1`)
- `DPCRAWL_API_PORT` (default `4170`)
- `DPCRAWL_DASHBOARD_DATA_DIR` (default `.dpcrawl-dashboard`)
- `OPENAI_API_KEY` / `DP_CRAWLER_LLM_API_KEY` (optional, enables Level 2 external enrichment)
