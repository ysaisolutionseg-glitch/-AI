# Dalil Platform Upgrade — Admin Re-engineering, Client Portal, Smart Multi-Model AI Layer

Design doc · 2026-12-20 · Branch: `feat/dalil-platform-upgrade` (from main `7b23caa`)
Owner-approved roadmap direction in conversation on 2026-12-19/20.

## 1. Intent and Why

Dalil is being built as a **platform foundation** ("القاعدة"), not a single-purpose chatbot. Real
estate in Egypt is the first vertical; restaurants, clinics, developers, and any business needing a
sales-oriented assistant come later as vertical updates on the same base. Two forces drive this
upgrade:

1. **The owner cannot run the business from the current dashboard.** It is one flat admin screen
   that mixes system administration with per-client data, is not visually aligned with the new
   brand, and gives no answer to "how much is each client consuming and costing me?".
2. **Clients have no place to see their own value.** The system collects leads, transcripts and
   scores for a tenant, but the tenant cannot log in anywhere. A subscribed client (there is one
   already) must see their own data, in their own company identity, in a premium interface that
   makes the system's worth obvious.

On top of this foundation, the deterministic conversation engine (currently at 98.8% eval pass
rate) gains an **LLM layer wrapped in strict rules**: natural Egyptian-Arabic conversation that can
only speak from the tenant's knowledge and catalogue, never invents facts, refuses off-topic
requests, and feeds every question it could not answer back into a learning loop. Models come from
a **platform-owned pool** (NVIDIA first — owner has keys — then Google, DeepSeek, others), routed by
purpose with automatic failover, at zero budget to start.

**Positioning decision (owner):** the LLM is the last layer of an already-working system. The
rule-based engine remains the authority for flow, extraction and scoring; the LLM adds natural
language understanding and phrasing inside those rails. "A model inside a system with strict
rules", not a model with a prompt.

## 2. Goals, Non-Goals, Anti-Goals

**Goals**

- G1. Two clearly separated surfaces: **System Admin** (platform owner) and **Client Portal**
  (tenant owner), each with its own authentication, its own navigation, and its own visual frame.
- G2. System admin sees, in one strong and clear dashboard: clients and their accounts, monthly
  per-client consumption (tokens / messages / estimated cost), the AI model pool with health, and
  system health.
- G3. Adding an AI model requires the owner to enter a **name + API key only**; provider family,
  base URL, model discovery, and limits are automated from presets (NVIDIA preset first).
- G4. Model failures never break the chat: continuous health checks, automatic skip of failing
  models, automatic failover down the chain, and automatic recovery probes.
- G5. Client portal shows only that tenant's data, wrapped in the tenant's company identity
  (logo + colors already stored in `tenants.config`), with a value story: leads, scores,
  conversations, funnel analytics, and how the assistant performed.
- G6. The LLM layer obeys strict rules: Egyptian dialect (or the client's detectable dialect),
  answers only from tenant knowledge/catalogue, never invents prices/units/dates, politely refuses
  off-topic work (e.g. "اعملي موقع"), and asks/learns when it does not know.
- G7. **In-portal notifications only** for the client (owner decision 2026-12-20): a Hot lead (and
  handoff / knowledge-gap events) appears as a notification on the client's portal page. No
  WhatsApp/email push in this upgrade.
- G8. Learning loop: questions the assistant could not answer become "knowledge gaps"; closing a
  gap adds real knowledge and grows the eval suite, so every new client starts with a stronger
  system.

**Non-goals (this upgrade)**

- N1. Client self-registration, magic links, or OAuth login (admin creates accounts; upgrade path
  documented).
- N2. WhatsApp/email/SMS notification delivery (in-portal only; the notification record keeps a
  `channel` field so delivery can be added later without schema change).
- N3. Per-tenant BYO API keys or per-tenant model selection (platform-owned pool; per-tenant
  priority tiers are a later premium feature).
- N4. New verticals (restaurant/clinic packs) — only the vertical-neutral foundation they will
  stand on.
- N5. A new frontend framework. Both surfaces stay server-rendered static pages + vanilla JS
  (classic scripts, no bundler) exactly like the current admin/dashboard pages.

**Anti-goals (failure even if it works)**

- A1. Any portal page or API that can read another tenant's data (tenant binding from session only,
  never from client input).
