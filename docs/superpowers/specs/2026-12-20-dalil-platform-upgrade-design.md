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
  fallback; paid later. Cost controls that already exist (`LLM_MAX_TOKENS_PER_TENANT_PER_DAY`,
  `LLM_MAX_MESSAGES_PER_TENANT_PER_DAY`) stay enforced.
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
- LLM usage is already recorded per tenant per day with `by_provider` breakdown in the `llm_usage`
  table (`lib/llm/cost-tracking.js`) and exposed via `GET /api/llm/usage` (admin). The upgrade adds
  aggregation and UI, not new collection.
- Multi-industry templates already exist in `lib/templates/index.js` (real-estate, clinic,
  restaurant, beauty, education, gym) with per-industry LLM scope in
  `buildLLMSystemPrompt()` — vertical-neutrality continues from here.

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
  tenants(id) ON DELETE CASCADE`, `email TEXT NOT NULL` (lowercased, unique **per tenant** via
  `UNIQUE (tenant_id, email)`), `password_hash TEXT NOT NULL`, `role TEXT NOT NULL DEFAULT
  'owner'`, `status TEXT NOT NULL DEFAULT 'active'`, `created_at`, `last_login_at`. Password
  hashing with Node's built-in `crypto.scrypt` (same dependency-free approach the repo favours;
  verify what exists first — if a bcrypt family package is already a dependency, use it instead).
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
- Portal login route `POST /api/portal/login` with its own rate-limit store + lockout (mirroring
  the admin login lockout at src/server.js:174). Logout, and change-password endpoints included.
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
     flow, test button (endpoint exists), enable/disable, fallback order (drag or up/down),
     purpose tags.
  5. **System** — health (DB connected, schema version, Redis rate-limit store, cron auth),
     recent runtime error summary (from a new lightweight admin endpoint reading recent errors —
     source of truth stays Vercel logs; we surface only what we can query), audit log viewer
     (audit_admin records already exist).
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

### 5.5 AI model layer — smart pool with health (Phase 4)

- **Provider presets** (new `lib/ai/presets.js`): `nvidia` → base URL
  `https://integrate.api.nvidia.com/v1` (OpenAI-compatible), `deepseek` →
  `https://api.deepseek.com`, `google` → Gemini OpenAI-compatible endpoint, `openai` →
  `https://api.openai.com/v1`, `custom` → owner-typed base URL (validated by the existing
  `validateBaseUrl` + SSRF guard).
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
  success. All transitions auditable and visible as a health dot in admin; a model flip also
  raises a `system` notification to the **admin** surface.
- **Purpose routing:** chat conversations prefer `chat-fast` first, `chat-strong` as fallback;
  document/data understanding tasks (Phase 5 ingestion, future PDF parsing) prefer
  `chat-strong`/embedding-capable models. The hybrid engine's `getFirstAvailableProvider()` is
  replaced by this selector; env `LLM_FALLBACK_CHAIN` remains as a bootstrap fallback when the
  registry is empty (backwards compatible).
- **Secrets hygiene:** keys only ever enter via the add-model form; responses mask keys
  (`sk-…abcd`); logs never contain keys (existing redaction rules continue).

### 5.6 LLM layer with strict rules (Phase 5)

- The hybrid engine (`lib/llm/hybrid-engine.js`) stays the architecture: deterministic rule
  engine runs first and owns flow/extraction/scoring; the LLM is invoked only for (i) natural
  language help when the rule engine would otherwise retry/fall back, and (ii) phrasing grounded
  answers from retrieved knowledge/catalogue rows.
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
- **Post-checks (deterministic, tested):** (1) grounding — every number/date/unit-id in the
  model reply must exist in the provided context, else the reply is discarded and the
  deterministic fallback answer is used (the eval harness's grounding-violation detector becomes
  a runtime check); (2) off-topic — reply must pass the intent layer's scope check; (3) dialect —
  Arabic output required. Any violation logs a `llm_guardrail_violation` (metric + admin
  visibility) and never reaches the customer.
- **Ask-and-learn:** when the rule engine has no grounded answer, the LLM is given the context
  and if it cannot answer honestly, the flow: polite "هسأل الفريق وأرجعلك" + a `knowledge_gaps`
  record (migration v6 bundles: tenant, question, conversation ref, status open/answered) shown
  in the portal Knowledge section and admin; closing it writes the answer into the tenant's
  knowledge rows and adds an eval case (sanitized).

### 5.7 Learning loop (Phase 6)

- Knowledge gaps dashboard (admin + portal): open/closed per tenant, time-to-answer.
- Every closed gap adds a sanitized case to `tests/eval/cases.json` when generic, or to the
  tenant's knowledge rows when tenant-specific — the eval suite grows from real questions.
- Monthly per-tenant quality snapshot (portal Overview): answered-instantly %, gaps opened,
  gaps closed, hot leads produced — the "value story".

## 6. Phases and Delivery Order

| # | Phase | Ships | Depends on |
|---|-------|-------|------------|
| 1 | Auth split | tenant_users, portal auth, admin account management | — |
| 2 | Client portal | portal shell + identity, overview/leads/analytics/knowledge/widget, notifications v1 | 1 |
| 3 | Admin re-engineering | 5-section IA, brand refresh, usage & cost screens | 1 (2 for cross-links) |
| 4 | AI model layer | presets, add-model flow, health/failover, purpose routing | — (can parallel 2/3 after 1) |
| 5 | LLM strict layer | upgraded prompt contract, grounding post-checks, ask-and-learn | 4 |
| 6 | Learning loop | gaps dashboard, eval growth, value snapshot | 5 |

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
   without user-visible error; the flip is visible in admin.
5. For every LLM-assisted reply containing a number/date/unit-id, that value exists in the
   injected context (verified by runtime check + eval cases); violations never reach the customer.
6. Off-topic requests ("اعملي موقع") get the polite refusal reply and never trigger tool or
   catalogue calls.
7. Hot lead → notification row → unread badge on the client's portal within one poll interval.
8. Full existing suite stays green; every new feature has Vitest coverage; `npm run eval` gate
   remains honest.
