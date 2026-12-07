# Phase 7 — Client Onboarding & White-Label Branding Design

> **For agentic workers:** After this design is approved, use superpowers:writing-plans to produce the implementation plan, then superpowers:executing-plans (or subagent-driven-development) to implement it.

**Goal:** Turn YS AI Solutions from a single-tenant demo you configure by hand into a product you can sell: onboard a client from the admin dashboard in under a minute, and have that client's brand (colors, logo, greeting, name) actually render on their site.

**Architecture:** One new admin API creates and edits tenants (`POST /api/tenants`, extended `PATCH /api/tenants/:id`). The existing public `GET /api/widget/:clientId` becomes the runtime branding source for the embeddable widget: the widget fetches it on load and applies the tenant's palette, logo, name and quick replies (the tenant's greeting already reaches the user through the chat reply). A new server-rendered `GET /landing/:slug` serves a per-client landing page from tenant config. The admin dashboard gains a global client-scope selector that scopes the leads list, analytics and CSV export.

**Tech Stack:** Node.js ESM, Express 5, PostgreSQL/Neon + `pg`, vanilla-JS admin dashboard and widget, Vitest.

## Context — what exists today and why it blocks selling

Verified against the codebase at commit `ecf0883`:

| Gap | Evidence |
| --- | --- |
| No way to create a client without SQL | `createTenant()` exists in `lib/db-service.js:860` and `lib/tenant.js:67`, but `src/server.js` has **no `POST /api/tenants` route**. `GET`/`PATCH /api/tenants/:id` exist; creation does not. |
| Tenant branding is stored but never reaches the client | `tenants.config` already stores `primaryColor`, `accentColor`, `greeting`, `logo` (`lib/tenant-defaults.js:7`). `GET /api/widget/:clientId` (`api/widget.js:19`) already returns them. But `public/widget/embed.js` **never calls that endpoint** — it reads only `data-*` script attributes (`embed.js:406-415`), so every client renders the default teal/amber palette and the hardcoded "YS AI Solutions" title. |
| The landing page is a demo | `public/templates/landing.html:14` hardcodes `data-bot-id="demo"`. |
| The admin dashboard is not tenant-scoped | `src/server.js:200-231` destructures `classification, status, from, to, search` from the query and **ignores `tenantId`**, then calls `getLeads()` with no filters, so every client's leads are mixed in one table. The dashboard's tenant `<select>` only drives settings/channels/knowledge (`public/admin.js:485-575`). |
| DB/memory parity hazard on branding edits | `updateTenant` in `lib/db-service.js` **replaces** the whole `config` JSONB, while `lib/memory-store.js:147` **merges** it. A partial branding PATCH would silently wipe `webhookUrl`/`webhookSecret` in production but not in tests. |

## Goals / non-goals / anti-goals

- **Goals**
  - `POST /api/tenants` (admin-only) creates a client with name, slug, industry template, brand colors, logo, contact details, allowed origins.
  - The embeddable widget renders the tenant's brand at runtime; one copy-paste snippet per client, no hand-editing HTML per client.
  - A per-client landing page at `/landing/:slug`, rendered from tenant config + `attributes`.
  - The admin dashboard can scope leads, analytics and CSV export to one client or show all.
  - Admin UI to create a client, edit branding, copy the embed snippet, suspend/activate a client.
  - 40+ new tests; docs; deploy; production verification.
- **Non-goals**
  - Per-tenant custom conversation flows (Phase 8 candidate — currently out of scope).
  - Subscription plans, quotas and billing (Phase 9 candidate).
  - Client self-service accounts / multi-user roles; the dashboard stays operator-only.
  - Hosting client logos as files (logos are external URLs).
  - Automatic logo fetching, resizing or storage.
- **Anti-goals**
  - Never expose one tenant's data to another tenant's scope.
  - Never destroy tenant config on a partial edit.
  - Never make the widget dependent on a successful config fetch (it must still work if the network or CORS blocks it).
  - No TODO stubs, no placeholder copy in the landing page, no mock data in production paths.