- A2. The LLM producing a price, unit id, availability or date that did not come from tenant data.
- A3. Regressing the existing deterministic qualification flow or its 1508-test suite.
- A4. Keys, tokens or secrets appearing in logs, transcripts, or API responses.

## 3. Constraints

- Zero-budget AI to start: NVIDIA (owner has keys) as the first provider; free/cheap providers as
  fallback; paid later. The cost-control **limits** exist in config (`LLM_MAX_TOKENS_PER_TENANT_PER_DAY`,
  `LLM_MAX_MESSAGES_PER_TENANT_PER_DAY`, lib/config.js:65-66) but are not enforced on any call path
  today; wiring that enforcement is part of Phase 4 (§5.5).
- Existing stack unchanged: Express server (`src/server.js`), Neon PostgreSQL, Vercel functions,
  classic-script frontend, Vitest. No new paid services, no bundler, no frontend framework.
- Migrations are append-only versions in `lib/migrate.js` + mirrored `lib/schema.sql`
  (currently v1–v4; this upgrade appends v5+).
- Code/comments/docs/commits in English; user-facing strings in Egyptian Arabic (bot copy in
  `lib/templates/index.js` / server modules; dashboard strings need ar/en keys in
  `public/platform-i18n.js` when added).
- Existing admin auth is a single shared `ADMIN_PASSWORD` with an HMAC-signed cookie
  (`__Host-ys_ai_admin`, `lib/admin.js`). The admin surface keeps working as-is for the platform
  owner; the client portal gets its own credential model (§5.1).
- Tenant branding fields already exist in `tenants.config` jsonb: `primaryColor`, `accentColor`,
  `logo`, `phone`, `email` (lib/schema.sql:291) — the portal reuses them, nothing new to store for
  v1 identity.
