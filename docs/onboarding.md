# Client Onboarding Runbook — Phase 7

End-to-end operator guide for onboarding a new client: create the client → set
branding → copy the embed snippet → register the client's origin → upload the
catalogue → connect a channel → verify. Everything below describes the shipped
behavior of the current deployment (Phase 7). API request/response shapes and
error codes are in [api.md](./api.md).

Prerequisites:

- Admin access to the dashboard (`/admin-login.html`) — all `/api/tenants*`
  routes require the admin session cookie (`401` otherwise).
- `DATABASE_URL` configured (Neon PostgreSQL). Without it the app runs on the
  in-memory fallback and client data is lost on restart.
- `APP_URL` set to the public base URL of the deployment; it is used to build
  the embed snippet returned by `POST /api/tenants`.

## 1. Create the client

Dashboard: **العملاء (Clients)** panel → fill the form → **إنشاء عميل**.
API: `POST /api/tenants` with:

```json
{
  "name": "Cairo Real Estate",
  "slug": "cairo-real-estate",
  "templateId": "realestate",
  "config": { "primaryColor": "#0EA5E9", "accentColor": "#F97316" },
  "allowedOrigins": ["https://client-site.example"],
  "status": "active"
}
```

- `name` is required (trimmed, max 120 chars). `slug`, `templateId`, `config`,
  `allowedOrigins` and `status` are optional.
- `slug` is optional. When omitted it is derived from the name (lowercase,
  dash-separated, max 60 chars, `"client"` fallback for non-Latin names). If
  the derived slug is taken, the server picks the first free `base-2`,
  `base-3`, … variant. An explicitly supplied slug that is taken answers
  `409 SLUG_TAKEN`.
- `templateId` must be a registered industry template (default `realestate`);
  unknown ids answer `400 INVALID_TEMPLATE` with the `available` list.
- New clients are created with `subscription: "trial"`, empty `attributes`,
  and handoff/follow-up disabled.
- Response: `201 { tenant, embedCode }` — `embedCode` is the ready-to-paste
  snippet built from `APP_URL` and the final slug.
- Errors: `400 VALIDATION_FAILED` (with `missing` / `invalid` field lists),
  `400 INVALID_TEMPLATE`, `409 SLUG_TAKEN`, `401` unauthenticated.

## 2. Set branding (white-label)

Branding lives in the tenant `config` object under six allowlisted keys:
`primaryColor`, `accentColor`, `greeting`, `logo`, `phone`, `email`.

Dashboard: click **تعديل** on the client row and edit the fields (slug and
template are immutable in edit mode). API: `PATCH /api/tenants/:id`:

```json
{
  "name": "Cairo Real Estate",
  "status": "active",
  "config": {
    "primaryColor": "#0EA5E9",
    "accentColor": "#F97316",
    "greeting": "أهلاً بيك في القاهرة للعقارات",
    "logo": "https://cdn.client-site.example/logo.svg",
    "phone": "+20 100 000 0000",
    "email": "sales@client-site.example"
  }
}
```

Validation rules:

- Colors must be `#rgb` or `#rrggbb` hex (whitespace trimmed).
- `logo` must be an empty string or an absolute `http(s)://` URL.
- `greeting` max 300 chars, `phone` max 40, `email` max 120.
- Unknown config keys are rejected (`400 VALIDATION_FAILED` with the offending
  key names) — they are never silently stored.
- The patch is **merged** into the stored config: unrelated stored keys
  (`webhookUrl`, `webhookSecret`, …) survive a branding-only update.

`PATCH /api/tenants/:id` also accepts `templateId` (switching industry template;
`400 INVALID_TEMPLATE` for unknown ids) and `attributes` (free-form JSON object).
Suspend/reactivate a client by sending `status: "suspended" | "active"` (from
the dashboard: **تعليق** / **تفعيل**). Only `active` tenants are served by the
public widget and landing routes. Errors: `400 VALIDATION_FAILED`,
`400 INVALID_TEMPLATE`, `404 TENANT_NOT_FOUND`.

## 3. Copy the embed snippet

The create response contains `embedCode`; the dashboard shows it next to every
client with a copy button. The snippet carries no brand attributes — the widget
reads branding from the server at runtime, so the snippet never goes stale:

```html
<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="cairo-real-estate"></script>
```

Paste it into the client's site (any page, before `</body>`). Optional
`data-*` overrides on the script tag win over the server values:
`data-primary-color`, `data-accent-color`, `data-greeting`, `data-name`,
`data-position` (`bottom-right` | `bottom-left`), `data-auto-open`.

