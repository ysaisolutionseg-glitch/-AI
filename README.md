# YS AI Solutions — Lead Qualification System

AI-powered real estate lead qualification system for the Egyptian market — production-ready, client-ready, deployable.

## 1. Project Overview

YS AI Solutions builds an AI chat assistant (Egyptian Arabic, Egyptian dialect) that qualifies real estate
leads end-to-end: name → property type → purpose → budget → location → phone → summary → done.
The backend validates, scores (0–100 → Hot/Warm/Cold/Unqualified) and persists leads, and an admin
dashboard manages the pipeline.

## 2. Features

- AI conversation engine (mock provider in dev, OpenAI-compatible in production).
- Lead validation: Egyptian phone normalization + Arabic budget parsing.
- Lead scoring: Hot / Warm / Cold / Unqualified.
- Google Sheets persistence (Leads + Conversations) via REST API v4.
- Admin auth (HMAC session cookie) + rate limiting.
- Admin dashboard: stats, filters, sorting, pagination, lead detail, status updates, CSV export.
- Embeddable chat widget (Shadow DOM, customizable colors/greeting, auto-open, mobile full-screen).
- Multi-tenant foundation (default tenant + per-tenant config).
- Lead webhook notifications (retry, backoff, HMAC signature, error log).
- Landing page template (RTL Arabic, hero, property highlights, embedded widget, contact form fallback).
- Analytics (source breakdown, daily counts, funnel, top locations).
- Monitoring (health, ping, error log, slow request log, daily summary).
- Backup (ZIP of local data JSON, restore, sheets CSV backup).
- Security hardening (helmet, CSP, CORS allowlist, sanitization, prompt injection guard, rate limits).

## 3. Tech Stack

- Node.js 20+ (ESM)
- Express 5
- helmet, cors, cookie-parser, express-rate-limit, dotenv
- Vitest (testing)
- Google Sheets REST API v4 (via fetch)

## 4. Architecture

```
Client Widget / Landing
        │  POST /api/chat, POST /api/widget/lead
        ▼
API (api/chat.js, api/lead.js, api/widget.js)
        │  AI adapter → engine → validate → score → save
        ▼
lib (ai, conversation, phones, budget, scoring, sanitize, prompt-guard, security,
    tenant, webhook, monitoring, backup, analytics)
        │  save → Google Sheets / Local JSON
        ▼
Admin Dashboard (public/admin.html) ← GET /api/leads, PATCH /api/leads/:row, POST /api/admin/*
```

## 5. Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

Server: `http://localhost:3000` — health: `GET /health` — ping: `GET /ping`.

## 6. Environment Variables

| Variable | Description |
|---|---|
| `PORT` | Server port (default 3000) |
| `NODE_ENV` | development / production / test |
| `APP_URL` | Public app URL |
| `ADMIN_PASSWORD` | Admin login password (default `admin`) |
| `ADMIN_SESSION_SECRET` | HMAC session secret (dev default: insecure) |
| `GOOGLE_SHEETS_CLIENT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_CLIENT_EMAIL` | Service account email |
| `GOOGLE_SHEETS_PRIVATE_KEY` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Service account private key |
| `GOOGLE_SHEETS_ID` | Spreadsheet ID |
| `LLM_PROVIDER` / `AI_PROVIDER` | `mock` or `openai` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | OpenAI-compatible config |
| `CHAT_RATE_LIMIT_MAX` / `CHAT_RATE_LIMIT_WINDOW_MS` | Chat rate limit (default 30 / 1h) |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MS` | Lead rate limit (default 5 / 1h) |
| `LEADS_RATE_LIMIT_MAX` / `LEADS_RATE_LIMIT_WINDOW_MS` | Admin leads rate limit (default 60 / min) |
| `ADMIN_LOGIN_RATE_LIMIT_MAX` / `ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS` | Admin login rate limit (default 5 / min) |
| `ALLOWED_ORIGINS` | Extra CORS origins (comma-separated) |

## 7. Deployment to Vercel

`vercel.json` configures: `@vercel/node` for `src/server.js`, `@vercel/static` for `public/**`,
routes for `/api`, `/admin`, static; env `NODE_ENV=production`; function memory 1024 / maxDuration 10.

Post-deployment checklist: health 200, widget loads on external site, admin dashboard accessible,
Sheets connected (or fallback), rate limiting active, HTTPS enforced.

## 8. Google Sheets Setup

Create a Google Cloud service account with Sheets API enabled and share the spreadsheet with the
service account email. Leads sheet columns: Timestamp, Name, PropertyType, Purpose, Budget, Location,
Phone, Score, Classification, Status, Source, Transcript, Summary.

## 9. Embedding the Widget

```html
<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="CLIENT_ID"></script>
```

Options: `data-primary-color`, `data-accent-color`, `data-greeting`, `data-position`
(`bottom-right` | `bottom-left`), `data-auto-open`.

## 10. Multi-Tenant Setup

Tenants stored in `data/tenants.json`; default tenant `YS AI Solutions Demo`. Config per tenant:
primaryColor, accentColor, greeting, logo, phone, email, googleSheetId, webhookUrl, webhookSecret.

## 11. Webhook Integration

`POST /api/widget/lead` fires webhook `{ event: 'lead.created', lead, tenant }` to tenant webhook URL
with HMAC-SHA256 signature, 3 retries with exponential backoff, 10s timeout; failures logged to
`data/webhook-errors.json`.

## 12. Security

- helmet: CSP (self + Google Fonts + Botpress), COEP off, HSTS in production, nosniff, noSniff, dnsPrefetchControl.
- CORS: localhost:3000, `*.vercel.app`, `ALLOWED_ORIGINS`.
- Sanitization: HTML strip, field limits (name 50, location 100, propertyType 50, purpose 50, status 50, message 1000), phone sanitize, 400 SANITIZATION_FAILED.
- Prompt injection guard: blocks ignore/system/act-as/base64/URL-encoded patterns; friendly Arabic reply + log.
- Rate limits: chat 30/hr, lead 5/hr, leads 60/min, admin login 5/min; 429 Arabic message.

## 13. Troubleshooting

- AI provider not configured → mock used.
- Sheets not configured → fallback.
- Admin lockout → reset `ADMIN_PASSWORD`.

## 14–16. Contributing / License / Contact

See repo metadata. YS Software.

## Final Test Status

```bash
npx vitest run
```

Current phase totals: Phase 1: 6 · Phase 2: 27 · Phase 3: 31 · Phase 4: 48 · Phase 5: 63 · Phase 6: ~25 new.

---

All phases delivered. Phase 6 final report + Phase 7 prompt to follow.