- LLM usage **infrastructure** exists — the `llm_usage` table (migration, lib/migrate.js:211-221),
  `recordLLMUsage()` with a `by_provider` breakdown (`lib/llm/cost-tracking.js`) and the admin
  endpoint `GET /api/llm/usage` — but nothing in the live call path records usage (the provider
  call never reads the response's `usage` field, lib/ai/provider-registry.js:468-550), so a fresh
  deployment's table is empty. **This upgrade wires collection and enforcement into the call
  paths (Phase 4)**; Phase 3's UI reads what is collected.
- Multi-industry templates already exist in `lib/templates/index.js` (real-estate, clinic,
  restaurant, beauty, education, gym); the per-industry LLM scope lives in
  `buildLLMSystemPrompt()` (`lib/llm/hybrid-engine.js:101-130`) — vertical-neutrality continues
  from here.

## 4. Approaches Considered

**Auth for the client portal**

- (a) Admin-created username/password per tenant, separate `tenant_users` table and separate
  session cookie namespace. *Trade-off:* we build and own password storage, reset and lockout —
  but zero external services, works offline of email deliverability, and matches how the owner
  onboards clients today (he already onboards tenants from the dashboard).
- (b) Magic-link login via WhatsApp/email. *Rejected for now:* needs a messaging dependency for the
  most critical action (login) and the owner declined WhatsApp/email notification channels anyway.
- (c) Reuse the admin password gate with a role field. *Rejected:* one shared platform password is
  not per-client identity; mixing the platform owner's session namespace with tenant sessions is
  the exact confusion this upgrade removes.
- **Chosen: (a).** Upgrade path to magic links later is additive (same tenant_users row, new
  credential type).

**AI model pool ownership and routing**

- (a) Platform-owned pool, purpose-based routing + health-aware failover (chosen).
- (b) Static fallback chain by env (`LLM_FALLBACK_CHAIN`, current behaviour). *Insufficient:* no
  health awareness, no multi-model-per-API, no per-purpose routing, admin cannot manage it.
- (c) Per-tenant keys. *Rejected for now (N3)*; keeps billing and support simple at zero budget.

**Admin dashboard re-engineering**

- (a) Full information-architecture rebuild into five purpose-built sections with the new platform
  brand, reusing existing APIs (chosen).
- (b) Incremental restyle of current single page. *Rejected:* the owner's complaint is structure
  ("ليست قويه ولا جيده ولا واضحه"), not just skin; and client data mixed into the admin screen is
  the core problem.

**LLM integration depth**

- (a) Rule engine first, LLM as guarded fallback + phrasing layer (chosen; matches
  `lib/llm/hybrid-engine.js` which already implements "rule-based first, LLM fallback").
- (b) LLM-first with rule post-checks. *Rejected:* the deterministic engine is the product's
  measured strength (98.8% eval, 0 grounding violations) and the anti-goals forbid regression.

## 5. Design

### 5.1 Auth split (Phase 1 — foundation)

- New migration v5: `tenant_users` table — `id UUID PK`, `tenant_id TEXT NOT NULL REFERENCES
  tenants(id) ON DELETE CASCADE`, `email TEXT NOT NULL` (lowercased, **globally unique** —
  `UNIQUE (email)`: one email owns one portal account; the owner creates accounts and can use
  email aliases for multi-company users; this keeps the login form a simple email + password),
  `password_hash TEXT NOT NULL`, `role TEXT NOT NULL DEFAULT 'owner'`, `status TEXT NOT NULL
  DEFAULT 'active'`, `created_at`, `last_login_at`. Password hashing with Node's built-in
  `crypto.scrypt` (no bcrypt-family dependency exists in the repo — verified).
- Separate cookie namespace for portal sessions: `__Host-ys_portal` (prod) / `ys_portal` (dev),
  HMAC-signed with a dedicated `PORTAL_SESSION_SECRET` env (falls back to a derived key from
  `ADMIN_SESSION_SECRET` only if unset — flagged in docs as a soft fallback). Session payload
  binds `tenantUserId`, `tenantId`, session version — the same signed-token pattern as
  `lib/admin.js`, in a new `lib/portal-auth.js`.
- Middleware `requireTenantUser(req, res, next)`: verifies portal cookie, loads the active
  tenant_user, resolves `req.tenantId` from the **session only**, and attaches the tenant row.
  Every portal API route uses this — no route accepts a tenantId from the client.
- Admin gets the inverse power: `POST /api/admin/tenants/:id/accounts` (create/reset-password/
  deactivate) behind `requireAdmin` + `auditAdmin` (pattern exists at src/server.js:345).
- Portal login route `POST /api/portal/login` (email + password; email is globally unique per §5.1)
  with its own rate-limit store + lockout (mirroring the admin login lockout at src/server.js:174).
  Logout, and change-password endpoints included.
- Admin remains usable simultaneously — different cookie means logging into the portal never
  ends an admin session and vice versa.

### 5.2 Client Portal (Phase 2 — premium surface)

- Route namespace `GET /portal` (static page `public/portal/index.html` + classic scripts
  `public/portal/*.js`), served by the same Express static patterns. Login page first if no
  session.
- **Identity:** the portal shell reads `tenants.config` (`logo`, `primaryColor`, `accentColor`)
  and applies them as CSS variables — the client sees their company, not ours, inside a neutral
  premium frame. Fallback to platform brand when the tenant has not set a logo.
- **Sections** (all data strictly `WHERE tenant_id = session.tenantId`):
  1. **Overview** — today/this-week leads, Hot/Warm/Cold counts, assistant activity, and a plain
     "value strip": how many enquiries answered instantly, average response time, knowledge
     coverage. This answers the owner's "العميل يعرف النظام ساعده ازاي".
  2. **Leads** — table with score badges (the existing 0–100 → Hot/Warm/Cold rules), status,
     source, date; detail view with the full conversation transcript (already stored per
     conversation) and extracted attributes.
  3. **Analytics** — the existing analytics endpoints re-scoped per tenant (they exist today at
     src/server.js:405-448 behind requireAdmin; portal adds tenant-scoped variants).
  4. **Knowledge** — list knowledge files/rows for the tenant, upload CSV/Excel (the Task-4
     import pipeline with dry-run already exists), edit/add Q&A rows, see availability.
     Manually added Q&A entries live in a **synthetic per-tenant "manual Q&A" file**
     (controller ruling): `knowledge_rows.file_id` is NOT NULL with CASCADE delete
     (lib/schema.sql:187-196), so manual entries attach to one lazily-created, clearly-labelled
     file row that is protected from deletion in every UI and code path (deleting learned
     answers accidentally is an anti-goal). The reindex/checksum flow must tolerate it.
  5. **Widget** — the embed snippet with the tenant's clientId prefilled, allowed origins editor
     (exists: `/api/tenants/:id/origins`), and a live preview link.
  6. **Notifications** — bell with unread badge + list (§5.4).
  7. **Settings** — branding (logo upload path, colors), change password.
- All portal strings Arabic-first (the client is Egyptian) with en keys added to
  `public/platform-i18n.js` where reused.

### 5.3 System Admin re-engineering (Phase 3 — owner's surface)

- Same URL (`/admin`), rebuilt information architecture with the platform brand (Dalil identity,
  `public/css/brand-tokens.css`), five sections only:
  1. **Overview** — tenants (active/paused), leads today, model pool status, system health dots.
  2. **Clients** — list + detail: tenant profile, channels, knowledge size, **account management**
     (create/reset password/deactivate the portal account — feeds §5.1), pause/resume sessions
     (exists), link to "view as this client" is explicitly NOT included (anti-goal A1 hygiene).
  3. **Usage & Cost** — monthly aggregation from `llm_usage` per tenant: tokens, messages,
     estimated cost (existing `DEFAULT_COST_PER_1K_TOKENS` map extended per provider), remaining
     daily budget, sortable and filterable by month.
  4. **AI Models** — the model pool screen (§5.5): cards per provider with health dot, add-model
     flow, test button (the existing test endpoint, fixed to the normalized base-URL convention),
     enable/disable, fallback order (drag or up/down), purpose tags, recent model events list.
  5. **System** — health (DB connected, schema version, Redis rate-limit store, cron auth) and
     the audit log viewer (audit_admin records already exist). A "recent runtime errors" panel is
     **dropped for v1** (controller ruling): `logError` writes to per-instance ephemeral `/tmp`
     on Vercel (lib/monitoring.js:46-60, lib/config.js:27-31), so there is nothing durable to
     query; error visibility stays in the Vercel dashboard until a log-drain integration is added
     as a future item.
- Remove from admin's default view: per-tenant leads/conversation browsing moves to a
  "support mode" behind an explicit click (owner still needs it for support, but it is no longer
  the home screen).

### 5.4 Notifications — in-portal (Phase 2/3 slice, owner decision)

- Migration v6: `notifications` table — `id UUID PK`, `tenant_id TEXT NOT NULL REFERENCES
  tenants(id) ON DELETE CASCADE`, `type TEXT NOT NULL` (`hot_lead`, `handoff`, `knowledge_gap`,
  `system`), `title TEXT NOT NULL`, `body TEXT`, `lead_id UUID NULL`, `read_at TIMESTAMPTZ NULL`,
  `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, index `(tenant_id, created_at DESC)`.
- Written by the lead-completion and handoff paths when the score crosses the existing Hot
  threshold, and by the knowledge-gap flow (§5.6). `channel` column reserved (default `portal`)
  so future delivery channels are additive.
- Portal: unread count + list + mark-read (`GET /api/portal/notifications`, `PATCH
  /api/portal/notifications/:id/read`, polling every 30s — no websockets this phase).
- The table stays **tenant-scoped** (`tenant_id NOT NULL`): platform-side events (model flips)
  surface in the admin AI Models screen via health status + recent model events (§5.5), not via
  this table.

### 5.5 AI model layer — smart pool with health (Phase 4)

- **One pool, both surfaces (controller ruling):** the DB provider registry is the single source
  for every LLM call — web/widget chat AND WhatsApp/Telegram. Today the web path already uses the
  registry (`api/chat.js` → `generateReplyWithProviders`) while the channel path's hybrid engine
  uses a dormant env-based registry (`initializeLLMProviders()` is never called in production, so
  `getFirstAvailableProvider()` returns null there). Phase 4 rewires the hybrid engine's provider
  acquisition to the DB pool; the env keys (`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`)
  and `LLM_FALLBACK_CHAIN` remain only as bootstrap fallback when the registry has no enabled
  providers. There is no wholesale consolidation of the web path onto `hybridProcess` — the two
  call sites keep their contracts; what they share is the pool, the guardrail layer (§5.6) and
  the usage wiring.
- **Base-URL convention (fixes an existing inconsistency):** stored provider base URLs are
  **without** the `/v1` suffix (e.g. `https://integrate.api.nvidia.com`); every call appends the
  versioned path explicitly (`/v1/chat/completions`, `/v1/models`). The current code is
  inconsistent — chat appends `/chat/completions` with no `/v1` (lib/ai/provider-registry.js:448)
  while the test probe builds `${base_url}/v1/models` (lib/ai/provider-registry.js:351), which
  404s for `/v1`-inclusive URLs. The registry normalizes on read and the test/discovery endpoints
  are fixed to match; existing rows (if any) are normalized by migration or on first update.
- **Provider presets** (new `lib/ai/presets.js`): `nvidia` → `https://integrate.api.nvidia.com`
  (OpenAI-compatible), `deepseek` → `https://api.deepseek.com`, `google` → Gemini
  OpenAI-compatible endpoint, `openai` → `https://api.openai.com`, `custom` → owner-typed base
  URL (validated by the existing `validateBaseUrl` + SSRF guard).
- **Add-model flow (owner enters name + key only):** owner picks a preset (default NVIDIA) and
  enters name + key → the server calls the preset's `GET /v1/models` with the key → returns the
  model list → owner ticks one or more models → the system creates one provider row per selected
  model (same key, encrypted via existing `encryptSecret`), applying defaults: priority by
  selection order, `rateLimitRpm/`/`Tpm` and `monthlyBudgetUsd` = preset defaults (0 for free),
  `purpose` tag = `chat-fast` for small/fast models, `chat-strong` for large ones (preset map
  carries a known-models hint; anything unknown defaults to `chat-fast` and is editable).
  Non-essential fields exist but are collapsed under "Advanced" — never required.
- **Health + failover:** extend the provider registry with `status` (`healthy`, `suspect`,
  `down`, `disabled`), `last_error`, `consecutive_failures`, `last_checked_at` (migration v7 or
  columns on the existing providers table — decide at plan time). On a call: pick the highest
  priority healthy provider matching the purpose; on failure → mark, increment, and immediately
  fail over to the next; 2 consecutive failures → `down` with a cooldown (5 min), a background
  probe (existing cron pattern) retries with a cheap 1-token ping and restores to `healthy` on
  success. All transitions are auditable and visible as a health dot in admin plus a
  **"recent model events"** list on the AI Models screen (fed by `status`/`last_error`/audit
  records — no separate admin-notification mechanism; the `notifications` table stays
  tenant-scoped per §5.4).
- **Usage collection + budget enforcement (wired here, not assumed):** the provider call reads
  the response's `usage` field and calls the existing `recordLLMUsage()` (per tenant, per day,
  with `by_provider`); `checkRateLimit()` from `lib/llm/cost-tracking.js` is enforced **before**
  each LLM call in both call paths (web and channels), so `LLM_MAX_TOKENS_PER_TENANT_PER_DAY` /
  `LLM_MAX_MESSAGES_PER_TENANT_PER_DAY` become real limits: exceeded → deterministic-only replies
  for the rest of the day, logged, visible in admin Usage & Cost.