## Approaches considered

1. **Server-driven branding at runtime + dashboard-managed clients (CHOSEN)** — widget fetches `/api/widget/:clientId` and applies the tenant's palette/logo/name; dashboard owns client records and hands out one stable snippet per client.
   *Pros:* one snippet works for every client; changing branding in the dashboard updates live sites without touching client code; reuses an endpoint that already exists; no new dependencies; no client-side state to keep in sync.
   *Cons:* one extra GET per widget load; brief default-palette flash before the fetch resolves (mitigated: fetch starts before the panel opens, and the panel is opened by a human click, so it is normally invisible).
2. **Static per-client embed snippets with hardcoded brand values** — the dashboard renders a snippet containing the exact colors and the client pastes it.
   *Pros:* zero runtime fetch, no flash, no CORS dependency.
   *Cons:* branding changes require re-pasting the snippet on every client site; operators will forget; drift between snippet and dashboard is invisible. Rejected as the primary mechanism.
3. **Client-side brand overrides through URL parameters** (`?brand=...` on the embed URL).
   *Pros:* no server changes.
   *Cons:* untrusted, unvalidated, trivially spoofable, and it does not solve client creation at all. Rejected.

Approach 1 is chosen; approach 2 survives as a *fallback* inside it (explicit `data-*` attributes still win, so existing snippets keep working).

## Design

### 1. Tenant creation API

`POST /api/tenants` — admin session required, rate-limited like the other tenant routes.

Request body:

```jsonc
{
  "name": "Cairo Dental Clinic",              // required, 1..120 chars
  "slug": "cairo-dental",                      // optional; derived from name when omitted
  "templateId": "clinic",                      // optional; default "realestate"
  "config": {                                  // optional; every field optional
    "primaryColor": "#0EA5E9",                 // #rgb | #rrggbb
    "accentColor": "#F97316",
    "greeting": "أهلاً بيك! معاك مساعد العيادة.",
    "logo": "https://cdn.example.com/logo.svg",
    "phone": "01001234567",
    "email": "info@example.com"
  },
  "allowedOrigins": ["https://example.com"],   // optional
  "status": "active"                           // optional: "active" | "suspended"
}
```

Responses:

- `201 { tenant, embedCode }` — `embedCode` is the exact snippet to hand the client.
- `400 VALIDATION_FAILED` with `missing` — name missing/blank, bad hex color, bad logo URL, bad origin URL, unknown template id (`INVALID_TEMPLATE` carries `available`).
- `409 SLUG_TAKEN` — explicit slug already used. Auto-generated slugs never conflict: the API derives `slug`, then appends `-2`, `-3`, … until free.

Slug derivation: lowercase, Arabic and punctuation stripped, spaces → `-`, non-`[a-z0-9-]` removed, collapsed dashes, truncated to 60 chars, fallback `client` when nothing survives (pure-Arabic name).

**Conflict semantics.** `lib/db-service.js` `createTenant` uses `ON CONFLICT DO NOTHING` and then re-selects by slug, so a colliding insert silently returns the *existing* tenant. `tenants.slug` is `TEXT NOT NULL UNIQUE` (`lib/schema.sql:8`), so the collision is a real constraint, not a soft one. The API therefore checks slug availability before insert and returns `409` rather than handing back someone else's tenant.

**Default values.** `status: "active"`, `subscription: "trial"`, `templateId: "realestate"`, industry derived from the template (`template.industry`), `attributes: {}`, `allowedOrigins: []`, `handoffEnabled: false`, `followupEnabled: false`. New tenants get `config` merged over `DEFAULT_TENANT_CONFIG` so `webhookUrl`/`webhookSecret` keys exist and are empty.

