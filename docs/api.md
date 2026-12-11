# API Documentation — YS AI Solutions

Base URL: `https://ys-ai.vercel.app` (local: `http://localhost:3000`).

## Health

### GET /health

Returns service health.

```json
{ "status": "ok", "database": "connected", "tenants": 1, "uptime": 123, "timestamp": "2026-12-11T00:00:00.000Z", "version": "0.0.0" }
```

`database` is `"connected"` when `DATABASE_URL` (Neon PostgreSQL) answers,
`"disconnected"` when the in-memory fallback is in use.

### GET /ping

Returns `pong` for uptime monitors.

## Chat

### POST /api/chat

Body: `{ "message": "...", "quickReply": "...", "state": {...}, "clientId": "..." }`

Response: `{ reply, quickReplies, state, extracted, isComplete }`.

Errors: `400 SANITIZATION_FAILED`, `429 RATE_LIMITED`, injection → friendly Arabic reply.

## Leads

### POST /api/lead

Body: `{ name, phone, ...topic }` where `topic` is one of `propertyType`, `specialty`, `cuisine`,
`service`, `subject`, `goal`. Optional: `purpose`, `budget`, `location`, and any template-specific
answers (stored in `attributes`).

Response: `201 { lead, score, classification, saved }`. The saved lead includes `topicKey`,
`topicValue` and the full `attributes` object. Errors: `400 VALIDATION_FAILED` with
`missing: ["name" | "topic" | "phone"]`.

### POST /api/widget/lead

Same as `/api/lead` + client tracking. Body includes `clientId`.

## Templates

### GET /api/templates

Public catalogue of industry templates. Response: array of
`{ id, industry, name, greeting, steps, quickReplies, summaryFormat, closeReply, doneReply, requiredLeadFields, ... }`.
See [templates.md](./templates.md).

## Widget

### GET /api/widget/:clientId

Returns tenant config:
`{ clientId, tenantId, name, primaryColor, accentColor, greeting, logo, phone, email, status, subscription, templateId, industry, requiredLeadFields, quickReplies }`.
Only active tenants are returned. Errors: `404 TENANT_NOT_FOUND`.

## Tenants (protected)

Admin session required (all endpoints below return `401` without it). The
onboarding runbook with examples is [onboarding.md](./onboarding.md).

### GET /api/tenants

Response: `{ tenants }` with `{ id, name, slug, config, status, subscription, templateId, industry, attributes, allowedOrigins }`.

### POST /api/tenants

Creates a client. Body:

```json
{
  "name": "Cairo Real Estate",
  "slug": "cairo-real-estate",
  "templateId": "realestate",
  "config": { "primaryColor": "#0EA5E9", "accentColor": "#F97316", "greeting": "…", "logo": "https://…/logo.svg", "phone": "…", "email": "…" },
  "allowedOrigins": ["https://client-site.example"],
  "status": "active"
}
```

- `name` required (trimmed, max 120 chars); the rest optional.
- `slug` optional, auto-derived from the name when omitted (unique `base-2`,
  `base-3`, … variants on collision). Explicit slug taken → `409 SLUG_TAKEN`.
- `config` accepts only the branding keys `primaryColor`, `accentColor`,
  `greeting`, `logo`, `phone`, `email`. Colors must be `#rgb`/`#rrggbb`; `logo`
  empty or absolute `http(s)://` URL; `greeting` ≤ 300, `phone` ≤ 40,
  `email` ≤ 120 chars. Unknown keys or bad values → `400 VALIDATION_FAILED`
  with `missing` / `invalid` lists.
- `allowedOrigins`: array of absolute `http(s)://` origins (≤ 255 chars each).
- `status`: `active` (default) or `suspended`. New tenants get
  `subscription: "trial"`, empty `attributes`, handoff/follow-up disabled.

Response: `201 { tenant, embedCode }` where `embedCode` is
`<script src="{APP_URL}/widget/embed.js" data-bot-id="{slug}"></script>`.
Errors: `400 VALIDATION_FAILED`, `400 INVALID_TEMPLATE` (with `available` list),
`409 SLUG_TAKEN`, `401`.

### GET /api/tenants/:id

Response: `{ tenant }`. Errors: `404 TENANT_NOT_FOUND`.

### PATCH /api/tenants/:id

Body: `{ name?, status?, templateId?, attributes?, config? }` — all optional,
but at least one field must be present.

- `templateId` must be a registered template; changing it also updates
  `industry`. `400 INVALID_TEMPLATE` otherwise.
- `attributes` must be a plain JSON object.
- `config` is validated like on create (branding keys only) and **merged** into
  the stored config, so unrelated stored keys (`webhookUrl`, `webhookSecret`,
  …) survive.