- **Purpose routing:** chat conversations prefer `chat-fast` first, `chat-strong` as fallback;
  document/data understanding tasks (Phase 5 ingestion, future PDF parsing) prefer
  `chat-strong`/embedding-capable models. The hybrid engine's `getFirstAvailableProvider()` is
  replaced by this selector; env `LLM_FALLBACK_CHAIN` remains as a bootstrap fallback when the
  registry is empty (backwards compatible).
- **Secrets hygiene:** keys only ever enter via the add-model form; responses mask keys
  (`sk-…abcd`); logs never contain keys (existing redaction rules continue).

### 5.6 LLM layer with strict rules (Phase 5)

- **Where it lives (controller ruling):** a **shared guardrail layer** (new module, e.g.
  `lib/llm/guardrails.js`: prompt contract builder + context injection + post-checks) consumed by
  **both** call paths — the web/widget path (`api/chat.js` → provider registry →
  `lib/conversation/system-prompt.js`, which becomes the primary prompt to upgrade) and the
  channel path (`lib/conversation/handler.js` → hybrid engine, whose dormant LLM fallback comes
  alive on the shared pool). Each call site keeps its own response contract (web:
  `{reply, extracted}`; hybrid: `{reply, extracted, isComplete}`); the rules, context injection,
  post-checks and ask-and-learn are shared. In both paths the deterministic rule engine runs
  first and owns flow/extraction/scoring; the LLM is invoked only for (i) natural-language help
  when the rule engine would otherwise retry/fall back, and (ii) phrasing grounded answers from
  retrieved knowledge/catalogue rows.