## 4. Register the client's origin

CORS allows localhost, `APP_URL` and `ALLOWED_ORIGINS`, plus any origin listed
in an **active** tenant's `allowed_origins` (checked in the database, cached for
30 s; the cache is cleared on every origins update).

Dashboard: the **Origins** textarea in the client form (one per line). API:

```
PUT /api/tenants/:id/origins
{ "origins": ["https://client-site.example"] }
```

- Only absolute `http(s)://` origins are accepted (max 255 chars each); anything
  else answers `400 VALIDATION_FAILED` naming the offending entry. Non-array
  input is normalised to `[]`.
- Response: `{ tenant, allowedOrigins }`. Read the current list with
  `GET /api/tenants/:id/origins`.

> **Important:** if the client site's origin is **not** registered,
> `GET /api/widget/:clientId` is blocked by CORS from that origin, so the widget
> keeps its built-in defaults (title "YS AI Solutions", primary `#14b8a6`,
> accent `#f59e0b`) instead of the client's branding. Register the origin
> before verifying the embedded widget.

## 5. Upload the catalogue

Upload the client's knowledge base so the bot answers from real rows:

```
POST /api/knowledge/upload   # multipart/form-data, admin
file: catalogue.xlsx|csv|pdf   tenantId: <client id>   mapping: optional JSON
```

Accepted formats, limits, mapping and re-index rules: see
[knowledge-base.md](./knowledge-base.md) and
[knowledge-base-pdf.md](./knowledge-base-pdf.md). Uploads are scoped to the
tenant; cross-tenant file ids return `404`.

## 6. Connect a channel

Besides the web widget, each client can run the same qualification flow on
Telegram or WhatsApp:

```
POST /api/tenants/:id/channels   # { channel: "telegram", config: { botToken, webhookSecret }, enabled: true }
POST /api/tenants/:id/channels   # { channel: "whatsapp", config: { accessToken, phoneNumberId, ... }, enabled: true }
```

Then register the webhook URL with the provider
(`https://<app>/api/telegram/webhook/<tenantId>` /
`https://<app>/api/whatsapp/webhook/<tenantId>`) and send a test message with
`POST /api/channels/:channel/test`. Setup details:
[channels/telegram.md](./channels/telegram.md) and
[channels/whatsapp.md](./channels/whatsapp.md). Manage/verify with
`GET /api/tenants/:id/channels` (secrets masked as `********`).

## 7. Verify the client end-to-end

1. Widget config: `GET /api/widget/<slug>` → `200` with the client's `name`,
   `primaryColor`, `accentColor`, `greeting`, `logo`, `phone`, `email`,
   `templateId`, `quickReplies` — and never secrets (`webhookSecret`,
   `webhookUrl`, …). Unknown/inactive client → `404 TENANT_NOT_FOUND`.
2. Landing page: `GET /landing/<slug>` → `200` RTL Arabic landing page rendered
   with the client's name, brand colors (invalid colors/logos fall back to
   defaults, all values HTML-escaped) and the embedded widget. Unknown or
   suspended slug → `404 TENANT_NOT_FOUND`.
3. On the client site: the widget loads with the brand colors/title/logo (only
   if the origin was registered in step 4) and a test chat creates a lead via
   `POST /api/widget/lead`.
4. Scoped reporting: `GET /api/leads?tenantId=<id>` returns only that client's
   leads (the response never mixes tenants); `GET /api/analytics?tenantId=<id>`
   and all `GET /api/analytics/*` endpoints accept the same `tenantId` filter
   (`days`, `from`, `to` still apply). The dashboard's client scope selectors
   use exactly these parameters.

## Operational metrics

Phase 7 emits low-cardinality custom metrics via `@vercel/functions`
`metric()` (fire-and-forget, never awaited; tags never contain tenant ids):

| Metric | Tags | Emitted by |
|---|---|---|
| `tenants.mutation` / `tenants.mutation.duration_ms` | `operation` (`create` \| `update`), `outcome` (`success` \| `error`) | `POST` / `PATCH /api/tenants/:id` |
| `leads.list` / `leads.list.duration_ms` | `outcome`, `scope` (`tenant` \| `all`) | `GET /api/leads` |
| `analytics.view` / `analytics.view.duration_ms` | `outcome`, `scope` (`tenant` \| `all`) | `GET /api/analytics` |
| `landing.view` / `landing.duration_ms` | `outcome` | `GET /landing/:slug` |

`scope` records only whether a `tenantId` was requested — never the id itself.