- `name` trimmed, max 120 chars; `status` is `active` | `suspended`.

Response: `200 { tenant }`. Errors: `400 VALIDATION_FAILED` (empty patch →
`missing: ["templateId"]`), `400 INVALID_TEMPLATE`, `404 TENANT_NOT_FOUND`.

### GET /landing/:slug (public)

Renders the per-client RTL Arabic landing page (brand colors, logo, name,
contact info from the tenant config; invalid values fall back to defaults and
all tenant values are HTML-escaped) with the embedded widget. Only `active`
tenants are served. Response: `200` HTML. Errors: `404 TENANT_NOT_FOUND` for
unknown or suspended slugs.

### GET /api/tenants/:id/origins

Response: `{ tenantId, allowedOrigins }`.

### PUT /api/tenants/:id/origins

Body: `{ origins: ["https://example.com"] }`. Non-array input is normalised to `[]`.
Response: `{ tenant, allowedOrigins }`.

## Leads Admin (protected)

### GET /api/leads

Query: `tenantId`, `classification`, `status`, `from`, `to`, `search`.
`tenantId` scopes the result to one client; the response never includes other
tenants' leads. Without it the list is unscoped (legacy behaviour). Response:
`{ leads, count, filteredCount, analytics: { bySource, byDay, funnel, topLocations } }`.

### GET /api/leads/:row

### PATCH /api/leads/:row

Body: `{ status?, notes? }`. Response: `{ success, lead }`.

### PATCH /api/leads/:id/status

Enforces the lifecycle `new → contacted → qualified → won/lost` and runs handoff when the
lead reaches the tenant's handoff status. Body: `{ status }`. Legacy labels
(`New Lead`, `Interested`, `Meeting`) are still accepted and normalised.

Response: `{ success, lead, status, handoff }`. Errors:
`400 INVALID_STATUS`, `400 INVALID_STATUS_TRANSITION`, `404 LEAD_NOT_FOUND`.

### DELETE /api/leads/:row

Soft delete: sets `Status = "Deleted"`. Response: `{ success, lead }`.

## Handoff (protected)

### GET /api/tenants/:id/handoff

Response: `{ tenantId, handoff: { enabled, method, email, webhookUrl, onStatus } }`.

### PATCH /api/tenants/:id/handoff

Body: `{ enabled?, method?, email?, webhookUrl?, onStatus? }` (`method` is
`email | webhook | whatsapp`). Webhook URLs must be public HTTPS. Response:
`{ tenantId, handoff }`. See [handoff.md](./handoff.md).

## Follow-up (protected)

### GET /api/tenants/:id/followup

Response: `{ tenantId, followup: { enabled, sequence, quietHours, maxTouches } }`.

### PATCH /api/tenants/:id/followup

Body: `{ enabled?, sequence?, quietHours?, maxTouches? }`. Response:
`{ tenantId, followup }`. See [followup.md](./followup.md).

### GET | POST /api/cron/followups

Processes due follow-up jobs. Requires `Authorization: Bearer $CRON_SECRET` or
`x-cron-secret: $CRON_SECRET`. Optional `?limit=` (max 200). Response:
`{ ok, processed, sent, skipped, failed, rescheduled }`. Returns
`503 CRON_NOT_CONFIGURED` when the secret is missing.

## Analytics (protected)

All analytics endpoints accept `days` (`1..365`, default 30), `from`, `to`, and
`tenantId`. See [analytics.md](./analytics.md).

### GET /api/analytics (admin)

Legacy aggregate payload: bySource, byDay (7 days), funnel, topLocations.
Accepts `tenantId` like every analytics endpoint below, scoping the aggregates
to one client.

### GET /api/analytics/overview

Totals, byStatus, byClassification, bySource, zero-filled `byDay`, cumulative funnel,
and `topLocations`.

### GET /api/analytics/leads-by-day

`{ days, series: [{ date, count }] }`.

### GET /api/analytics/leads-by-source

`{ total, sources: [{ source, count, percentage }] }`, sorted by count.

### GET /api/analytics/conversion-funnel

`{ total, funnel: [{ stage, label, count, rate }] }`.

### GET /api/analytics/export

CSV attachment with UTF-8 BOM (500-lead cap). Accepts `status` and `classification` in
addition to the shared range parameters.

## Channels

### GET /api/channels

Public. Lists registered channels:

```json
{ "channels": [{ "channel": "telegram", "capabilities": { "quickReplies": true, "templates": false, "media": true, "maxTextLength": 4096 } }] }
```