- **System prompt contract (upgraded from the existing `buildLLMSystemPrompt`):** identity
  (assistant of the tenant's company, not "YS AI"), Egyptian dialect by default, mirror the
  client's dialect when detectable; answer only from the provided context (retrieved knowledge
  rows + catalogue matches); never invent prices, availability, dates or unit ids; never mention
  competitors; refuse off-topic requests explicitly ("أنا هنا أساعدك في عقارات [الشركة] فقط");
  ask exactly one question when information is missing; output the existing JSON contract
  (`reply`, `extracted`, `isComplete`).
- **Context injection:** only the top-k retrieved knowledge rows and catalogue matches for this
  tenant are placed in the prompt — the model sees nothing else, so it *cannot* leak other
  tenants or invent beyond the provided rows.
- **Post-checks (deterministic, tested):** (1) grounding — a **new runtime checker** (extracted
  from and stricter than the eval harness's citation heuristic, which only covers specific
  case categories): every number, date and unit-id appearing in the model reply must exist in the
  injected context, else the reply is discarded and the deterministic fallback answer is used;
  (2) off-topic — reply must pass the intent layer's scope check; (3) dialect — Arabic output
  required. Any violation logs a `llm_guardrail_violation` (metric + admin visibility) and never
  reaches the customer.
- **Ask-and-learn:** when the rule engine has no grounded answer, the LLM is given the context
  and if it cannot answer honestly, the flow: polite "هسأل الفريق وأرجعلك" + a `knowledge_gaps`
  record (migration v6 bundles: tenant, question, conversation ref, status open/answered) shown
  in the portal Knowledge section and admin; closing it writes the answer into the tenant's
  knowledge rows and adds an eval case (sanitized).