**Creation parity fix.** `lib/memory-store.js:111` merges `DEFAULT_TENANT_CONFIG` into the new tenant's config, but `lib/db-service.js:874` writes `JSON.stringify(tenant.config || {})` verbatim — so a PostgreSQL tenant created without an explicit `webhookUrl` has no such key at all, while a memory-store tenant has `webhookUrl: ""`. The two layers must agree. `db-service.createTenant` merges over `DEFAULT_TENANT_CONFIG` too, and the API passes the merged config as well (belt and braces). Covered by a test that creates a tenant with branding only and asserts the stored config carries the same key set in both layers.

### 2. Tenant edit API (branding)

`PATCH /api/tenants/:id` is extended. Today it accepts only `templateId` and `attributes` (`src/server.js:325-352`); it gains:

- `name` (string, 1..120)
- `status` (`"active" | "suspended"`)
- `config` (object) — **branding only**: `primaryColor`, `accentColor`, `greeting`, `logo`, `phone`, `email`. Unknown config keys are rejected with `400 VALIDATION_FAILED` so a typo cannot silently write junk into the JSONB.
- `subscription` stays untouched in this phase.

**Merge-before-write (required).** The API reads the current tenant, merges the incoming branding fields over `tenant.config`, and sends the **complete** merged config to `updateTenant`. This keeps PostgreSQL (replace) and the in-memory store (merge) in agreement and prevents a color edit from wiping `webhookUrl`/`webhookSecret`.

**Storage-layer parity fix.** The mismatch itself is fixed at the source rather than only worked around: `lib/db-service.js` `updateTenant` merges `patch.config` into the stored config instead of replacing the whole JSONB, matching `lib/memory-store.js:147`. The API still sends the merged config (belt and braces), but the storage layer is then correct for any future caller. Both layers must produce identical results for a partial config patch — covered by a test asserting that a stored `webhookSecret` survives a colour-only edit in **both** the memory store and the SQL path.

Validation rules: `primaryColor`/`accentColor` must match `^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`; `logo` must be an absolute `http(s)` URL or empty; `greeting` ≤ 300 chars; `phone` ≤ 40 chars; `email` ≤ 120 chars.

`suspended` is the supported "off" switch for a client: `getTenantConfig` already returns `null` for non-active tenants, so the widget config endpoint 404s and the public widget stops serving that client. There is **no delete endpoint** in this phase — `leads.tenant_id` cascades on delete, and silently destroying a client's pipeline is not an operator action we want behind one button.

### 3. Runtime branding in the embeddable widget

`public/widget/embed.js` gains an asynchronous config fetch:

1. On widget creation, start `GET {baseUrl}/api/widget/{clientId}` immediately (before the user opens the panel).
2. On success, apply:
   - `primaryColor` → `--w-primary` on the host element (the widget already writes these two custom properties at creation, `embed.js:213-214`, so this is an overwrite with the same mechanism).
   - `accentColor` → `--w-accent`.
   - `name` → the panel title.
   - `logo` → a header `<img>` next to the title, hidden when absent and hidden again if the image fails to load (`onerror`).
   - `quickReplies` → the quick-reply chips, so they are visible the moment the panel opens. The chat response also returns `quickReplies` and the widget already re-renders them from that response (`embed.js:296-297`), so the server value stays authoritative; the config fetch only removes the wait.
3. On failure (network error, CORS rejection, 404, non-JSON) → **silently fall back** to the current behaviour: `data-*` attributes, then built-in defaults. The widget must never show an error to the end user because a config fetch failed.

**The greeting is not applied client-side.** The widget opens the conversation by sending "مرحبا" (`embed.js:315`), and `/api/chat` resolves the tenant and returns `tenantConfig.greeting` as the first bot reply (`api/chat.js:39-40` → `lib/ai/mock-adapter.js:18-20`). The greeting therefore already arrives through the chat channel; painting it into the widget as well would duplicate it. The one thing that changes is the **title**: today `wire()` sets the title to the `data-greeting` value when present, falling back to "YS AI Solutions" (`embed.js:325`) — a greeting is a poor title. The new precedence is:

