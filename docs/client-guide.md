# YS AI Solutions — Lead Qualification System

AI-powered real estate lead qualification system for the Egyptian market. Turns website
chats into scored, qualified sales leads for real estate agencies.

## 1. Project Overview

YS AI Solutions builds an AI chat assistant (Egyptian Arabic, Egyptian dialect) that
qualifies real estate leads end-to-end: name → property type → purpose → budget → location →
phone → summary. The backend validates, scores (0–100 → Hot/Warm/Cold/Unqualified) and persists
leads, and an admin dashboard manages the pipeline.

## 2. Features

- AI conversation engine with full qualification state machine (mock provider in dev, OpenAI-compatible in production).
- Lead validation: Egyptian phone normalization (`^(\+?20|0020|0)?1[0-9]{9}$`), Arabic budget parsing.
- Lead scoring: Hot / Warm / Cold / Unqualified.
- PostgreSQL (Neon) persistence for leads, conversations, and tenants via `pg`, with an in-memory fallback when no database is configured.
- Admin auth (HMAC session cookie) + rate limiting.
- Admin dashboard: stats, filters, sorting, pagination, lead detail, status updates, CSV export.
- Embeddable chat widget (Shadow DOM, customizable colors/greeting, auto-open, mobile full-screen).
- Multi-tenant foundation (default tenant + config per client) with client onboarding, white-label branding and per-client landing pages — see [onboarding.md](./onboarding.md).
- Lead webhook notifications (retry, backoff, HMAC signature, error log).
- Landing page template (RTL Arabic, hero, property highlights, embedded widget, contact form fallback).
- Analytics helpers (source breakdown, daily counts, funnel, top locations).
- Monitoring (health, ping, error log, slow request log, daily summary).
- Backup (ZIP snapshot of the database data, restore; local JSON files when no database is configured).
- Security hardening (helmet, CSP, CORS allowlist, sanitization, prompt injection guard, rate limits).

## 3. Tech Stack

- Node.js (ESM; `engines.node` is `>=20` in package.json)
- Express 5
- helmet, cors, cookie-parser, express-rate-limit, dotenv
- Neon PostgreSQL via `pg` (pooled connection string in `DATABASE_URL`); in-memory fallback store when unset
- Vitest (testing)

## 4. Architecture

```
Client Widget / Landing (/landing/:slug)
        │  POST /api/chat, POST /api/widget/lead
        ▼
API (src/server.js → api/chat.js, api/lead.js, api/widget.js)
        │  AI adapter → engine → validate → score
        ▼
lib (ai, conversation, phones, budget, scoring, sanitize, prompt-guard, security, tenant, webhook, monitoring, backup, analytics)
        │  save → PostgreSQL (Neon) / in-memory fallback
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
| `ADMIN_PASSWORD` | Admin login password (required in production) |
| `ADMIN_SESSION_SECRET` | HMAC session secret (required in production) |
| `DATABASE_URL` | Neon PostgreSQL pooled connection string |
| `LLM_PROVIDER` / `AI_PROVIDER` | `mock` or `openai` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | OpenAI-compatible config |
| `CHAT_RATE_LIMIT_MAX` / `CHAT_RATE_LIMIT_WINDOW_MS` | Chat rate limit (default 30 / 1h) |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MS` | Lead rate limit (default 5 / 1h) |
| `LEADS_RATE_LIMIT_MAX` / `LEADS_RATE_LIMIT_WINDOW_MS` | Admin leads rate limit (default 60 / min) |
| `ADMIN_LOGIN_RATE_LIMIT_MAX` / `ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS` | Admin login rate limit (default 5 / min) |
| `ALLOWED_ORIGINS` | Extra CORS origins (comma-separated) |

## 7. Deployment to Vercel

`vercel.json` configures: `@vercel/node` for `src/server.js`, `@vercel/static` for `public/**`, routes for `/api`, `/admin`, static; env `NODE_ENV=production`; function memory 1024 / maxDuration 10.

Post-deployment checklist: health 200, widget loads on external site, admin dashboard accessible, database connected, rate limiting active, HTTPS enforced.

## 8. Database Setup (Neon PostgreSQL)

Set `DATABASE_URL` to your Neon pooled connection string. On startup the app runs the schema migration automatically (`CREATE TABLE IF NOT EXISTS` + indexes + the default `demo` tenant) and logs `Database migration completed successfully`. Without `DATABASE_URL` it falls back to an in-memory store for development.

## 9. Embedding the Widget

Each client gets a slug at onboarding; the snippet carries only the slug and
the widget reads the branding (name, colors, logo, greeting, quick replies)
from `GET /api/widget/<slug>` at runtime:

```html
<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="client-slug"></script>
```

Options (these `data-*` attributes override the server values): `data-primary-color`, `data-accent-color`, `data-greeting`, `data-name`, `data-position` (bottom-right | bottom-left), `data-auto-open`.

The client site's origin must be registered in the client's `allowed_origins`
(otherwise CORS blocks the config request and the widget keeps its default
colors). See the operator runbook: [onboarding.md](./onboarding.md).

## 10. Multi-Tenant Setup & Client Onboarding

Tenants are stored in the `tenants` PostgreSQL table; the default tenant is
`demo` (`ys-demo`). New clients are onboarded from the admin dashboard's
Clients panel or via `POST /api/tenants` — create the client, set the branding
config (primaryColor, accentColor, greeting, logo, phone, email — plus
webhookUrl/webhookSecret), copy the returned embed snippet, register the
client's origin, upload the catalogue and connect a channel. Step-by-step:
[onboarding.md](./onboarding.md). Only active tenants are served by the public
widget API and `GET /landing/:slug`. Leads and analytics can be scoped per
client with the `tenantId` query parameter.

## 11. Webhook Integration

`POST /api/widget/lead` fires webhook `{ event: 'lead.created', lead, tenant }` to tenant webhook URL with HMAC-SHA256 signature, 3 retries with exponential backoff, a 5s timeout; only public `https://` targets are allowed (loopback and private ranges are blocked). Failures are logged to `data/webhook-errors.json`.

## 12. Security

- helmet: CSP (self + Google Fonts + Botpress), COEP off, HSTS in production, nosniff, noSniff, dnsPrefetchControl.
- CORS: localhost, the configured `APP_URL`, and explicit `ALLOWED_ORIGINS`.
- Sanitization: HTML strip, field limits (name 50, location 100, propertyType 50, purpose 50, status 50, message 1000), phone sanitize, 400 SANITIZATION_FAILED.
- Prompt injection guard: blocks ignore/system/act-as/base64/URL-encoded patterns; friendly Arabic reply + log.
- Rate limits: chat 30/hr, lead 5/hr, leads 60/min, admin login 5/min; 429 Arabic message.

## 13. Troubleshooting

- AI provider not configured → mock used.
- `DATABASE_URL` not set → in-memory fallback store (data is lost on restart).
- Admin lockout → reset ADMIN_PASSWORD.

## 14. Contributing, 15. License, 16. Contact

See repo metadata. YS Software.</think>Now writing the three documentation files:<tool_call>write<arg_key>content</arg_key><arg_value># دليل عميل YS AI Solutions — البوت الذكي ولوحة التحكم