### GET /api/tenants/:id/channels

Admin. Always includes `web`, plus every registered channel. Each entry:
`{ channel, exists, enabled, config, capabilities, configured, stats: { leads, messages } }`.
Secrets are masked as `********`.

### POST /api/tenants/:id/channels

Admin. Body: `{ channel, config, enabled }`. `201 { channel }`. Unknown channel or
tenant → `404`; `web` → `400`; already configured → `409`.

### PATCH /api/tenants/:id/channels/:channel

Admin. Body: `{ config?, enabled? }`. Masked secrets keep the stored value.
`200 { channel }`. Unconfigured → `404`.

### DELETE /api/tenants/:id/channels/:channel

Admin. `200 { deleted, channel }`. Unconfigured → `404`.

### POST /api/channels/:channel/test

Admin. Body: `{ tenantId, externalUserId, message? }`. Sends through the adapter.
Returns `{ success, skipped, messageId, error }`. An unconfigured or disabled
channel returns `200 { success: false, skipped: true, error: "<CHANNEL>_NOT_CONFIGURED" }`.

### POST /api/telegram/webhook[/:tenantId]

Verifies `x-telegram-bot-api-secret-token` (when configured), processes updates and
replies through the Bot API. Disabled channel → `200 { ok: true, skipped: "channel_disabled" }`;
bad secret → `401`; no config → `200 { ok: true, skipped: "channel_not_configured" }`.

### GET|POST /api/whatsapp/webhook[/:tenantId]

`GET` answers `hub.challenge` for a matching `hub.verify_token`. `POST` verifies the
optional `X-Hub-Signature-256` and processes messages. Same skip/error shapes as Telegram.

## Knowledge Base (protected)

Admin only. `tenantId` comes from the query/body and defaults to `demo`.
Full format rules: [knowledge-base.md](./knowledge-base.md) and [knowledge-base-pdf.md](./knowledge-base-pdf.md).

### POST /api/knowledge/upload

`multipart/form-data` with `file` (`.xlsx`/`.csv`/`.pdf`), optional `tenantId`, optional
`mapping` (JSON object or JSON string of canonical field → header).

- `201 { file, created: true, updated: false, columns, mapping, errors, preview, chunksCount? }`
- `200 { file, created: false, updated: true, ... }` for the same checksum
- `400 FILE_REQUIRED` / `INVALID_MAPPING`
- `413 TOO_LARGE` (over 10 MB; Vercel itself caps bodies at 4.5 MB)
- `415 UNSUPPORTED_TYPE`
- `422 INVALID_CONTENT` / `MACRO_NOT_ALLOWED` / `EMBEDDING_FAILED`
- `422 MAPPING_REQUIRED` with `columns`, `mapping`, `missing`, `errors`

### GET /api/knowledge/files?tenantId=…

`200 { files }`, newest first. File objects never include the stored bytes.
For PDF files, includes `chunksCount`, `embeddingModel`, `embeddingDimension`, `vectorIndexedAt`.

### GET /api/knowledge/files/:id?tenantId=…

`200 { file }` or `404 NOT_FOUND`.

### GET /api/knowledge/files/:id/preview?tenantId=…&limit=10

For Excel/CSV: `200 { file, rows, total }` with canonical row objects.
For PDF: `200 { file, rows, total }` with chunk objects (`content`, `chunkIndex`, `tokens`, `pageNumber`).
`limit` is capped at 50.

### DELETE /api/knowledge/files/:id?tenantId=…

`200 { deleted: true }` or `404 NOT_FOUND`.

### POST /api/knowledge/files/:id/reindex

Body: `{ tenantId?, mapping? }`. Re-parses the stored bytes and replaces rows/chunks.
For PDF: re-extracts text, re-chunks, re-embeds.
`200 { file, reindexed: true, columns, errors, preview, chunksCount? }`; `409 MISSING_SOURCE`;
`422 MAPPING_REQUIRED`; `502 EMBEDDING_FAILED`.

## Admin

### POST /api/admin/login

Body: `{ password }`. Response: `200 { ok }` + session cookie.

### POST /api/admin/logout

### POST /api/admin/backup

Creates ZIP backup of local data JSON files.

### POST /api/admin/restore

Body: `{ filePath }`.

## Error format

All errors: `{ "error": { "code": "...", "message": "..." } }`. Codes used by
the tenant/onboarding routes: `VALIDATION_FAILED` (with `missing` and/or
`invalid` field lists), `INVALID_TEMPLATE`, `SLUG_TAKEN`, `TENANT_NOT_FOUND` —
plus the shared `401` for missing admin authentication.