**`data-name` → server `name` → `data-greeting` → "YS AI Solutions"**

so a tenant gets its own name in the header, while every existing snippet keeps exactly the title it has today. A new `data-name` attribute is added to the supported attribute set; `getEmbedCode()` gains an optional `name` option that emits it.

**Precedence:** explicit `data-primary-color` / `data-accent-color` / `data-name` attributes **win** over the server response; the server fills the gaps; built-in defaults fill the rest. Rationale: existing installed snippets keep their exact appearance, while the dashboard-generated snippet contains **no** brand attributes, so for those the dashboard is the single source of truth and a brand change reaches live sites on the next page load.

**CORS.** The config fetch is a cross-origin request from the client's page to `https://ys-ai-solutions.vercel.app/api/widget/{clientId}`, so it is subject to exactly the same CORS rules as the widget's existing `/api/chat` and `/api/widget/lead` calls (`isOriginAllowedAsync` → tenant `allowed_origins`). A client whose origin is not registered gets a blocked request and the widget falls back to its defaults — which is why the fetch failure path must be silent and non-fatal.

**What the endpoint may expose.** `getTenantConfig()` (`lib/db-service.js:999`) returns the full tenant config **including `webhookSecret`**. `api/widget.js` `widgetConfigHandler` already narrows this to an explicit allowlist of public fields. The Phase 7 widget payload reuses that same allowlist and adds only public branding fields (`name`, `logo`, `greeting`, `primaryColor`, `accentColor`, `quickReplies`). `webhookSecret`, `webhookUrl`, `googleSheetId` and any channel credentials must never appear in a public response — the allowlist stays the single place that decides this.

The dashboard-generated snippet is therefore minimal:

```html
<script src="https://ys-ai-solutions.vercel.app/widget/embed.js" data-bot-id="cairo-dental"></script>
```

`data-bot-id` carries the tenant **slug**, not the row id. `getTenantByClientId` resolves either (`WHERE id = $1 OR slug = $1`, `lib/db-service.js:844`) and the slug is stable — `PATCH /api/tenants/:id` does not accept slug changes in this phase — so the snippet stays valid forever, and it is readable enough to show a client. Leads are still stored against the resolved `tenantConfig.tenantId` (the row id), so scoping is by id regardless of which form the client id took.

The widget header logo is rendered inside the Shadow DOM, so the *client's* page CSP governs that image; the landing page we serve is governed by ours.

`getEmbedCode()` in `embed.js` keeps its current signature and output (there is an existing test asserting `data-primary-color` appears in it) — it remains the escape hatch for a client who wants hardcoded values.

### 4. Per-client landing page

`GET /landing/:slug` — public, no auth. Renders an HTML page from tenant config:

- Brand name, logo, colors (`primaryColor`/`accentColor` as CSS custom properties).
- Headline / sub-headline / feature bullets from `tenant.attributes.landing` (`{ headline, subheadline, features: string[] }`). When the tenant has not set them, defaults come from a small **per-industry copy map** covering the six template ids (`realestate`, `clinic`, `restaurant`, `beauty`, `education`, `gym`), with the tenant's name interpolated — e.g. for `clinic`: headline "احجز موعدك في {name}", sub-headline "اسأل عن التخصص والميعاد المناسب، والفريق هيأكد معاك.", features derived from the template's own question domains ("التخصص أو الخدمة اللي محتاجها" / "ميعادك المفضل" / "أقرب فرع"). An unknown template id falls back to the `realestate` map. **No lorem ipsum, no "coming soon", no fake property cards** — the demo page's `—` placeholder cards are not carried over. The copy map is written content, not mock data: it is the product's own marketing copy per industry.
- Contact block from `config.phone` / `config.email`.
- The widget embedded with `data-bot-id="<tenant slug>"` and the tenant's colors, so the page and the floating widget look identical.
- Tenant inactive/unknown → `404` with the standard JSON error shape.

