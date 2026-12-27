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
- PostgreSQL (Neon) persistence for leads, conversations, and tenants via `pg`.
- Admin auth (HMAC session cookie) + rate limiting.
- Admin dashboard: stats, filters, sorting, pagination, lead detail, status updates, CSV export.
- Embeddable chat widget (Shadow DOM, customizable colors/greeting, auto-open, mobile full-screen).
- Multi-tenant foundation (default tenant + per-tenant config).
- Client onboarding: `POST /api/tenants` create with slug derivation, branding validation and an embed snippet, `PATCH /api/tenants/:id` edit, and an admin Clients panel — see [docs/onboarding.md](docs/onboarding.md).
- White-label branding per client (colors, greeting, logo, phone, email) applied to the widget at runtime via `GET /api/widget/:clientId` and to the public per-client landing page `GET /landing/:slug`, gated by per-tenant allowed origins.
- Client-scoped reporting: `tenantId` query parameter on `GET /api/leads` and all `GET /api/analytics/*` endpoints.
- Multi-industry conversation templates (real estate, clinics, restaurants, beauty, education, gym) with a declarative registry, per-tenant template selection, and allowed widget origins.
- Excel/CSV knowledge base per tenant: automatic Arabic/English column mapping, idempotent re-import, per-row errors, preview/delete/reindex APIs and an admin section.
- Grounded answers: the bot answers catalogue questions from stored rows with the source file and last-update date, and never invents a unit.
- Lead webhook notifications (retry, backoff, HMAC signature, error log).
- Landing page template (RTL Arabic, hero, embedded widget, contact form that builds a WhatsApp URL client-side — no backend handler).
- Analytics (source breakdown, daily counts, funnel, top locations) plus Phase 3 analytics APIs and an admin analytics panel.
- Lead lifecycle statuses (`new → contacted → qualified → won/lost`) with guarded transitions.
- Handoff delivery by SMTP email or signed HTTPS webhook with SSRF protection and idempotency.
- Follow-up automation with per-tenant sequences, timezone-aware quiet hours, stop-on-reply, and a protected cron processor. **Disabled by default**; email collected only when the optional email step (realestate template) is answered; WhatsApp template path with email fallback.
- CSV export with UTF-8 BOM and lifecycle/handoff columns.
- Monitoring (health, ping, error log, slow request log, daily summary).
- Backup (ZIP snapshot of PostgreSQL, restore; local JSON files when no database).
- Security hardening (helmet, CSP, CORS allowlist, sanitization, prompt injection guard, rate limits).

## 3. Tech Stack

- Node.js 20+ (ESM)
- Express 5
- helmet, cors, cookie-parser, express-rate-limit, dotenv, multer (memory uploads)
- read-excel-file (value-only `.xlsx` parsing, no macros or formula evaluation)
- Vitest (testing)
- Neon PostgreSQL (`pg`) with an in-memory fallback for local runs without a database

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