### 5.7 Learning loop (Phase 6)

- Knowledge gaps dashboard (admin + portal): open/closed per tenant, time-to-answer.
- Every closed gap adds the answer to the tenant's knowledge rows (§5.2 synthetic manual-Q&A
  file) — and when the question is generic (not tenant-specific), a sanitized case joins the
  **LLM guardrail test suite** (below), so the suite grows from real questions.
- **LLM behaviour testing (controller ruling):** `npm run eval` / `tests/eval/cases.json` stay
  deterministic-only (rule engine, no LLM, no DB, no network) — an LLM-flavoured case there would
  either fail or pass vacuously. Instead, a separate **LLM guardrail suite** (Vitest) tests the
  §5.6 layer with an adversarial stub provider (scripted replies that invent prices, go
  off-topic, answer in the wrong language, or cite absent context) asserting each violating reply
  is discarded and the deterministic fallback is served; plus recorded-fixture tests for the
  prompt contract and context injection. The eval gate stays honest because the LLM layer has its
  own honest gate.
- Monthly per-tenant quality snapshot (portal Overview): answered-instantly %, gaps opened,
  gaps closed, hot leads produced — the "value story".

## 6. Phases and Delivery Order

| # | Phase | Ships | Depends on |
|---|-------|-------|------------|
| 1 | Auth split | tenant_users, portal auth, admin account management | — |
| 2 | Client portal | portal shell + identity, overview/leads/analytics/knowledge/widget, notifications v1 | 1 |
| 3 | Admin re-engineering | 5-section IA, brand refresh, usage & cost screens | 1 (2 for cross-links) |
| 4 | AI model layer | presets + normalized base-URL convention, add-model flow, health/failover, purpose routing, **usage recording + budget enforcement wired into both call paths**, hybrid engine rewired to the DB pool | — (can parallel 2/3 after 1) |
| 5 | LLM strict layer | shared guardrail layer (prompt contract, context injection, grounding/off-topic/dialect post-checks) on both call paths, ask-and-learn, LLM guardrail suite | 4 |
| 6 | Learning loop | gaps dashboard, guardrail-suite growth, value snapshot | 5 |