CSP: the page must be renderable under the project's `script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` policy — the widget `<script src>` is external and same-origin, so no inline script is needed. `img-src` is widened from `'self' data:` to `'self' data: https:` in **both** `lib/security.js` and `vercel.json` so tenant logos from a CDN render. Images are passive content and `X-Content-Type-Options: nosniff` stays on.

`vercel.json` gains a route `{ "src": "/landing/(.*)", "dest": "src/server.js" }` with the standard security headers, placed before the catch-all static route.

In Express, the `GET /landing/:slug` handler is registered with the other routes near the top of `src/server.js` — **before** `app.use(express.static(publicDir))` (`src/server.js:572`) — otherwise the static middleware would swallow the path first.

The existing `public/templates/landing.html` demo page stays as-is (it is a static template shipped to clients as a starting point) but gains a note pointing to `/landing/:slug`.

### 5. Tenant-scoped admin views

**API.** `GET /api/leads` gains `tenantId` support:

- The query string is parsed for `tenantId`.
- `tenantId` is passed to `getLeads({ tenantId })`. The storage layer already supports this — `lib/db-service.js:93` adds `tenant_id = $n` to the SQL and `lib/memory-store.js:205` filters `row.tenant_id === tenantId` — so no storage change is needed; only the route changes. The result is filtered again in JavaScript on `lead.tenantId` — belt and braces, and it keeps the existing JS-side filtering tests valid because the mocked `getLeads` ignores its arguments.
- Leads without a tenant (legacy rows) are included when `tenantId` is absent and excluded when it is present.
- `GET /api/analytics` also accepts `tenantId` and forwards it to `getLeads`. The newer analytics endpoints (`/api/analytics/overview`, `/leads-by-day`, `/leads-by-source`, `/conversion-funnel`, `/export`) already accept `tenantId` via `analyticsRange()` (`src/server.js:244-255`) — they just never receive it from the dashboard.

**UI.** A new **global scope selector** ("عرض بيانات العميل") with `""` = all clients plus one option per tenant. It drives the leads list, the analytics panel and the CSV export.

Concretely, `state.scopeTenantId` (a new field on the `state` object in `public/admin.js:1`) is the single source of truth. The selector is rendered in **two** places so it is visible where it is used — in the analytics panel head next to the days selector (`public/admin.html:168-175`) and in the leads filter row (`public/admin.html:309-329`) — and both `<select>` elements are kept in sync from `state.scopeTenantId`. Changing either one updates the state and reloads leads + analytics + export parameters. (A single selector at the very top of the page would be scrolled out of view exactly where leads are filtered.)

`loadLeads()` (`public/admin.js:146`) adds `tenantId` to the existing `URLSearchParams` when a scope is selected; `loadAnalytics()` (`public/admin.js:846`) adds it to the `/api/analytics/overview` query and to the other analytics calls; the CSV export link gains it as well. The existing settings-panel selector ("العميل", `ysa-tenant-select`) keeps its current meaning — the tenant whose channels/knowledge/AI-usage are being configured — and the two are labelled distinctly so they are not confused. The leads table gains a **client column** so mixed results stay readable; the client name is resolved from `state.tenants` by `lead.tenantId`, and shows "—" for legacy rows with no tenant.

### 6. Admin UI — Clients panel

New panel **"العملاء"** in `public/admin.html` (between analytics and settings):

- **Table**: name, slug, template, status badge, brand swatches (primary/accent), scope button ("عرض"), embed-code copy button, branding edit button, suspend/activate button.
- **Add-client form**: name, slug (optional), template select, primary colour, accent colour, logo URL, phone, email, allowed origins (one per line). Submit → `POST /api/tenants`; on success the new client is selected, its embed snippet is shown and copied to the clipboard.
- **Branding editor**: opens for the chosen client; fields as in the add form plus greeting; saves via `PATCH /api/tenants/:id`.
- **Embed snippet panel**: shows the exact `<script src=… data-bot-id=…>` line for the selected client with a copy button.