| Variable | Description | Required in Production |
|---|---|---|
| `PORT` | Server port (default 3000) | No |
| `NODE_ENV` | development / production / test | Yes (`production`) |
| `APP_URL` | Public app URL | Yes |
| `ADMIN_PASSWORD` | Admin login password | **Yes** |
| `ADMIN_SESSION_SECRET` | HMAC session secret | **Yes** |
| `DATABASE_URL` | Neon PostgreSQL pooled connection string (`postgresql://user:pass@host/dbname?sslmode=verify-full`) | **Yes** |
| `RATE_LIMIT_REDIS_URL` | Upstash Redis REST HTTPS URL for distributed rate limiting | **Yes** |
| `RATE_LIMIT_REDIS_TOKEN` | Upstash Redis REST token (never logged) | **Yes** |
| `AI_PROVIDER_ENCRYPTION_KEY` | 32-byte hex key (64 chars) for AES-256-GCM encryption of provider API keys | **Yes** (if using managed AI providers) |
| `LLM_PROVIDER` / `AI_PROVIDER` | `mock` or `openai` | No (defaults to `mock`) |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | OpenAI-compatible config for fallback adapter | No |
| `CHAT_RATE_LIMIT_MAX` / `CHAT_RATE_LIMIT_WINDOW_MS` | Chat rate limit (default 30 / 1h) | No |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MS` | Lead rate limit (default 5 / 1h) | No |
| `LEADS_RATE_LIMIT_MAX` / `LEADS_RATE_LIMIT_WINDOW_MS` | Admin leads rate limit (default 60 / min) | No |
| `ADMIN_LOGIN_RATE_LIMIT_MAX` / `ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS` | Admin login rate limit (default 5 / min) | No |
| `ALLOWED_ORIGINS` | Extra CORS origins (comma-separated) | No |
| `BRAND_NAME` | Display name used for dynamic branding (emails/reports) | No |
| `BRAND_TAGLINE_AR` | Arabic tagline used for dynamic branding | No |
| `BRAND_TAGLINE_EN` | English tagline used for dynamic branding | No |

**Per-tenant webhook secrets** (stored in tenant config, not env):
- `webhookSecret` — HMAC secret for lead webhooks (required if webhook URL is set)
- `whatsappWebhookSecret` / `whatsappAppSecret` — WhatsApp Cloud API verify token + app secret
- `telegramWebhookSecret` — Telegram Bot API secret token

These are **not** substituted by runtime env vars like `WHATSAPP_APP_SECRET` or `TELEGRAM_WEBHOOK_SECRET` — they must be configured per tenant.

## 7. Deployment to Vercel

`vercel.json` configures: `@vercel/node` for `src/server.js`, `@vercel/static` for `public/**`,
routes for `/api`, `/admin`, static; env `NODE_ENV=production`; function memory 1024 / maxDuration 10.
It also sets the security headers (CSP, `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`) for every path — including HTML that the static layer serves without
reaching Express, which is why the policy lives in both `vercel.json` and `lib/security.js`.

### Production Security Requirements (S0)

The following are **hard requirements** for production. The app **fails closed** (exits / returns 500)
if any are missing or misconfigured — there is **no in-memory fallback** for database or rate limits
when `NODE_ENV=production`.

| Requirement | Behavior if Missing |
|---|---|
| `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` | Startup throws; no admin auth possible |
| `DATABASE_URL` (Neon, `sslmode=verify-full`) | Startup throws; no DB fallback |
| `RATE_LIMIT_REDIS_URL` (Upstash `https://...`) | Startup throws; no rate-limit fallback |
| `RATE_LIMIT_REDIS_TOKEN` | Startup throws; no rate-limit fallback |
| `AI_PROVIDER_ENCRYPTION_KEY` (64 hex chars) | Provider create/update fails if managed providers are used |

**Secure bootstrap** runs **exactly once** for both `node src/server.js` (direct start) and the
Vercel default export (serverless):

1. `validateEnv()` — validates all required production env vars (see table above), rejects invalid
   `RATE_LIMIT_REDIS_URL` (must be parseable HTTPS).
2. `runDatabaseMigration()` — applies `CREATE TABLE IF NOT EXISTS` statements; cached so it runs
   once per process.
3. `testConnection()` — verifies DB reachability; throws if unreachable.
4. `assertReady()` on all Redis-backed rate-limit stores — pings Redis; throws on connection
   failure. Covers chat, lead, leads, admin-login, landing, and provider RPM stores.

**Distributed rate limiting** uses a **single shared Upstash Redis client** with **per-limiter
prefixed stores** (`rl:chat:`, `rl:lead:`, `rl:leads:`, `rl:admin-login:`, `rl:landing:`) so
counters never collide. Provider RPM uses the same atomic store keyed
`provider:<tenantId>:<providerId>` with a 60s window; a limited provider advances to the next
instead of blocking the tenant.

**Outbound connections** (webhooks, AI provider calls) go through `lib/url-safety.js`:
- Only public HTTPS URLs allowed (private ranges, loopback, link-local, ULA, IPv4-mapped IPv6
  rejected).
- DNS resolution validates **all** returned IPs; connection uses a custom lookup bound to the
  validated public address while preserving hostname/SNI for TLS.
- Redirects are **never followed** (3xx treated as error).
- Webhook error logs store **redacted URLs only** (origin + path; query/credentials stripped).

Post-deployment checklist: health 200, widget loads on external site, admin dashboard accessible,
database connected, rate limiting active, HTTPS enforced.

## 8. Database Setup (Neon PostgreSQL)

Migrations are a **deploy step**, not auto-run at boot. Run `npm run migrate` (which executes
`scripts/migrate.js`) during deployment to apply `CREATE TABLE IF NOT EXISTS` statements for
`tenants`, `leads`, `conversations`, `projects`, `units`, `channel_sessions`, `channel_configs`,
`knowledge_files`, `knowledge_rows`, `followup_jobs`, and seeds the `demo` / `ys-demo` tenant.
The runtime verifies the migration version on startup but does not mutate the schema.

1. Create a Neon project and copy the **pooled** connection string.
2. Keep `sslmode=verify-full` in the URL (not `require`) so the certificate is verified.
3. Put it in `.env` as `DATABASE_URL` (never commit `.env`).
4. On Vercel, add `DATABASE_URL`, `ADMIN_PASSWORD`, and `ADMIN_SESSION_SECRET` for Production and Preview.
5. Run `npm run migrate` during deployment; `GET /health` reports `database: "connected"` and the applied migration version.

You can also apply the schema manually: `psql "$DATABASE_URL" -f lib/schema.sql`.

## 9. Embedding the Widget

```html
<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="client-slug"></script>
```

Options: `data-primary-color`, `data-accent-color`, `data-greeting`, `data-name`, `data-position`
(`bottom-right` | `bottom-left`), `data-auto-open`.

## 10. Multi-Tenant Setup

Tenants are stored in the `tenants` table; the default tenant is `demo` (`ys-demo`). Config per tenant:
primaryColor, accentColor, greeting, logo, phone, email, webhookUrl, webhookSecret. Industry fields:
`template_id` (default `realestate`), `industry`, `attributes` JSONB, `allowed_origins` JSONB. Only
tenants with `status = 'active'` are served by the public widget API.

Conversation templates: see [docs/templates.md](docs/templates.md). Each tenant chooses one template;
the admin dashboard exposes a template selector and an allowed-origins manager.

## 11. Webhook Integration

`POST /api/widget/lead` fires webhook `{ event: 'lead.created', lead, tenant }` to tenant webhook URL
with HMAC-SHA256 signature, 3 retries with exponential backoff, 5s timeout. Webhook targets must be
public `https://` URLs: loopback, private ranges (`10.*`, `127.*`, `192.168.*`, `172.16–31.*`,
`169.254.*`) and non-https schemes are rejected. Failures are logged to `data/webhook-errors.json`
— **this file is ephemeral on Vercel** (serverless filesystem resets on each deploy/cold start);
configure a persistent log drain for production observability.

## 12. Security

- helmet: CSP also applied at the Vercel edge for static HTML (`default-src 'self'; script-src 'self'` — no inline scripts or event handlers, `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`, `img-src 'self' data: https:`, `connect-src 'self'`, `frame-ancestors 'none'`), COEP off, HSTS in production, nosniff, noSniff, dnsPrefetchControl.
- CORS: localhost, the configured `APP_URL`, and explicit `ALLOWED_ORIGINS` (no wildcard `*.vercel.app`).
- Sanitization: HTML strip, field limits (name 50, location 100, propertyType 50, purpose 50, status 50, message 1000), phone sanitize, 400 SANITIZATION_FAILED.
- Prompt injection guard: blocks ignore/system/act-as/base64/URL-encoded patterns; friendly Arabic reply + log.
- Rate limits: chat 30/hr, lead 5/hr, leads 60/min, admin login 5/min; 429 Arabic message.

## 13. Troubleshooting

- AI provider not configured → mock used.
- `DATABASE_URL` not set → in-memory fallback (data is lost on restart).
- Admin lockout → reset `ADMIN_PASSWORD`.

## 14–16. Contributing / License / Contact

See repo metadata. YS Software.

## Final Test Status

```bash
npx vitest run
```

Current phase totals: Phase 1: 6 · Phase 2: 27 · Phase 3: 31 · Phase 4: 48 · Phase 5: 63 · Phase 6: ~25 new.

Multi-industry templates add 39 tests (templates registry, DB fields, engine loading, API, industry
flows, admin settings). Phase 3 (lifecycle, handoff, follow-ups, analytics) adds 52 tests across
status, handoff, follow-up and analytics suites. Phase 4 (channels) adds the
adapter registry, Telegram and WhatsApp adapters, multi-channel handler, storage,
webhook routes, management APIs and admin UI. Phase 5 (Excel/CSV knowledge base)
adds storage, upload validation and parsing, import/file APIs, grounded search and
Arabic answers, LLM tool calling, and the admin knowledge section. Phase 7
(client onboarding, white-label branding, landing pages, client-scoped
leads/analytics, admin Clients panel) adds the tenant onboarding, landing,
scope, branding and admin-client suites. The suite currently reports
**1508 passed | 8 skipped (1516 total) across 118 passed test files and 1 skipped
test file** (observed 2026-12-20 on `fix/pilot-eval-gaps`); the skipped file is
the opt-in Neon integration suite
(`tests/integration`), skipped unless `YSP_TEST_DATABASE_URL` is set.

---

## 17. Handoff, Follow-up & Analytics (Phase 3)

- [Handoff](./docs/handoff.md) — per-tenant email/webhook delivery, SSRF rules, payloads.
- [Follow-up](./docs/followup.md) — sequences, quiet hours, stop conditions, cron setup.
- [Analytics](./docs/analytics.md) — endpoint payloads, funnel rules, CSV export, dashboard.

Required production env for these features:

```bash
# Handoff email
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM="YS AI Solutions <no-reply@example.com>"

# Follow-up cron protection
CRON_SECRET=replace-with-random-secret
```

All phases delivered.

---

## 18. Channels: Telegram & WhatsApp (Phase 4)

The qualification flow now runs unchanged on multiple channels. Each
`(tenant, channel, external user)` gets its own session, transcript and lead.

- [Telegram](./docs/channels/telegram.md) — BotFather setup, webhook secret, env fallback.
- [WhatsApp](./docs/channels/whatsapp.md) — Cloud API, 24-hour window, templates, opt-out.

Endpoints:

```
GET    /api/channels                                # registered channels + capabilities
GET    /api/tenants/:id/channels                    # configured channels + stats (admin)
POST   /api/tenants/:id/channels                    # add a channel (admin)
PATCH  /api/tenants/:id/channels/:channel           # update config/enabled (admin)
DELETE /api/tenants/:id/channels/:channel           # remove (admin)
POST   /api/channels/:channel/test                  # test send (admin)
POST   /api/telegram/webhook[/:tenantId]            # legacy + tenant-scoped
GET|POST /api/whatsapp/webhook[/:tenantId]          # legacy + tenant-scoped
```

**Canonical tenant-scoped webhook URLs** (recommended for new integrations):
- `POST /api/telegram/webhook/:tenantId`
- `POST /api/whatsapp/webhook/:tenantId` (and `GET` for verification)

Legacy paths (`/api/telegram/webhook`, `/api/whatsapp/webhook`) remain functional and
resolve the tenant from the channel config.

### Human Takeover (Session Pause/Resume)

Admin endpoints to pause/resume the bot for a specific session (all channels respect the
`bot_paused` flag):

```
PATCH /api/admin/tenants/:tenantId/sessions/:sessionId/pause   # body: { paused: true, by?: "admin-1" }
PATCH /api/admin/tenants/:tenantId/sessions/:sessionId/resume  # body: { by?: "admin-1" }
```

- `pause` sets `bot_paused=true`, records `pausedBy` and `pausedAt`; the channel adapter
  stores inbound messages but sends no replies.
- `resume` always unpauses — any `paused` value in its body is ignored — clears the
  pause fields, and normal flow continues.
- Requires admin authentication (HMAC session cookie).

Webhooks and setup guides:

```bash
# Telegram
https://your-app.example/api/telegram/webhook

# WhatsApp (Meta callback URL + verify token)
https://your-app.example/api/whatsapp/webhook
```

Secrets (`botToken`, `webhookSecret`, `accessToken`, `verifyToken`, `appSecret`)
are masked as `********` in API responses; saving the mask back keeps the value.
The admin dashboard exposes a **قنوات التواصل** section to add channels, toggle
them, and send a test message.

**Webhook secrets are tenant-config only** — there is no runtime env fallback for `whatsappAppSecret`,
`telegramWebhookSecret`, or `webhookSecret`. They must be set per tenant via the admin API or dashboard.
The env vars above (`TELEGRAM_BOT_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, etc.) are used only by the
admin "test send" feature and do not substitute for per-tenant webhook verification.
The one exception is `WHATSAPP_VERIFY_TOKEN`: when a tenant's channel config omits `verifyToken`,
the runtime env value is used for Meta's GET callback handshake only — message verification still
requires the per-tenant secrets above.

---

## 19. Knowledge Base: Excel / CSV (Phase 5)

Upload a tenant catalogue once and the bot answers from it with citations.

- [Knowledge base](./docs/knowledge-base.md) — accepted formats, column mapping,
  idempotency, limits, citations, isolation and the Vercel 4.5 MB caveat.

Endpoints (admin only):

```
POST   /api/knowledge/upload                 # multipart `file` (.xlsx/.csv)
GET    /api/knowledge/files?tenantId=…
GET    /api/knowledge/files/:id?tenantId=…
GET    /api/knowledge/files/:id/preview?tenantId=…&limit=10
DELETE /api/knowledge/files/:id?tenantId=…
POST   /api/knowledge/files/:id/reindex      # body { tenantId?, mapping? }
```

**Search implementation:** knowledge search uses **PostgreSQL trigram similarity** (`pg_trgm`) on
the precomputed `search_text` column — no `tsvector`/full-text search, no vector embeddings.
Catalog search (structured unit filters) uses the `units` table with **Arabic tsvector full-text
search** (`to_tsvector('arabic')` with GIN indexes) for `locationText`, and B-tree indexes on
`external_id`, `project_id`, `availability`, `property_type`, `purpose` for exact filters.

Key rules:

- `.xlsx` and `.csv` only; `.xls`, `.xlsm` and macro-enabled workbooks are rejected.
- 10 MB and 5,000 rows per file; Vercel rejects request bodies above 4.5 MB, so
  split larger catalogues on that platform.
- The name column is required; missing or unmapped columns return `422 MAPPING_REQUIRED`.
- Re-uploading identical bytes updates the same file; different bytes create a new file.
- Every read/write is scoped to `tenant_id`; cross-tenant file ids return `404`.
- Answers cite `المصدر: <file> — آخر تحديث: <date>`; no match returns the fixed
  Arabic fallback instead of an invented unit.
- **Catalog import dry-run:** `POST /api/knowledge/upload?dryRun=true` returns a per-row report
  (valid/invalid, mapped fields, canonicalized availability) without persisting.
- **Availability canonicalization:** input values like `متاح`, `محجوز`, `مباع`, `available`,
  `reserved`, `sold` are normalized to `available` / `reserved` / `sold` in the `units` table.

The admin dashboard has a **قاعدة المعرفة (Excel / CSV)** section for upload,
mapping, preview, row/error counts and delete.

---

## 20. Knowledge Base: PDF / pgvector (Phase 6 — Deferred)

PDF upload is **accepted by the API** but **requires Neon AI Gateway** (`NEON_API_KEY` configured)
for embeddings. Without it, the file is stored but not indexed or searchable. This feature is
deferred to Phase 2 (see `docs/ROADMAP.md`); the current pilot uses Excel/CSV only.

- [Knowledge base (PDF)](./docs/knowledge-base-pdf.md) — text extraction, chunking,
  embeddings via Neon AI Gateway, pgvector HNSW, hybrid search (RRF), limits, citations, isolation.

Endpoints (admin only, same base path):

```
POST   /api/knowledge/upload                 # multipart `file` (.pdf/.xlsx/.csv)
GET    /api/knowledge/files?tenantId=…       # includes chunksCount, embeddingModel for PDF
GET    /api/knowledge/files/:id?tenantId=…
GET    /api/knowledge/files/:id/preview?tenantId=…&limit=10  # chunks for PDF
DELETE /api/knowledge/files/:id?tenantId=…
POST   /api/knowledge/files/:id/reindex      # re-extracts, re-chunks, re-embeds for PDF
```

Key rules (when `NEON_API_KEY` is configured):

- `.pdf` only (magic bytes `%PDF-` validated); no OCR, no images.
- 10 MB, 200 pages max; text-only extraction via `pdf-parse`.
- Chunking: ~800 tokens, 100 overlap via `gpt-tokenizer`.
- Embeddings via Neon AI Gateway (`text-embedding-3-small`, 1536 dim).
- Hybrid search: keyword (trigram) + vector (cosine) with RRF (k=60).
- Answers cite PDF chunks as `page ~N from file.pdf — آخر تحديث: DATE`.
- Idempotent: same checksum → re-embed & replace chunks.
- Vercel 4.5 MB body limit applies; split large PDFs on that platform.

The admin dashboard has a **قاعدة المعرفة (Excel / CSV / PDF)** section with
chunks column, PDF preview (chunk index, tokens, page estimate), and vector index status.

---

## 21. Client Onboarding & White-Label Branding (Phase 7)

Operators onboard a client end-to-end from the admin dashboard's **العملاء
(Clients)** panel or the API — full runbook: [docs/onboarding.md](docs/onboarding.md).

```
POST   /api/tenants                       # create client → 201 { tenant, embedCode }
PATCH  /api/tenants/:id                   # edit name/status/template/attributes/branding config
GET    /landing/:slug                     # public per-client landing page (active tenants only)
GET    /api/leads?tenantId=…              # client-scoped leads
GET    /api/analytics/*?tenantId=…        # client-scoped analytics (days/from/to unchanged)
```

Key rules:

- Slugs are derived from the client name when omitted and made unique
  (`base-2`, `base-3`, …); an explicitly supplied taken slug returns
  `409 SLUG_TAKEN`. Unknown templates return `400 INVALID_TEMPLATE`; bad
  branding values return `400 VALIDATION_FAILED` naming the invalid keys.
- Branding config is limited to `primaryColor`, `accentColor`, `greeting`,
  `logo`, `phone`, `email` (hex colors, absolute http(s) logo URL, length
  caps) and is merged into the stored config on update.
- The embed snippet is `<script src="{APP_URL}/widget/embed.js" data-bot-id="{slug}"></script>`;
  the widget fetches `GET /api/widget/:clientId` at runtime and applies the
  client name, colors, logo, greeting and quick replies. A site whose origin is
  not in the client's `allowed_origins` gets no CORS access to that endpoint,
  so the widget falls back to its default colors (`#14b8a6` / `#f59e0b`).
- `PUT /api/tenants/:id/origins` manages the allowed origins (absolute
  `http(s)://` only) and clears the 30 s origin cache.
- `GET /landing/:slug` renders an RTL Arabic landing page with the client's
  brand (invalid colors/logo fall back to defaults; everything HTML-escaped)
  and returns `404 TENANT_NOT_FOUND` for unknown or suspended slugs.
- Operational metrics emitted via `@vercel/functions`: `tenants.mutation`,
  `leads.list`, `analytics.view`, `landing.view` (plus `.duration_ms`
  counterparts); tags carry `operation`/`outcome`/`scope` only, never tenant ids.

---

## 22. YS Dalil public platform

`/` is the independent YS Dalil platform page (`public/index.html`, `public/css/platform.css`, and `logo-ys-dalil*` / `favicon-ys-dalil.svg` assets). `/aqar/` is its real-estate product page (`public/aqar/index.html`, `public/css/aqar.css`, `chat-widget.*`, the owner-supplied house mark `logo-ys-aqar.svg`, `favicon-ys-aqar.svg`, and the night-city background `ys-aqar-city.webp` / `.png`). The Aqar page is bilingual and Arabic-first: it reuses `public/platform-i18n.js`, selects its own title and description through `data-page="aqar"`, and flips `dir` between `rtl` and `ltr` with the language toggle. Both pages share `public/css/brand-tokens.css`, `public/css/lead-form.css`, and `public/lead-form.js`; the form builds a WhatsApp URL on the device and makes no backend request.

Local acceptance used `PORT=3100 npm run dev` and Playwright at both routes in 1440px and 390px viewports. RTL, visible CTAs, no horizontal overflow, the eight Aqar sections (`how`, `grounded`, `lead`, `demo`, `platform`, `limits`, `faq`, `contact`), visible keyboard focus, chat stacking, and zero console errors passed. The Aqar mobile menu opens with the demo CTA inside it and closes on Escape, the language choice persists in `localStorage` under `ys-dalil-language`, and the live widget answers in Egyptian Arabic from the same origin. Arabic form submissions opened the expected `https://wa.me/201000703581` URL with the correct decoded message and zero post-submit network requests; `window.open` was intercepted, so no message was sent. Screenshots (local-only verification artifacts, not committed) are in `.superpowers/sdd/2026-12-17-ys-aqar-page-redesign/browser-evidence/`.

**Product identity (2026-12-18).** YS Aqar carries its own **Copper City** palette (`--ys-aqar-accent: #ffb020`, `--ys-aqar-accent-strong: #f07d19`, plus its tint and glow tokens) while the YS Dalil platform keeps its teal; the platform's Solutions section shows the product in its own colour — a coloured card, an 84 px circle badge, a clickable product name that opens `/aqar/` in a new tab, and muted dots on the future-specialty chips that stay inert. Every product declares four values (`--product-accent`, `--product-accent-strong`, `--product-accent-tint`, `--product-accent-glow`) and needs no new CSS. The Aqar hero preview is a collapsible illustration of the product's own chat (open on desktop, collapsed on mobile): it shows the real qualification order from `lib/templates/index.js` — the client asks for an apartment in Sheikh Zayed, the assistant asks whether the purpose is residential, investment, commercial, or rent — and states that the answer comes from the catalogue, without naming units, prices, or counts. The live widget stays generic and is opted into a product identity with `data-avatar` and `data-accent` on its script tag; without `data-accent` it renders exactly as before. Every accent surface keeps a neutral fallback, so a browser without `color-mix()` shows a readable control instead of the browser's own light button.

```bash
npx vitest run tests/platform.test.js tests/platform-css.test.js tests/platform-assets.test.js tests/aqar-page.test.js tests/aqar-css.test.js tests/aqar-assets.test.js tests/aqar-i18n-contract.test.js tests/aqar-preview.test.js tests/platform-i18n.test.js tests/lead-form.test.js tests/frontend-widget.test.js
npm test
```

Observed results: focused **11 files / 141 tests passed**; full suite **110 files (109 passed, 1 skipped); 1255 tests (1247 passed, 8 skipped)**.

---

## 23. AI Provider Management (Phase 2B)

Open `/admin` (deployed) or `/admin.html` (local), sign in, and use **إدارة مزودي الذكاء الاصطناعي**. The admin-only API is `GET/POST /api/ai-providers`, `PATCH/DELETE /api/ai-providers/:id`, and `POST /api/ai-providers/:id/test`.

Before adding a provider, set `AI_PROVIDER_ENCRYPTION_KEY` to a 32-byte key encoded as 64 hex characters (for example, generate one with `openssl rand -hex 32`). Keep it in the deployment secret store or local `.env`, never commit it, and keep it stable; a missing or invalid value fails closed for provider-key encryption/decryption.

Safe flow:

1. Add an OpenAI-compatible provider with a public HTTPS base URL, model, API key, priority, and limits. The selected client creates a tenant provider; a global provider uses `tenantId: ""` through the API.
2. Run the connection test before relying on it. The result contains only success/latency or a generic failure—not the upstream body or status.
3. Edit through `PATCH /api/ai-providers/:id`. Omit `apiKey` or keep the `********` mask to preserve the encrypted key; supply a new non-empty value only to rotate it.
4. Disable or delete providers that are no longer used.

Enabled tenant providers are tried first in ascending priority order, then enabled global providers; the first success wins and a failed provider advances to the next. If no managed provider can be used (none configured, no usable/decryptable key, all failed, or rate-limited), the existing adapter handles the request. With `LLM_PROVIDER`/`AI_PROVIDER` unset or `mock`, that is the local mock/rule-based flow. Admin API calls use the admin leads rate limit; a provider's RPM limit is checked before a managed call. TPM and monthly-budget values are currently stored/displayed but are not enforced.

Provider API keys are encrypted at rest with AES-256-GCM and are never returned or redisplayed by the API/UI. Do not put plaintext provider keys in browser source, logs, tests, or docs. Provider failures are sanitized so upstream response bodies and error details are not exposed.

Verification:

```bash
npx vitest run tests/ai-provider-secrets.test.js tests/ai-provider-registry.test.js tests/ai-providers-api.test.js tests/ai-provider-chat.test.js tests/ai-chat-handler-fallback.test.js tests/ai-provider-native-import.test.js tests/admin-ai-providers.test.js
npm test
```

Observed on 2026-12-15: focused **7 files / 106 tests passed**; full suite **98 files passed, 1 skipped; 1119 tests passed, 8 skipped**.

---

## 24. Admin Re-engineering, Usage/Overview APIs & Client Portal (Milestone 1)

### Admin dashboard — five-section information architecture

The admin dashboard (`/admin` deployed, `/admin.html` local) is rebuilt into exactly
five sections, switched from a top nav (`#ysa-admin-nav`) with no page reload. The
per-tenant leads browsing moved off the home screen into an explicit **support mode**
behind a click (design §5.3 / anti-goal A1 hygiene); it is no longer the default view.

| Section | Contents |
|---|---|
| **Overview** | Platform stat cards from `GET /api/admin/overview` (active tenants, leads today, hot leads today, providers enabled/total, DB connected dot, schema version) + the existing daily/weekly stats and performance analytics + quick links to the other sections. No leads table here. |
| **Clients** | Client onboarding + list, the **Accounts** panel (create / reset password / enable-disable portal accounts via the Task 3 admin endpoints), session pause/resume (human takeover by explicit session id), bot settings, channels, knowledge base, the **الفجوات المعرفية** knowledge-gaps panel (open/closed counts + avg time-to-answer, gap list, and an inline close form wired to the admin gap APIs for the selected tenant — Milestone 2), and **support mode** (leads filters/table/pagination/modal revealed on demand). |
| **Usage & Cost** | Monthly per-tenant `llm_usage` aggregation from `GET /api/admin/usage/monthly?month=YYYY-MM` (tenant, tokens, messages, estimated cost, by-provider split, the configured daily caps shown honestly as limits, and the per-tenant `rateLimitedEvents` count — how often the tenant hit its daily cap that month) + the existing same-day AI usage panel. |
| **AI Models** | The provider registry list with test/enable/disable, a health dot per provider row, and the one-flow **add-model** form (preset → discover models → tick models + purpose → batch submit, Milestone 2). The manual create/edit form is collapsed under "متقدم — إضافة مزود" (advanced) by default. A recent-model-events table reads `GET /api/ai-providers/events`. |
| **System** | Health panel from `GET /api/admin/health` (DB, schema version, Redis, uptime, version) + an audit-log viewer from `GET /api/admin/audit?limit=50`. |

Admin endpoints (all behind `requireAdmin` + the leads rate limit):

```
GET /api/admin/usage/monthly?month=YYYY-MM   # { month, tenants: [{ tenantId, tenantName, tokens, messages, cost, byProvider, rateLimitedEvents, dailyCap }] }
GET /api/admin/overview                      # { activeTenants, leadsToday, hotLeadsToday, providers: { total, enabled }, dbConnected, schemaVersion }
GET /api/admin/knowledge-gaps?tenantId=&status=&from=&to=&limit=   # { gaps, summary } — cross-tenant by default, one tenant via ?tenantId=
POST /api/admin/knowledge-gaps/:id/close     # { answer } — answers ANY tenant's gap (audited "knowledge-gap.close"); the answer lands in that tenant's manual Q&A file
```

Monthly aggregation groups rows by the stored `YYYY-MM-DD` UTC date string (inclusive
of the 1st and last day of the month, excluding adjacent months) — computed from the
month string, never from local `Date` parsing. A tenant with usage rows but no tenants
row still renders with the name "—"; a tenant whose in-month sums are zero is not dropped.
The daily caps (`tokensLimit` / `messagesLimit`) come from `lib/config.js` and are shown
as the configured platform limits — the API does not fabricate a "remaining" number.

The admin page is bilingual: `<html data-page="admin">` loads `/platform-i18n.js` before
the module script, and every new admin string has an `admin.*` key in both the `ar` and
`en` dictionaries of `public/platform-i18n.js`.

### Client portal

Clients sign in at `/portal` with their own portal account — a separate session
namespace from the platform admin (a portal session never grants admin access and
vice versa). The portal shows the tenant's own data under the tenant's company identity
(logo/colors from `tenants.config`), with in-portal notifications (bell + unread badge).

```
POST /api/portal/login                        # portal login (rate-limited, generic failure — no enumeration)
POST /api/portal/logout
POST /api/portal/change-password
GET  /api/portal/branding                     # company identity for the shell
GET  /api/portal/leads[?...]                  # tenant-scoped leads (tenantId from the session only)
GET  /api/portal/leads/:id                    # lead detail + conversation transcript
GET  /api/portal/analytics                    # tenant-scoped analytics
GET  /api/portal/value-snapshot?month=YYYY-MM # learning-loop snapshot { month, answeredInstantlyPct, gapsOpened, gapsClosed, hotLeads }
GET  /api/portal/knowledge/gaps               # { gaps, summary } — the session tenant's ask-and-learn gaps
POST /api/portal/knowledge/gaps/:id/close     # { answer } — another tenant's gap id answers 404 like a missing one
GET  /api/portal/notifications                # in-portal notifications (+ mark-read / unread count)
GET  /api/portal/widget                       # embed snippet + allowed origins
/api/portal/knowledge/*                       # tenant knowledge files + protected manual Q&A
```

The portal Overview renders the **value snapshot strip** (Milestone 2): four cards —
instantly-answered share, gaps opened, gaps closed, hot leads for the month — from
`GET /api/portal/value-snapshot` (session tenant only; a `?tenantId=` override is ignored),
under the honest note "نسبة الإجابات الفورية من رسائل الذكاء الاصطناعي": the percentage is
the tenant's in-month AI `messages` that did not become a knowledge gap (100 when there were
no messages — never a fabricated number). The portal Knowledge section lists the tenant's
open gaps under "أسئلة محتاج إجابتك" with an inline close form: answering a gap writes the
answer into the tenant's manual Q&A file (searchable for that tenant only) and appends a
sanitized case to the committed guardrail fixture. Every portal DOM update uses
`textContent`/`createElement` only — no HTML sinks (pinned by the source-safety test).

Portal accounts are managed by the platform admin from the admin dashboard's Clients →
Accounts panel (Task 3 endpoints):

```
GET  /api/admin/tenants/:tenantId/accounts            # list portal accounts
POST /api/admin/tenants/:tenantId/accounts            # create { email, password } → 201; 409 EMAIL_TAKEN; 400 WEAK_PASSWORD
POST /api/admin/accounts/:userId/reset-password       # { password }
POST /api/admin/accounts/:userId/set-status           # { status: "active" | "disabled" }
```

Verification:

```bash
npx vitest run tests/admin-usage.test.js tests/admin-dashboard.test.js tests/admin-accounts.test.js tests/portal-frontend.test.js tests/portal-notifications.test.js
npm test
```

Observed on 2026-12-22 on `feat/dalil-platform-upgrade`: focused **5 files / 89 tests
passed**; full suite **126 files passed + 1 skipped; 1662 tests passed, 8 skipped**.