Phases 1–3 are sequential; 4 can start once 1 lands (models are admin-surface work); 5 needs 4;
6 needs 5. Each phase: tests first, one conventional commit per task, independent review per task,
whole-branch review at the end (same subagent-driven process with model rotation, controller as
reviewer/manager).

## 7. What Is Left to the Builder

- Exact migration numbering and column details beyond what §5 fixes.
- Password hashing primitive (prefer what the repo already uses/has; `crypto.scrypt` acceptable).
- Portal page composition details, component polish, and the exact CSS implementation of the
  brand frame (the owner approves look via screenshots during the build).
- Notification polling cadence and any needed admin-side indexes.
- Model-size heuristics for the `chat-fast`/`chat-strong` default tags (preset map is the seed).
- Probe implementation detail for provider health (cron reuse vs lazy on-call probing).

## 8. Acceptance Criteria (per anti-goals)

1. A portal session cannot read any row of another tenant (test: cross-tenant access denied on
   every portal endpoint).
2. Admin and portal sessions are independent cookies; neither logout invalidates the other.
3. Adding a model end-to-end requires exactly: preset choice + name + key (+ tick models from the
   discovered list). No other field is mandatory.
4. With the primary model forced to fail, a chat turn still completes via the next healthy model
   without user-visible error — on **both** the web and the channel paths; the flip is visible in
   admin.
5. For every LLM-assisted reply containing a number/date/unit-id, that value exists in the
   injected context (verified by the runtime grounding check + the LLM guardrail suite);
   violations never reach the customer.
6. Off-topic requests ("اعملي موقع") get the polite refusal reply and never trigger tool or
   catalogue calls.
7. Hot lead → notification row → unread badge on the client's portal within one poll interval.
8. Full existing suite stays green; every new feature has Vitest coverage; `npm run eval` stays
   deterministic-only and its gate remains honest; the LLM guardrail suite provides the LLM
   layer's own honest gate.
9. Per-tenant token/message usage is recorded on every real LLM call and the daily caps are
   enforced before the call (exceeded → deterministic-only for the rest of the day), visible in
   admin Usage & Cost.
