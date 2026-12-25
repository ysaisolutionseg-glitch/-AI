# Dalil Platform Upgrade — Milestone 2 Implementation Plan (AI Model Layer, LLM Strict Rules, Learning Loop)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the dormant AI layer into a real multi-model pool with one-click add-model, health/failover across providers, real per-tenant usage and daily caps on both chat paths, a shared strict-guardrail LLM layer (grounded, Egyptian-dialect, off-topic-refusing), and the ask-and-learn loop that turns unknown questions into tenant knowledge.

**Architecture:** The DB provider registry (`lib/ai/provider-registry.js`) stays the single source for every LLM call on **both** surfaces: the web path (`api/chat.js`) keeps its contract and the channel path (`lib/conversation/handler.js` → `lib/llm/hybrid-engine.js`) is rewired from the dormant env registry onto the same pool, with env keys + `LLM_FALLBACK_CHAIN` kept only as bootstrap fallback when the registry is empty. New `lib/ai/presets.js` owns the preset map and the base-URL convention (stored **without** `/v1`; every call goes through a URL builder that appends the preset's versioned prefix + endpoint). New `lib/llm/guardrails.js` is the shared prompt-contract + context-injection + post-check layer consumed by both call sites while the deterministic rule engine stays first. New tables in migration **v7** (`ai_providers` health/purpose/preset columns + URL normalization, `knowledge_gaps`, `llm_events`); both data backends (`lib/db-service.js`, `lib/memory-store.js` + `tests/helpers/mock-db.js`) gain the same new functions. The LLM layer's honest gate is a separate Vitest guardrail suite with an adversarial stub provider — `npm run eval` / `tests/eval/` stay deterministic-only and untouched.

**Tech Stack:** Node.js/Express, Neon PostgreSQL, Vitest, classic-script vanilla JS, existing `crypto`-based secret encryption (no new dependencies, no new paid services).

**Spec:** `docs/superpowers/specs/2026-12-20-dalil-platform-upgrade-design.md` (§5.5–§5.7, §8 criteria 3–6, 8–9). Milestone 1 (§5.1–§5.4) is merged at `d94cfdb`.

## Global Constraints

- Start from a fresh branch `feat/dalil-milestone-2` cut from `origin/main` (`d94cfdb`) — the current worktree sits on the merged M1 branch `feat/dalil-platform-upgrade` at `7ce8b88`.
- Baseline before any task: **1662 passed / 8 skipped, 127 test files (126 + 1 skipped)** on that commit — the suite must never drop below green; every feature lands with Vitest tests (TDD).
- Zero new paid services; **no LLM calls and no network in tests** (LLM behaviour is tested with scripted stub providers/fixtures only); no new runtime dependencies (Node built-ins + existing `uuid`).
- Migrations are append-only: this milestone appends **v7** only; never edit v1–v6; `lib/schema.sql` mirrors every v7 statement; runtime `SCHEMA_VERSION`/`verifySchemaVersion` expectation moves to 7. The production Neon migration is applied **manually via Neon MCP SQL, only after the owner approves**.
- Both data backends stay in sync: every new function exists in `lib/db-service.js` AND `lib/memory-store.js`, and is exposed through `tests/helpers/mock-db.js` (existing export-wrapping pattern).
- **Base-URL convention:** provider `base_url` values are stored **without** a trailing `/v1` (or the Google `/v1beta/openai` prefix); all chat/models/probe/discovery calls go through the shared URL builder — no hand-built fetch URLs to providers anywhere.
- **Secrets hygiene:** keys only ever enter via the add-model form; API responses mask keys (`API_KEY_MASK = "********"` preserved); logs and `llm_events.detail` never contain keys, raw upstream bodies, or full customer text (sanitize + truncate).
- Tenant binding: portal gap endpoints resolve `tenantId` from the portal session only (`req.portalUser`) — never from body/query. Admin endpoints keep `requireAdmin`; new admin write routes get `auditAdmin("...")`. Cron route uses the existing `requireCron` (`CRON_UNAUTHORIZED` on failure).
- The deterministic rule engine stays first on both paths; the LLM is invoked only when the rule engine would retry/fall back or to phrase grounded answers. `npm run eval` and `tests/eval/` are untouched (deterministic engine only).
- Code/comments/docs/commits in English; user-facing strings in Egyptian Arabic; every new user-facing string gets keys in **both** `ar` and `en` in `public/platform-i18n.js`. Classic scripts only; `public/portal/portal.js` keeps its source-safety rules (no `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`).
- One conventional commit per task; working tree clean before starting each task. **No push and no deploy without explicit owner approval.**
- Do not weaken existing security (admin auth, rate limiting, SSRF guard, webhook secrets, origin checks, prompt-injection guard).

## Review Focus

The five failure modes most likely to bite a real user of this milestone, each pinned by a test in its owning task:

1. **Ungrounded LLM output reaching a customer** — a reasonable person expects that a model-invented price, date or unit-id is discarded before the customer ever sees it, on both the web and the channel paths. Pinned: Task 8 (grounding/off-topic/dialect checkers), Task 9 (both call sites discard violating replies → deterministic fallback + `guardrail_violation` event), Task 11 (adversarial stub suite).
2. **Failover that doesn't actually complete the turn** — a reasonable person expects that with the primary model forced to fail, the chat turn still completes via the next healthy model without a user-visible error, on both paths, with the flip visible in admin. Pinned: Task 4 (web path through the registry), Task 7 (channel path through the same pool).
3. **Usage recorded twice or caps enforced against stale numbers** — a reasonable person expects one LLM call to add its tokens once to `llm_usage`, and the daily cap check to see DB-persisted totals after a cold start, not zeros. Pinned: Task 6 (per-call delta upsert + hydration + before-call enforcement on both paths).
4. **Rate-limit bypass** — a reasonable person expects that once a tenant crosses `LLM_MAX_TOKENS/MESSAGES_PER_TENANT_PER_DAY`, no LLM call happens for the rest of the day on either path; replies stay deterministic; the event is visible in Usage & Cost. Pinned: Task 6.
5. **Cross-tenant leakage through the new knowledge-gap surfaces** — a reasonable person expects that no portal request, crafted gap id, or close call can read or answer another company's gaps, and that gap answers land only in the answering tenant's manual Q&A file. Pinned: Task 10.

---

### Task 1: Migration v7 — provider health/purpose/preset columns + URL normalization, `knowledge_gaps`, `llm_events`

**Files:**
- Modify: `lib/migrate.js` (append version 7), `lib/schema.sql` (mirror), `tests/migrate-version.test.js` (extend), `tests/admin-dashboard.test.js` (overview stub `schemaVersion: 6` → `7`)
- Test: `tests/migrate-version.test.js` (extend)

**Interfaces:**
- Consumes: the `MIGRATIONS` array shape (follow v5/v6), the existing fake-database migration harness in `tests/migrate-version.test.js` (statements are captured and asserted as normalized SQL text).
- Produces (consumed by Tasks 2–10):
  - `ai_providers` columns: `preset TEXT NOT NULL DEFAULT 'custom'`, `purpose TEXT NOT NULL DEFAULT 'chat-fast'`, `status TEXT NOT NULL DEFAULT 'healthy'`, `last_error TEXT`, `consecutive_failures INTEGER NOT NULL DEFAULT 0`, `last_checked_at TIMESTAMPTZ`, `cooldown_until TIMESTAMPTZ`
  - One-time normalization: `UPDATE ai_providers SET base_url = regexp_replace(base_url, '/+v1/*$', '') WHERE base_url ~ '/+v1/*$'` (strips a trailing `/v1` / `/v1/` / `//v1` from stored rows; Google's `/v1beta/openai` suffix is normalized on read/create/update in Task 3, not here)
  - `knowledge_gaps` table: `id UUID PK DEFAULT gen_random_uuid()`, `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`, `question TEXT NOT NULL`, `answer TEXT`, `status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed'))`, `channel TEXT NOT NULL DEFAULT 'web'`, `lead_id UUID REFERENCES leads(id) ON DELETE SET NULL`, `conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL`, `answered_by TEXT`, `closed_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`; index `idx_knowledge_gaps_tenant_status (tenant_id, status, created_at DESC)`
  - `llm_events` table (**no FKs** — an audit log that survives provider/tenant-row deletion): `id UUID PK DEFAULT gen_random_uuid()`, `tenant_id TEXT`, `provider_id UUID`, `provider_name TEXT`, `model TEXT`, `event_type TEXT NOT NULL`, `detail TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`; indexes `idx_llm_events_created (created_at DESC)`, `idx_llm_events_tenant_type (tenant_id, event_type, created_at DESC)`. `event_type` values used by later tasks: `provider_failure`, `provider_down`, `provider_restored`, `guardrail_violation`, `rate_limit_exceeded`

- [ ] **Step 1: Write failing tests** — in `tests/migrate-version.test.js`: "increments SCHEMA_VERSION to 7"; v7 statements include the seven `ai_providers` `ADD COLUMN IF NOT EXISTS` clauses with the exact defaults above; the `base_url` normalization `UPDATE` is present; `knowledge_gaps` and `llm_events` CREATE TABLE statements contain the listed columns, the `status` CHECK on `knowledge_gaps`, and the two indexes. Update the `tests/admin-dashboard.test.js` overview stub value to `schemaVersion: 7`.
- [ ] **Step 2: Run** `npx vitest run tests/migrate-version.test.js tests/admin-dashboard.test.js` — Expected: FAIL (v7 unknown).
- [ ] **Step 3: Implement** — append the v7 entry to `MIGRATIONS` (statements exactly as listed) before the closing `];`; mirror every statement at the end of `lib/schema.sql` in the v5/v6 comment style ("Mirrors migration version 7 in lib/migrate.js").
- [ ] **Step 4: Run** `npx vitest run tests/migrate-version.test.js tests/admin-dashboard.test.js tests/health-endpoint.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(db): migration v7 — provider health/purpose/preset columns, knowledge_gaps, llm_events`

### Task 2: Data layer for `llm_events` + `knowledge_gaps` (both backends)

**Files:**
- Modify: `lib/db-service.js`, `lib/memory-store.js`, `tests/helpers/mock-db.js`
- Test: `tests/llm-events-data.test.js` (create), `tests/knowledge-gaps-data.test.js` (create)

**Interfaces:**
- Consumes: the db-service DB/memory switch pattern (`isDatabaseConfigured()` → memory first, SQL second, mirroring the notifications section); memory-store row mapping + `notificationTimestamp`-style ISO conversion; `resetMemoryStore` clearing.
- Produces (used by Tasks 4, 6, 9, 10, 11):
  - `insertLLMEvent({ tenantId = null, providerId = null, providerName = null, model = null, eventType, detail = null })` → mapped event `{ id, tenantId, providerId, providerName, model, eventType, detail, createdAt }`; `eventType` required (throws `EVENT_TYPE_REQUIRED` when empty); `detail` stringified and truncated to 500 chars inside the function (defense in depth — callers sanitize too)
  - `listLLMEvents({ tenantId, eventType, from, to, limit = 50 } = {})` → newest-first array; every filter optional; `tenantId` filters exact match, `eventType` exact match, `from`/`to` ISO strings filter `createdAt >= from` / `<= to`; `limit` clamped 1..200
  - `createKnowledgeGap({ tenantId, question, channel = "web", leadId = null, conversationId = null })` → gap `{ id, tenantId, question, answer: null, status: "open", channel, leadId, conversationId, answeredBy: null, closedAt: null, createdAt }`; throws `TENANT_REQUIRED` / `QUESTION_REQUIRED` on empty inputs
  - `getKnowledgeGap(tenantId, gapId)` → gap or **null** (missing id or another tenant's id — never distinguish)
  - `closeKnowledgeGap({ tenantId, gapId, answer, answeredBy = null })` → updated gap or null; sets `answer`, `status='closed'`, `answered_by`, `closed_at = COALESCE(closed_at, now())` (idempotent re-close updates the answer, keeps first closed_at)
  - `listKnowledgeGaps({ tenantId, status, from, to, limit = 100, offset = 0 } = {})` → newest-first; `tenantId` optional (admin cross-tenant listing when omitted); `status` in `open|closed`; `limit` clamped 1..500
  - `summarizeKnowledgeGaps({ tenantId, from, to })` → `{ opened, closed, open, avgTimeToAnswerMs }` — `opened` = rows with `createdAt` in [from,to]; `closed` = rows with `closedAt` in range; `open` = current open rows for the tenant; `avgTimeToAnswerMs` = mean `(closedAt − createdAt)` over rows closed in range, rounded, `0` when none

- [ ] **Step 1: Write failing tests** — memory backend first (both suites import `lib/memory-store.js` directly, like the notifications tests): insert/list/filter/clamps for events (500-char detail truncation, newest-first, tenant+type+range filters); gap create/get/close/list/summarize including: `getKnowledgeGap(otherTenantId, gapId)` → null, close keeps first `closedAt` on re-close, `summarizeKnowledgeGaps` counts an opened row in range, a closed row in range, excludes rows outside range, and computes `avgTimeToAnswerMs` for one closed row (createdAt − closedAt 2h apart → 7200000).
- [ ] **Step 2: Run** `npx vitest run tests/llm-events-data.test.js tests/knowledge-gaps-data.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — memory store: `state.llmEvents = []`, `state.knowledgeGaps = []` + reset; uuid v4 ids; ISO timestamps. db-service: SQL mirrors with the same mapped shapes; every function switches on `isDatabaseConfigured()` exactly like the notifications block. mock-db: export every new function wrapped as `vi.fn(async (...) => memory.fn(...))`.
- [ ] **Step 4: Run** `npx vitest run tests/llm-events-data.test.js tests/knowledge-gaps-data.test.js tests/portal-notifications.test.js` — Expected: PASS (notifications suites prove the switch pattern still holds).
- [ ] **Step 5: Commit** — `feat(data): llm_events + knowledge_gaps data layer for both backends`

### Task 3: `lib/ai/presets.js` — presets, URL convention, purpose heuristic + registry columns

**Files:**
- Create: `lib/ai/presets.js`
- Modify: `lib/ai/provider-registry.js` (mapRow/list/create/update/getById/setEnabled/getChain), `api/ai-providers.js` (normalize on write paths), `tests/ai-provider-registry.test.js`, `tests/ai-providers-api.test.js` (extend fixtures with the new columns)
- Test: `tests/ai-presets.test.js` (create)

**Interfaces:**
- Consumes: `createProviderRegistry({ query, validateBaseUrl, fetchImpl })` DI shape (unchanged); existing `validateBaseUrl` SSRF rule.
- Produces (used by Tasks 4–6, 9):
  - `PROVIDER_PRESETS` — ordered map, exactly:
    - `nvidia` → `baseUrl: "https://integrate.api.nvidia.com"`, `apiPrefix: "/v1"`
    - `deepseek` → `baseUrl: "https://api.deepseek.com"`, `apiPrefix: "/v1"`
    - `google` → `baseUrl: "https://generativelanguage.googleapis.com"`, `apiPrefix: "/v1beta/openai"`
    - `openai` → `baseUrl: "https://api.openai.com"`, `apiPrefix: "/v1"`
    - `custom` → `baseUrl: ""` (owner-typed; required for this preset), `apiPrefix: "/v1"`
    - every preset carries `defaults: { rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 }`
  - `getPreset(presetId)` → the preset, falling back to `custom` for unknown/empty ids
  - `normalizeBaseUrl(baseUrl, presetId = "custom")` → trims, strips trailing slashes, strips one trailing `/v1` segment (case-insensitive); for `google` also strips one trailing `/v1beta/openai`; returns `""` for empty input
  - `buildProviderUrl({ baseUrl, preset = "custom" }, endpoint)` → `${normalizeBaseUrl(baseUrl, preset)}${apiPrefix}${endpoint}` (endpoint always starts with `/`); used for `/chat/completions`, `/models` — replaces both hand-built URLs in the registry (chat currently misses `/v1`; test probe hardcodes `/v1/models`)
  - `defaultPurposeForModel(modelId, presetId = "custom")` → `"chat-strong"` when the id matches a strong hint (parameter-size tokens ≥ ~60B such as `70b|72b|90b|235b|253b|340b|405b|550b|671b`, or flagship names `deepseek-r1|deepseek-chat|deepseek-v3|gpt-4|gpt-5|o1|o3|ultra|opus|reasoning`), else `"chat-fast"`; the hint lists are exported as `STRONG_MODEL_HINTS` so tests pin them
  - Registry mapping/normalization: `mapRow` gains `preset` (fallback `custom`), `purpose` (validated to `chat-fast|chat-strong`, fallback `chat-fast`), `status` (`disabled` whenever `enabled === false`, else one of `healthy|suspect|down`, fallback `healthy`), `lastError`, `consecutiveFailures`, `lastCheckedAt`, `cooldownUntil`; `baseUrl` passes through `normalizeBaseUrl(row.base_url, row.preset)` on read
  - Registry `create`: accepts `preset` (unknown id → `Invalid preset`) and optional `purpose` (defaults to `defaultPurposeForModel(model, preset)`); normalizes `baseUrl` **before** `validateBaseUrl`; new columns in INSERT + RETURNING
  - Registry `update`: allows `preset` and `purpose` (validated like create); normalizes `baseUrl` with the effective preset (updated or existing); **fixes the pre-existing column omissions** — UPDATE RETURNING and `getById` SELECT now include `model` and all new columns
  - Registry `list`/`getChain`: SELECT the new columns; `getChain` keeps its existing ordering semantics (enabled tenant rows by priority/name, then enabled global rows) and still decrypts keys — health/purpose **selection** is Task 4's separate selector, so existing `getChain` tests keep passing with fixtures extended for the new fields

- [ ] **Step 1: Write failing tests** — `tests/ai-presets.test.js`: preset map contents (exact base URLs + apiPrefixes + defaults); `normalizeBaseUrl("https://x.com/v1/", "nvidia")` → `"https://x.com"`; `normalizeBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai", "google")` → `"https://generativelanguage.googleapis.com"`; `buildProviderUrl({ baseUrl: "https://x.com", preset: "nvidia" }, "/chat/completions")` → `"https://x.com/v1/chat/completions"` and the google variant → `"/v1beta/openai/chat/completions"`; `defaultPurposeForModel` pins (`"meta/llama-3.1-8b-instruct"` → chat-fast, `"deepseek-ai/deepseek-r1"` → chat-strong, `"qwen/qwen3-235b-a22b"` → chat-strong, unknown → chat-fast); `getPreset("nope")` → custom.
- [ ] **Step 2: Run** `npx vitest run tests/ai-presets.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `lib/ai/presets.js` per the contracts above (pure module, no I/O).
- [ ] **Step 4: Write failing registry tests** — extend `tests/ai-provider-registry.test.js`: create stores normalized `base_url` (`https://x.com/v1` input → `https://x.com` param) and the new columns; unknown preset throws; invalid purpose throws; update RETURNING includes `model` (assert the SELECT/RETURNING SQL contains `model`, `preset`, `purpose`, `status`); `mapRow` fallbacks when fixture rows lack the new fields (old fixtures keep working). Extend `tests/ai-providers-api.test.js` fake query to carry the new columns and assert the list response exposes `preset/purpose/status/lastError/consecutiveFailures` and never the key.
- [ ] **Step 5: Run** `npx vitest run tests/ai-presets.test.js tests/ai-provider-registry.test.js tests/ai-providers-api.test.js tests/ai-provider-chat.test.js` — Expected: PASS (existing suites updated intentionally only where SQL/column lists are asserted).
- [ ] **Step 6: Commit** — `feat(ai): provider presets, /v1-free base-URL convention and purpose/health columns in the registry`

### Task 4: Health + failover + purpose routing + probe cron + model events + admin health UI

**Files:**
- Create: `lib/ai/shared-registry.js`, `api/cron/provider-health.js`
- Modify: `lib/ai/provider-registry.js` (health recorders, selector, usage hook, `cannotAnswer` passthrough), `api/ai-providers.js` (events endpoint), `src/server.js` (cron + events routes), `public/admin.html`, `public/admin.js`, `public/platform-i18n.js` (ar + en)
- Test: `tests/ai-provider-health.test.js` (create), `tests/provider-health-cron.test.js` (create), `tests/ai-chat-handler-fallback.test.js` (extend)

**Interfaces:**
- Consumes: Task 1 tables/columns; Task 2 `insertLLMEvent`/`listLLMEvents`; Task 3 presets + URL builder + registry columns; `requireCron` (`src/server.js:341`); the existing cron route pattern (`/api/cron/followups`).
- Produces (used by Tasks 5–7, 9):
  - `createProviderRegistry({ query, validateBaseUrl, fetchImpl, recordEvent, onUsage })` — optional `recordEvent(event)` async sink and optional factory-level `onUsage({ tenantId, providerId, providerName, model, totalTokens })` hook (both failures swallowed + logged); per-call arguments of the same name override the factory-level ones
  - `recordProviderSuccess(providerId, { source = "call" } = {})` → `UPDATE ai_providers SET status='healthy', consecutive_failures=0, last_error=NULL, cooldown_until=NULL, last_checked_at=<now>`; when the previous status was `suspect` or `down`, emits `provider_restored`
  - `recordProviderFailure(providerId, { error, source = "call" } = {})` → sanitizes the error (`sanitizeProviderError`: collapse whitespace, strip anything matching `/(sk-|api[_-]?key|bearer)\S*/i`, truncate 200 chars — network errors → `"Connection failed"`), increments `consecutive_failures`, sets `last_error` + `last_checked_at`; `1` failure → `status='suspect'` + `provider_failure` event; `≥ 2` → `status='down'`, `cooldown_until = now + 5 min` (`PROVIDER_COOLDOWN_MS = 5 * 60 * 1000` exported) + `provider_down` event; a failure while already `down` refreshes the cooldown and emits `provider_failure`
  - `selectProviderChain({ tenantId, purpose = "chat-fast" })` → `getChain({ tenantId })` rows filtered to effective-healthy (drop `status === 'down'` while `cooldown_until > now`; drop `disabled`), then sorted: purpose match first, then tenant-before-global, then `priority ASC`, `name ASC`
  - `generateReplyWithProviders({ tenantId, args, checkRateLimit, purpose = "chat-fast", onUsage })` — selects via `selectProviderChain`; on each provider failure calls `recordProviderFailure` and immediately continues (failover); on success calls `recordProviderSuccess` and, when the response JSON carries `usage.total_tokens > 0` and an `onUsage` hook is in effect (per-call or factory-level), awaits `onUsage({ tenantId, providerId, providerName, model, totalTokens })` inside try/catch (never breaks the reply); passes through `cannotAnswer: Boolean(parsed.cannotAnswer)` in the result object
  - `probeProvider(id)` → 1-token ping: `POST buildProviderUrl(provider, "/chat/completions")` with body `{ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }`; success → `recordProviderSuccess(id, { source: "probe" })`; failure → `recordProviderFailure(id, { source: "probe" })`
  - `lib/ai/shared-registry.js` → `getSharedProviderRegistry()` singleton: `createProviderRegistry({ query, validateBaseUrl: validatePublicUrl-wrapper, fetchImpl: safeFetch, recordEvent: insertLLMEvent, onUsage: ({ tenantId, providerId, providerName, totalTokens }) => recordLLMUsage({ tenantId, tokens: totalTokens, provider: providerName }) })` with the same try/catch → mock fallback shape `api/chat.js` uses today; `api/chat.js` and `api/ai-providers.js` switch to this accessor (one shared instance everywhere)
  - Cron: `GET|POST /api/cron/provider-health` behind `requireCron` → `api/cron/provider-health.js` `providerHealthCronHandler` probes every provider with `status IN ('down','suspect')`, returns `{ probed, restored, stillDown }` (counts)
  - Admin events API: `GET /api/ai-providers/events?limit=&tenantId=&type=` → `{ events: [...] }` via `listLLMEvents` (admin-only, read-only)
  - Admin UI: AI Models list rows gain a health dot (`healthy` green / `suspect` amber / `down` red / `disabled` gray) + `lastError` title text, and the section gains a "recent model events" list (last 20 from the events endpoint: time, provider name, event type, detail). All new strings in ar + en.

- [ ] **Step 1: Write failing tests** — `tests/ai-provider-health.test.js` (registry-level, fake query + fake fetch + `recordEvent` spy): two consecutive failures → second UPDATE sets `status='down'` + `cooldown_until`, two `provider_failure` events + one `provider_down` event; success after suspect → `provider_restored` + counters reset; `selectProviderChain` drops a `down` provider inside its cooldown, includes it after expiry (inject fake clock via param `now`), and orders `chat-fast` before `chat-strong` while keeping tenant-before-global inside each purpose group; `generateReplyWithProviders` failover: provider 1 returns HTTP 500, provider 2 succeeds → reply from provider 2, failure recorded for provider 1, success for provider 2, `onUsage` called once with response `usage.total_tokens`; `cannotAnswer: true` in model JSON surfaces on the result; probe success/failure paths hit `/v1/chat/completions` with `max_tokens: 1`. `tests/provider-health-cron.test.js`: both verbs without secret → 401 `CRON_UNAUTHORIZED`; with `CRON_SECRET` → probes only `down`/`suspect` rows and returns counts. Extend `tests/ai-chat-handler-fallback.test.js`: primary 500 → turn still completes from provider 2 (Review Focus #2, web pin) and the flip is visible via the recorded events.
- [ ] **Step 2: Run** `npx vitest run tests/ai-provider-health.test.js tests/provider-health-cron.test.js tests/ai-chat-handler-fallback.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — registry recorders/selector/probe per contracts; `lib/ai/shared-registry.js`; switch `api/chat.js` + `api/ai-providers.js` to the shared accessor; cron handler + route registration next to `/api/cron/followups`; events endpoint handler + route; admin UI health dot + events list (classic-script patterns, no inline handlers).
- [ ] **Step 4: Run** `npx vitest run tests/ai-provider-health.test.js tests/provider-health-cron.test.js tests/ai-chat-handler-fallback.test.js tests/ai-providers-api.test.js tests/cron-auth.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(ai): health tracking, failover, purpose routing, probe cron and model events`

### Task 5: Add-model flow — discovery + batch create + admin UI (preset + name + key + ticks only)

**Files:**
- Modify: `api/ai-providers.js` (three new handlers), `src/server.js` (routes), `public/admin.html`, `public/admin.js`, `public/platform-i18n.js` (ar + en)
- Test: `tests/ai-provider-discovery.test.js` (create), `tests/admin-ai-providers.test.js` (extend)

**Interfaces:**
- Consumes: Task 3 `PROVIDER_PRESETS`/`getPreset`/`normalizeBaseUrl`/`buildProviderUrl`/`defaultPurposeForModel`; `registry.create`; `validatePublicUrl` + `createSafeFetch`; `requireAdmin` + `auditAdmin`; `API_KEY_MASK`.
- Produces (used by the admin UI; acceptance criterion 3):
  - `GET /api/ai-providers/presets` → `{ presets: [{ id, baseUrl, apiPrefix, defaults, requiresBaseUrl }] }` (`requiresBaseUrl: true` only for `custom`)
  - `POST /api/ai-providers/discover` `{ preset, baseUrl?, apiKey }` → resolves the effective base URL (preset's own URL, or the validated custom one), calls `GET buildProviderUrl(effective, "/models")` with `Authorization: Bearer <key>` through the safe fetch, returns `{ models: [{ id }] }` (ids only, deduped, sorted); never persists the key, never echoes it; upstream/network failure → 400 `{ error: { code: "DISCOVERY_FAILED" } }` (generic, sanitized); missing preset/apiKey or custom-without-baseUrl → 400 `VALIDATION_FAILED`
  - `POST /api/ai-providers/batch` `{ tenantId, preset, baseUrl?, apiKey, name, models: string[] }` → one `registry.create` per selected model, in selection order: `name = "<name> - <modelId>"` (409 `PROVIDER_NAME_TAKEN` with the model id on duplicate), `priority = 100 + index`, preset defaults for `rateLimitRpm/rateLimitTpm/monthlyBudgetUsd`, `purpose = defaultPurposeForModel(modelId, preset)`, normalized/validated `baseUrl`; response 201 `{ providers: [masked], failed: [{ model, error: "PROVIDER_NAME_TAKEN" | "INVALID_BASE_URL" }] }`; audited `"ai-provider.batch-create"`; empty `models` array → 400
  - Admin UI: the AI Models section gains an "Add models" flow above the collapsed Advanced form: preset select (default `nvidia`), name input, API key password input (`autocomplete="off"`), base-URL input revealed only for `custom`, "اكتشاف الموديلات" button → renders a checkbox list of discovered models with a purpose tag (`chat-fast`/`chat-strong`) per row (editable via a small select) → "إضافة" submits `batch` and refreshes the list. Existing single-provider create form stays collapsed under Advanced and untouched. All strings ar + en.

- [ ] **Step 1: Write failing tests** — `tests/ai-provider-discovery.test.js` (HTTP-level with mocked safe fetch, like `tests/ai-providers-api.test.js`): all three routes 401 without admin; presets list shape; discover with preset+nvidia returns model ids from the mocked `/v1/models` response and never contains the key in the response or in any fetch URL other than the provider's; discover with a bad key / non-JSON upstream → 400 `DISCOVERY_FAILED` with no upstream body leakage; custom preset without baseUrl → 400; `http://` or private-range custom baseUrl → 400 (SSRF); batch with `["m-small","m-big"]` creates two rows with priorities 100/101, purposes `chat-fast`/`chat-strong`, preset stored, masked response; duplicate resulting name → 409 + `failed` entry; batch with zero models → 400; **acceptance criterion 3 pin**: a batch request carrying ONLY `{ tenantId, preset, apiKey, name, models }` succeeds — no other field required.
- [ ] **Step 2: Run** `npx vitest run tests/ai-provider-discovery.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — handlers in `api/ai-providers.js` + routes (`POST /api/ai-providers/discover`, `POST /api/ai-providers/batch`, `GET /api/ai-providers/presets`) with `requireAdmin` + `auditAdmin`; admin UI flow in `admin.html`/`admin.js` (extend the `tests/admin-ai-providers.test.js` wiring harness: form fields exist, submit POSTs `/api/ai-providers/batch`, discovered list renders from the stubbed discover response); i18n keys.
- [ ] **Step 4: Run** `npx vitest run tests/ai-provider-discovery.test.js tests/admin-ai-providers.test.js tests/ai-providers-api.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(admin): one-flow add-model — preset discovery, batch create, purpose defaults`

### Task 6: Usage persistence fix + hydration + daily caps enforced on both paths

**Files:**
- Modify: `lib/llm/cost-tracking.js`, `api/chat.js`, `lib/conversation/handler.js`, `api/admin-usage.js`, `tests/llm-cost-tracking.test.js` (extend), `tests/admin-usage.test.js` (extend)
- Test: `tests/usage-rate-limit-enforcement.test.js` (create)

**Interfaces:**
- Consumes: Task 1 `llm_events`; Task 2 `insertLLMEvent`/`listLLMEvents`; Task 4 `onUsage` hook (the shared registry already calls `recordLLMUsage`); existing `checkRateLimit(tenantId)` → `{ limited, reason }` and `recordLLMUsage({ tenantId, tokens, provider, cost })` contracts (unchanged signatures — existing `tests/llm-cost-tracking.test.js` keeps passing).
- Produces (used by Task 11 UI):
  - **`persistUsageToDB` fix:** `recordLLMUsage` persists only the **per-call delta** `{ tokens, messages: 1, cost, byProvider: { [provider]: tokens } }` with `ON CONFLICT (tenant_id, date) DO UPDATE SET tokens = llm_usage.tokens + EXCLUDED.tokens, messages = llm_usage.messages + EXCLUDED.messages, cost = llm_usage.cost + EXCLUDED.cost, by_provider = llm_usage.by_provider || EXCLUDED.by_provider` (removes the cumulative-params double count and the `'{}' ||` broken merge). Memory fallback on DB failure keeps storing the cache's cumulative entry (cache stays the source of truth for today).
  - **Hydration:** `getUsageStats`/`checkRateLimit` lazily hydrate today's row from `llm_usage` into `usageCache` at most once per tenant per process (`hydratedTenants` Set; DB-backend only, best-effort try/catch). After a cold start, caps see the DB-persisted totals, not zeros.
  - **Web path enforcement (`api/chat.js`):** immediately before the provider call — `const limit = await checkRateLimit(canonicalTenantId); if (limit.limited) { insertLLMEvent({ tenantId, eventType: "rate_limit_exceeded", detail: limit.reason }) (try/catch); skip the registry call }` and fall through to the deterministic `createAiAdapter()` reply exactly like the no-providers path. The turn is persisted normally; the customer never sees an error.
  - **Channel path enforcement (`lib/conversation/handler.js`):** same check before `hybridProcess`; when limited, run `getRuleBasedResponse({ message, quickReply, state, template })` directly (rule engine only — the LLM branch never runs), insert the same event, and continue with the normal lead/handoff/save flow on that rule result.
  - **Usage & Cost visibility (`api/admin-usage.js`):** `adminMonthlyUsageHandler` adds `rateLimitedEvents` per tenant for the month — `listLLMEvents({ eventType: "rate_limit_exceeded", from: "<month>-01T00:00:00.000Z", to: "<last-day>T23:59:59.999Z", limit: 500 })` grouped by `tenantId`.

- [ ] **Step 1: Write failing tests** — `tests/usage-rate-limit-enforcement.test.js`: (a) **double-count pin** — with a fake `lib/database.js` query capturing the upsert params, two `recordLLMUsage` calls of 500 tokens each send a 500-token delta the second time (not 1000) and the upsert SQL contains `llm_usage.tokens + EXCLUDED.tokens` and `llm_usage.by_provider || EXCLUDED.by_provider`; (b) **hydration pin** — seed a DB row with today's tokens above the cap, fresh cache → `checkRateLimit` returns `{ limited: true, reason: "TOKEN_LIMIT_EXCEEDED" }`; (c) web handler with a stubbed `checkRateLimit` returning limited → provider registry `generateReplyWithProviders` is **never called**, a deterministic reply is returned, an `insertLLMEvent` `rate_limit_exceeded` row is written, response is 200; (d) channel handler same — `hybridProcess`'s LLM branch never runs (stub asserts the shared registry was not consulted), rule reply returned, event written; (e) `adminMonthlyUsageHandler` reports `rateLimitedEvents` only for in-month events. Extend `tests/llm-cost-tracking.test.js` where the cumulative upsert params are asserted.
- [ ] **Step 2: Run** `npx vitest run tests/usage-rate-limit-enforcement.test.js tests/llm-cost-tracking.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — the cost-tracking fix + hydration; wire both call sites (event inserts best-effort try/catch + `logError`); add `rateLimitedEvents` to the monthly usage handler.
- [ ] **Step 4: Run** `npx vitest run tests/usage-rate-limit-enforcement.test.js tests/llm-cost-tracking.test.js tests/ai-chat-handler-fallback.test.js tests/conversation-handler.test.js tests/admin-usage.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(usage): per-call usage persistence, cache hydration and daily caps enforced on both chat paths`

### Task 7: Channel path onto the shared pool — hybrid engine rewired (env chain = bootstrap only)

**Files:**
- Create: `lib/ai/provider-rate-limit.js` (move `getProviderRateLimitStore` + `checkProviderRateLimit` out of `api/chat.js`)
- Modify: `lib/llm/hybrid-engine.js`, `lib/conversation/handler.js` (pass `tenantId`), `api/chat.js` (import the moved rate-limit helpers), `tests/llm-hybrid-engine.test.js`, `tests/conversation-handler.test.js`, `tests/ai-chat-handler-fallback.test.js` (imports)
- Test: `tests/hybrid-shared-pool.test.js` (create)

**Interfaces:**
- Consumes: Task 4 shared registry (`selectProviderChain`, `generateReplyWithProviders` with `onUsage` + `recordEvent` already wired), Task 6 rate-limit helpers; existing `lib/llm/registry.js` env chain (`registerProvider`/`getFirstAvailableProvider`) stays as bootstrap.
- Produces (completes the one-pool ruling; acceptance criterion 4 on the channel path):
  - `hybridProcess({ message, quickReply, state, template, history, tenantId })` and `getLLMResponse({ message, state, template, history, tenantId })` gain a required-for-LLM `tenantId` (rule-engine behaviour is unchanged without it)
  - `getLLMResponse` LLM acquisition order: (1) `shared.selectProviderChain({ tenantId, purpose: "chat-fast" })` — non-empty → `shared.generateReplyWithProviders({ tenantId, purpose: "chat-fast", args: { messages, systemPrompt }, checkRateLimit: (provider) => checkProviderRateLimit(provider, tenantId) })`; (2) empty chain → legacy env path (`getFirstAvailableProvider()` + `provider.chat(...)`) exactly as today, with usage recorded via `recordLLMUsage` when the provider returns `usage.total_tokens > 0`; (3) both unavailable → throw (caller falls back to the rule result, unchanged)
  - The moved `lib/ai/provider-rate-limit.js` keeps the exact same store/key semantics (`provider:<tenantId>:<providerId>`); `api/chat.js` re-exports for backward compatibility with its existing tests
  - `extractDataWithLLM`/`summarizeWithLLM` stay env-based (dormant helpers, out of scope)

- [ ] **Step 1: Write failing tests** — `tests/hybrid-shared-pool.test.js`: with a stubbed shared registry returning a chain + a reply, `hybridProcess` on a trigger question returns `{ source: "llm", reply: <stub> }` and called `generateReplyWithProviders` with the message's tenantId and `purpose: "chat-fast"`; empty chain + registered env provider → the env provider is used (existing env tests keep passing); both empty → rule result with `source: "rule"`; **channel failover pin** — stubbed registry fails provider 1, serves from provider 2 → the handler's returned reply comes from provider 2 and `recordProviderFailure` was called for provider 1 (Review Focus #2, channel pin); `recordLLMUsage` called once with the response usage on the env path.
- [ ] **Step 2: Run** `npx vitest run tests/hybrid-shared-pool.test.js tests/llm-hybrid-engine.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — move the rate-limit helpers; rewire `getLLMResponse`/`hybridProcess`; pass `tenantId: resolvedTenantId` from `lib/conversation/handler.js`; update `api/chat.js` imports.
- [ ] **Step 4: Run** `npx vitest run tests/hybrid-shared-pool.test.js tests/llm-hybrid-engine.test.js tests/conversation-handler.test.js tests/ai-chat-handler-fallback.test.js tests/knowledge-llm.test.js` — Expected: PASS. Then **full suite once** `npm test` — Expected: green.
- [ ] **Step 5: Commit** — `feat(ai): channel path on the shared provider pool with env bootstrap fallback`

### Task 8: `lib/llm/guardrails.js` — prompt contract, context injection, deterministic post-checks

**Files:**
- Create: `lib/llm/guardrails.js`
- Test: `tests/llm-guardrails.test.js` (create — the core of the LLM guardrail suite)

**Interfaces:**
- Consumes: `searchKnowledge({ tenantId, query, limit })` (via an injectable function — the pure helpers take results directly); the existing `OFF_TOPIC_PATTERN` from `lib/conversation/intents.js:8` (reuse by export, do not duplicate); Task 2 `insertLLMEvent`.
- Produces (consumed by Task 9 wiring, grown by Task 10/11 cases):
  - `ASK_AND_LEARN_REPLY = "تمام، سجّلت سؤالك — هسأل الفريق وأرجعلك بأسرع وقت 👍"` (exact constant, pinned by test)
  - `buildGuardrailSystemPrompt({ companyName, industry = "real-estate", contextBlock })` → Arabic contract containing, in order: identity = assistant of **`companyName`** (never "YS AI"), Egyptian dialect by default + mirror the client's dialect when detectable, answer **only** from the supplied context block, never invent prices/availability/dates/unit-ids, never mention competitors, off-topic refusal `أنا هنا أساعدك في عقارات <companyName> فقط` (industry word swapped per `industry` map), ask exactly one question when information is missing, and the JSON output contract `{ reply, extracted, isComplete }` extended with: if the answer is not in the context, return `{ "reply": "", "cannotAnswer": true }` — never guess
  - `buildContextBlock({ results, files, maxChars = 4000 })` → bounded Arabic block from `searchKnowledge` output: one line per catalogue row (name + price + location + key fields), one excerpt per chunk, manual Q&A rows rendered as `س: … / ج: …`; silently truncates at `maxChars`; returns `""` when nothing matched (the prompt then instructs cannotAnswer)
  - `injectTenantContext({ tenantId, query, limit = 5, searchKnowledge = default })` → `{ block, matched, results }` by calling `searchKnowledge` (rows + chunks already include the manual Q&A file)
  - `normalizeDigits(text)` → Arabic-Indic `٠-٩` → `0-9` (shared by grounding + tests)
  - `checkGrounding({ reply, contextText })` → `{ ok, violations }` — every numeric token (after digit normalization, tolerating thousands separators) and every date token (`YYYY-MM-DD`, `DD/MM/YYYY`, Arabic month names) and every unit-id-like token (`(شقة|وحدة|unit|apt)[\s-]*#?[\w-]+`) appearing in the reply must appear in `contextText`; each miss is `{ type: "number" | "date" | "unit", value }`
  - `checkOffTopic(reply)` → `{ ok, violations }` using the shared `OFF_TOPIC_PATTERN`
  - `checkArabic(reply)` → `{ ok, violations }` — reply must contain Arabic script (`/[\u0600-\u06FF]/`)
  - `evaluateGuardrails({ reply, contextText })` → `{ ok, violations }` running all three
  - `recordGuardrailViolation({ tenantId, providerName, model, violations })` → best-effort `insertLLMEvent({ eventType: "guardrail_violation", detail: JSON of violation types + first offending values (≤ 200 chars) — never the full reply, never the prompt })`

- [ ] **Step 1: Write failing tests** — `tests/llm-guardrails.test.js` (pure, no mocks needed except `recordGuardrailViolation`'s sink): prompt contract contains the tenant company name, does NOT contain "YS AI", contains the context block, the cannotAnswer instruction, the one-question rule and the refusal phrase with the company name; `buildContextBlock` renders row/chunk/manual-Q&A fixtures and truncates at `maxChars`; grounding: reply citing a price present in context → ok; reply with an invented `3,500,000` (and Arabic-Indic `٣٥٠٠٠٠٠`) → violation with the normalized value; date and unit-id cases both ways; off-topic: `"اعملي موقع"` → violation; Arabic check: English-only reply → violation; `evaluateGuardrails` aggregates; `recordGuardrailViolation` writes the sanitized event (spy sink) and swallows sink errors.
- [ ] **Step 2: Run** `npx vitest run tests/llm-guardrails.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the module exactly per contracts (pure first, `injectTenantContext` imports `searchKnowledge` with injectable override for tests).
- [ ] **Step 4: Run** `npx vitest run tests/llm-guardrails.test.js tests/conversation-intents.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(llm): shared guardrail layer — prompt contract, tenant context injection, grounding/off-topic/dialect post-checks`

### Task 9: Guardrail wiring + ask-and-learn capture on both paths

**Files:**
- Create: `lib/knowledge/gaps.js` (`recordKnowledgeGap` only in this task)
- Modify: `api/chat.js`, `lib/conversation/handler.js`, `lib/llm/hybrid-engine.js`, `lib/ai/provider-registry.js` (none — `cannotAnswer` passthrough already shipped in Task 4)
- Test: `tests/guardrail-wiring.test.js` (create), `tests/ai-chat-handler-fallback.test.js` + `tests/conversation-handler.test.js` (extend)

**Interfaces:**
- Consumes: Task 8 guardrails; Task 2 `createKnowledgeGap`; existing `createNotification` (`type: "knowledge_gap"` already allowed by migration v6); the registry result's `cannotAnswer`; `FALLBACK_ANSWER`/rule engine as the deterministic fallback.
- Produces:
  - `recordKnowledgeGap({ tenantId, question, channel = "web", leadId = null, conversationId = null })` → best-effort: `createKnowledgeGap(...)` then `createNotification({ tenantId, type: "knowledge_gap", title: "سؤال محتاج إجابة من فريقك", body: question.slice(0, 200) })`; any failure is logged and returns null — never breaks the chat turn
  - **Web path (`api/chat.js`):** before the registry call, build the prompt via guardrails — `const context = await injectTenantContext({ tenantId, query: promptText })` and `systemPrompt: buildGuardrailSystemPrompt({ companyName: config.companyName || config.name, industry: config.industry, contextBlock: context.block })` (replaces `buildSystemPrompt(template)` for the provider path; the deterministic adapter keeps its own behaviour). After a **registry** (LLM) result: `cannotAnswer === true` → reply becomes `ASK_AND_LEARN_REPLY` + `recordKnowledgeGap({ tenantId, question: promptText, channel: "web", leadId: session?.leadId || null })`; otherwise `evaluateGuardrails({ reply, contextText: context.block })` not-ok → discard the LLM reply and run the deterministic `createAiAdapter()` result instead + `recordGuardrailViolation(...)`. Violations and gaps are best-effort — the reply contract `{ reply, quickReplies, state, extracted, isComplete, leadId }` is unchanged
  - **Channel path (`lib/llm/hybrid-engine.js` + `lib/conversation/handler.js`):** `getLLMResponse` gains `{ companyName, industry, tenantId }` — it injects tenant context for the message and runs the same post-checks; on violation it throws an internal `GuardrailViolationError`; `hybridProcess` catches it, records the `guardrail_violation` event itself via `recordGuardrailViolation` (it holds `tenantId` + the provider info), and returns `{ ...ruleResult, source: "rule", guardrailViolation: true }` — the handler needs no special-case branch for violations. On `cannotAnswer` `hybridProcess` returns `{ ...ruleResult, source: "rule", cannotAnswer: true, question: text }` and the handler swaps the reply to `ASK_AND_LEARN_REPLY` + `recordKnowledgeGap({ tenantId, question: text, channel: adapter.name, leadId: session.leadId || null, conversationId: <the persisted inbound row's id when saveConversation returns one, else null> })`. The tenant's configured greeting override still wins on intro turns
  - In both paths the rule engine stays first; the guardrails only ever gate the LLM branch

- [ ] **Step 1: Write failing tests** — `tests/guardrail-wiring.test.js` with a stubbed shared registry: (a) LLM reply inventing a price not in the injected context → customer sees the deterministic adapter reply, `guardrail_violation` event written, reply 200; (b) LLM reply fully grounded in the injected context → served verbatim; (c) `cannotAnswer: true` → `ASK_AND_LEARN_REPLY` returned, one `knowledge_gaps` row + one `knowledge_gap` notification for the tenant; a notification write failure does not break the reply; (d) channel handler via stubbed hybrid: same three outcomes; greeting override still applied on intro; (e) no tenant knowledge files → context block empty and an LLM `cannotAnswer` still produces the gap. Extend the two handler suites where systemPrompt construction is asserted.
- [ ] **Step 2: Run** `npx vitest run tests/guardrail-wiring.test.js tests/ai-chat-handler-fallback.test.js tests/conversation-handler.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — `lib/knowledge/gaps.js` recorder; wire both call sites exactly as specified.
- [ ] **Step 4: Run** `npx vitest run tests/guardrail-wiring.test.js tests/ai-chat-handler-fallback.test.js tests/conversation-handler.test.js tests/knowledge-llm.test.js tests/llm-hybrid-engine.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(llm): guardrails + ask-and-learn wired into web and channel chat paths`

### Task 10: Gap management + close flow + admin/portal gap APIs

**Files:**
- Create: `api/admin-knowledge-gaps.js`, `api/portal/gaps.js`, tests fixture `tests/fixtures/llm-guardrail-cases.json` (empty array seed)
- Modify: `lib/knowledge/gaps.js` (close orchestration + case writer), `src/server.js` (routes), `tests/helpers/mock-db.js` (Task 2 exports already cover the data functions)
- Test: `tests/knowledge-gaps-api.test.js` (create)

**Interfaces:**
- Consumes: Task 2 gap data functions; `ensureManualKnowledgeFile`/`upsertManualKnowledgeRow` (`lib/knowledge/service.js`); `requireAdmin` + `auditAdmin`; `requireTenantUser`; `searchKnowledge` (manual rows are searchable rows).
- Produces (used by Task 11 dashboards; spec §5.7):
  - `closeKnowledgeGapWithAnswer({ tenantId, gapId, answer, answeredBy })` → order matters: load the tenant-bound gap (null → null), `upsertManualKnowledgeRow({ tenantId, question, answer })` **first**, then `closeKnowledgeGap(...)`, then `maybeAddGuardrailCase({ question, answer })`; returns the closed gap or null
  - `maybeAddGuardrailCase({ question, answer })` → sanitized case `{ question, answer, addedAt }` appended to `tests/fixtures/llm-guardrail-cases.json` **only when that file already exists and is writable** (dev/CI suite growth; production no-ops with a log — the repo never depends on a runtime-writable tests dir). Sanitization: strip email/phone-like sequences, replace the tenant name with `[الشركة]`, cap both fields at 300 chars
  - Admin routes: `GET /api/admin/knowledge-gaps?tenantId=&status=&from=&to=&limit=` → `{ gaps, summary }` (`summary` = `summarizeKnowledgeGaps` when tenantId given, otherwise `{ opened, closed, open, avgTimeToAnswerMs }` computed across tenants); `POST /api/admin/knowledge-gaps/:id/close { answer }` → 200 closed gap, audited `"knowledge-gap.close"`; unknown id → 404
  - Portal routes (mounted under `requireTenantUser`): `GET /api/portal/knowledge/gaps` → own tenant's `{ gaps, summary }`; `POST /api/portal/knowledge/gaps/:id/close { answer }` → own tenant only — **another tenant's gap id answers 404 exactly like a missing one** (Review Focus #5 pin)
  - The guardrail suite (Task 11) treats `tests/fixtures/llm-guardrail-cases.json` entries as additional adversarial/grounding cases so the suite grows from real questions

- [ ] **Step 1: Write failing tests** — `tests/knowledge-gaps-api.test.js`: all routes 401 without the right session (admin vs portal); portal lists only the session tenant's gaps and ignores a `?tenantId=` override; closing another tenant's gap via the portal → 404 (seed two tenants); admin can list across tenants and close any gap; a successful close (a) writes the answer into the tenant's manual Q&A file and (b) it is findable through `searchKnowledge` for that tenant; `maybeAddGuardrailCase` writes a sanitized entry to the fixture file when it exists (temp file in test) and no-ops when it doesn't; admin close writes an `admin_audit_log` row.
- [ ] **Step 2: Run** `npx vitest run tests/knowledge-gaps-api.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — close orchestration + case writer in `lib/knowledge/gaps.js`; the two routers; register routes in `src/server.js` (admin next to the other admin routes with `leadsRateLimit, requireAdmin`; portal next to `/api/portal/knowledge`).
- [ ] **Step 4: Run** `npx vitest run tests/knowledge-gaps-api.test.js tests/portal-knowledge.test.js tests/guardrail-wiring.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(knowledge): gap close flow writing tenant manual Q&A + admin/portal gap APIs`

### Task 11: Learning-loop dashboards + portal value snapshot + i18n + docs

**Files:**
- Modify: `public/admin.html`, `public/admin.js`, `public/portal/index.html`, `public/portal/portal.js`, `public/platform-i18n.js` (ar + en), `api/portal/analytics.js`, `docs/FEATURE_STATUS.md`, `README.md`
- Test: `tests/portal-value-snapshot.test.js` (create), `tests/admin-dashboard.test.js` + `tests/portal-frontend.test.js` (extend)

**Interfaces:**
- Consumes: Task 10 gap APIs; Task 6 `rateLimitedEvents` in the monthly usage payload; Task 4 model events; `getLeads`, `listLLMUsageInRange`, `summarizeKnowledgeGaps` via db-service; the portal source-safety rules.
- Produces (spec §5.7):
  - `GET /api/portal/value-snapshot?month=YYYY-MM` (in `api/portal/analytics.js`, session tenant only) → `{ month, answeredInstantlyPct, gapsOpened, gapsClosed, hotLeads }` — gaps from `summarizeKnowledgeGaps` over the month bounds (same `monthBounds` logic as the admin usage handler); `hotLeads` = tenant leads created in the month with `classifyScore ≥ Hot`; `answeredInstantlyPct` = the tenant's LLM `messages` for the month from `llm_usage` being 0 → `100`, else `Math.max(0, Math.round(100 * (1 − gapsOpened / messages)))` (documented honestly in the UI note: "نسبة الإجابات الفورية من رسائل الذكاء الاصطناعي")
  - Admin Clients detail: "الفجوات المعرفية" panel — open/closed counts + avg time-to-answer + gap list + inline close form (uses the Task 10 admin APIs, tenant-filtered)
  - Admin Usage & Cost: renders the `rateLimitedEvents` column/footnote from Task 6
  - Portal Knowledge section: "أسئلة محتاج إجابتك" gaps panel (list + close form) via the portal gap APIs; Portal Overview: value snapshot strip (4 cards) via the new endpoint
  - i18n: every new string in **both** `ar` and `en`; docs updated with real figures

- [ ] **Step 1: Write failing tests** — `tests/portal-value-snapshot.test.js`: session-scoped endpoint (401 without session; a `?tenantId=` of another tenant is ignored); seeded gaps + leads + usage → the four numbers correct, month clamping identical to the admin handler. Extend `tests/admin-dashboard.test.js`: gaps panel renders open/closed/avg + close form wired to the admin API; Usage table renders `rateLimitedEvents`; i18n contract covers every new `admin.*` key in ar + en. Extend `tests/portal-frontend.test.js`: value strip + gaps panel render from stubbed API using `textContent`-only DOM ops (existing source-safety test must stay green unchanged); every new `portal.*` key exists in ar + en.
- [ ] **Step 2: Run** `npx vitest run tests/portal-value-snapshot.test.js tests/admin-dashboard.test.js tests/portal-frontend.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — endpoint + panels + i18n keys; docs (`docs/FEATURE_STATUS.md` Working entries for the model pool, guardrails, gaps; README admin/portal sections).
- [ ] **Step 4: Run** — Expected: PASS. Then **full suite once** `npm test` — Expected: green (baseline 1662 + all new tests). Then `npm run eval` — Expected: exit 0 (deterministic gate unchanged).
- [ ] **Step 5: Commit** — `feat(loop): gaps dashboards, portal value snapshot and bilingual i18n with docs`

---

## Self-Review Notes

- Spec coverage: §5.5 (Tasks 3–7: presets, base-URL convention, add-model flow, health/failover/probe, purpose routing, usage + caps wired into both paths, one-pool ruling), §5.6 (Tasks 8–9: shared guardrail layer on both call sites, context injection, grounding/off-topic/dialect post-checks, ask-and-learn), §5.7 (Tasks 10–11: gaps dashboard admin+portal, suite growth via sanitized cases, value snapshot). §8 criteria: 3 → Task 5 test, 4 → Tasks 4 + 7 pins, 5 → Tasks 8/9/11, 6 → Task 8 off-topic + Task 9 wiring, 8 → unchanged eval + new guardrail suite, 9 → Task 6.
- Signature consistency: `hybridProcess`/`getLLMResponse` gain `tenantId` (required for the LLM branch only); `generateReplyWithProviders` gains `purpose`/`onUsage` as optional additions — the web call site's existing contract is unchanged; data-layer names identical across `lib/db-service.js`, `lib/memory-store.js` and `tests/helpers/mock-db.js`.
- Review Focus lines 1–5 each have their pinning tests inside Tasks 8/9/11, 4+7, 6, 6, 10 respectively.
- Deferred deliberately (documented, not silently dropped): `extractDataWithLLM`/`summarizeWithLLM` stay env-based (dormant); embedding-capable purpose tags arrive with Phase 5 ingestion work; production Neon migration v7 is applied manually after owner approval.
- Proportion: signatures + test intents only; no implementation transcripts.