Copy-to-clipboard uses `navigator.clipboard.writeText` with a `document.execCommand("copy")` fallback, and reports "تم النسخ ✅" / a failure message in the status line.

All UI strings are simple MSA Arabic. The dashboard's existing escaping helper (`escapeHtml`) is reused for every value interpolated into HTML — tenant names, slugs and logos are operator-entered and must never be injected raw.

### 7. Tests

New files:

- `tests/tenant-onboarding.test.js` — `POST /api/tenants` happy path (201, tenant fields, embed snippet contains the slug), slug auto-derivation from an Arabic name, slug collision → 409, invalid colour / logo / origin / template → 400, unauthenticated → 401, `PATCH` branding merge (other config keys survive), `PATCH` rejects unknown config keys, `PATCH` of an unknown tenant → 404, suspend → widget config 404.
- `tests/widget-branding.test.js` — runtime config application (colours, title, logo, quick replies), fetch failure → defaults preserved, `data-*` attribute precedence over the server response, `GET /api/widget/:clientId` payload shape.
- `tests/admin-clients.test.js` — the dashboard HTML contains the clients panel, the scope selector and the required element ids; the admin JS contains the create/branding/scope wiring.
- `tests/tenant-landing.test.js` — `/landing/:slug` renders tenant name, colours, headline and the widget snippet; unknown slug → 404; inactive tenant → 404. (Named `tenant-landing` because `tests/landing-page.test.js` already exists and covers the static `/templates/landing.html`.)

Extended:

- `tests/helpers/load-embed.js` — allow injecting a `fetch` stub so the widget's config fetch can be exercised in the VM sandbox.
- `tests/knowledge-api.test.js`, `tests/admin-dashboard.test.js` — unchanged behaviour must still hold.

### 8. Documentation

- New `docs/onboarding.md` — the operator runbook: create a client, set branding, hand over the snippet, register the client's origin, upload the catalogue, connect a channel, verify.
- `docs/api.md` — `POST /api/tenants`, the extended `PATCH /api/tenants/:id`, `tenantId` on `GET /api/leads` and `GET /api/analytics`, `GET /landing/:slug`.
- `README.md` — Phase 7 section; the features list gains client onboarding and white-label branding.
- No new environment variables.

## Constraints

- All 597 existing tests must keep passing; extend, never replace.
- PostgreSQL and the in-memory store must behave identically for every new code path.
- No new runtime dependencies.
- Code, comments, commits and docs in English. Bot replies in Egyptian Arabic; dashboard UI in simple MSA Arabic.
- Every new read/write is scoped by `tenant_id`; cross-tenant leakage is a release blocker.
- Vercel's 4.5 MB request-body cap is unchanged (no upload involved in this phase).

## What's left to the builder

Implement in this order, one commit per task, full suite green before each commit:

1. `lib/tenant-onboarding.js` — pure helpers: slug derivation, colour/logo/origin validation, branding merge, embed-snippet builder, landing-page HTML renderer.
2. `POST /api/tenants` + extended `PATCH /api/tenants/:id` in `src/server.js`, with the merge-before-write rule.
3. `GET /landing/:slug` route + `vercel.json` route + `img-src` widening in `lib/security.js` and `vercel.json`.
4. `public/widget/embed.js` runtime branding fetch with precedence and silent fallback.
5. `GET /api/leads` / `GET /api/analytics` `tenantId` support.
6. Admin dashboard: global scope selector, client column, Clients panel (list, create, branding edit, embed snippet copy, suspend/activate).
7. Tests as listed in §7.
8. Docs as listed in §8.
9. Verify: full suite, migration check, commit, push `main`, `vercel --prod --yes`, then verify `/health`, unauthenticated `/api/tenants` → 401 and `/landing/<slug>` → 200 on production.
