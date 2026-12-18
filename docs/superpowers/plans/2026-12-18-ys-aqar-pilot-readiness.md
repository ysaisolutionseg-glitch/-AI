# YS Aqar Pilot Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make YS Aqar pilot-ready by fixing deterministic conversation quality, adding server-side web chat persistence, hardening channels, introducing a structured catalog model, and enabling human takeover — all without LLM, no new paid services, on the existing Copper City identity (PR #2 merged).

**Architecture:** Extend existing Node/Express ESM codebase with additive migrations. Reuse 90% of current code (security, rate limiting, provider registry, knowledge import, scoring, handoff, follow-up scheduler, email/webhook delivery). Add only: intent layer, web chat persistence, channel dedupe/media, catalog v1 tables/tools, session pause flag, and deterministic fallbacks. LLM stays opt-in at the very end.

**Tech Stack:** Node 20 ESM, Express 5, Neon Postgres (pg), Vitest, Vercel. Channels: web widget, WhatsApp, Telegram. Phase: pre-launch, zero budget, first pilots soon.

**Spec:** `docs/superpowers/specs/2026-12-18-ys-aqar-pilot-readiness-design.md` (read it before Task 1 — it carries the rationale, the measured contrast table and the copy that is binding).

## Global Constraints

- The platform keeps its own palette: `--dalil-teal #00dcc8`, `--dalil-cyan #27bdf5`, midnight `#061525`. The platform's CTA stays teal.
- The product colour is **Copper City**: `--ys-aqar-accent: #ffb020`, `--ys-aqar-accent-strong: #f07d19`, `--ys-aqar-accent-tint: rgba(255, 176, 32, 0.14)`, `--ys-aqar-accent-glow: rgba(255, 176, 32, 0.55)`. Mark gradient `#FFC24A → #F97316`; favicon `#FFB020`.
- **Never place light text on the accent** — mist on `#ffb020` is 1.67:1. Accent-filled surfaces use midnight text (10.24:1).
- Every new string exists in `public/platform-i18n.js` for **both** `ar` and `en`, and the static HTML fallback equals the Arabic dictionary value (the existing parity guard enforces this).
- The preview keeps its **"معاينة توضيحية / Illustrative preview"** disclosure visible at all times.
- The preview states **no digits, no prices, no unit counts, no customer names**, in either language, and **no emoji** (`tests/aqar-page.test.js` forbids emoji in the page HTML, and the parity guard forces the dictionary to match).
- The preview's assistant lines are the product's real behaviour (the real-estate template in `lib/templates/index.js`), and the final assistant line is written in the **future tense** ("I will look through…") — it never claims units were found.
- **Zero new paid services.** Free tiers only. Every external dependency sits behind an adapter + env flag.
- **Do not weaken existing security** work (webhook secrets, shared rate limiting, SSRF guard, tenant binding in chat). Every new endpoint is tenant-scoped and validated.
- **No unrelated refactors.** Keep existing tests green. Add Vitest tests for every feature.
- Code, comments, docs, commits in English. Bot and dashboard user-facing strings stay Arabic (bot in Egyptian dialect).
- The LLM must never originate prices, installments, dates, or unit IDs. They come from catalog data or deterministic code, and a grounding check verifies them.
- Free LLM providers: assume ~40 RPM limits, random failures, weak JSON compliance, and that data may be used by the provider.
- Phase-gated: each phase tests pass before next. Owner approval before deployment.
- Schema changes via migration only: `npm run migrate` is a deploy step; runtime verifies version.

## Review Focus

| Input / Failure Mode | Reasonable Expectation | Pinned Test |
|---|---|---|
| Arabic budget written as `مليونين` / `اتنين مليون` / `نص مليون` / `2.5M` / `500k` / word ranges | Parsed to correct numeric values (2M, 2.5M, 500K, ranges); floor rejects bare `2.5` as not-ready | `tests/budget.test.js` new cases |
| Greeting `السلام عليكم` / `مرحبا` / `hi` at intro and mid-flow | Acknowledged with rotation, `greetingCount` increments, state unchanged, same question re-asked | `tests/conversation-engine.test.js` new cases |
| Correction `خطأ` / `عدلت` at summary or mid-flow | Summary → edit mode with quickReplies of filled fields; mid-field → overwrite allowed | `tests/conversation-engine.test.js` new cases |
| Off-topic `اعملي موقع` / `برمجة` at any step | Polite redirect + re-ask current question; **nothing stored** in extracted data | `tests/security.test.js` new cases |
| Repeated identical bad input (3×) | 1st: same + quickReplies; 2nd: paraphrase + quickReplies + skip; 3rd: handoff offer | `tests/conversation-engine.test.js` new cases |
| Knowledge hijack: `كاميليا` at name step | Name extracted, no knowledge answer triggered | `tests/knowledge-answer.test.js` new cases |
| Web chat `/api/chat` | Persists `conversations` rows + `channel_session.state`; on completion calls `saveLead`; no abandoned chat data loss | `tests/chat-handler.test.js` new cases |
| Widget `/api/widget/lead` | Origin check against tenant `allowed_origins`; `Idempotency-Key` header dedupe; `409` on duplicate | `tests/widget.test.js` new cases |
| WhatsApp/Telegram dedupe | Duplicate `external_message_id` ignored; media-only → Arabic redirect; tenant greeting parity | `tests/channel-integration.test.js` new cases |
| Catalog import → units table | Dry-run per-row report; upsert by `external_id`; missing rows → `reserved`; `last_synced_at` | `tests/knowledge-service.test.js` new cases |
| Catalog search + tools | Structured filters + OR/synonyms; `paymentCalc` / `compareUnits` return numbers only | `tests/knowledge-search.test.js` new cases |
| Human takeover pause | Session `bot_paused` flag respected by channel adapters; admin PATCH API toggles it | `tests/takeover.test.js` new cases |
| LLM (when enabled) | Extraction/phrasing only; JSON schema + validators; merge not replace; grounding check; deterministic fallback | `tests/ai-chat-handler-fallback.test.js` new cases |

---

### Task 1: Conversation Intent Layer + Egyptian Number Parsing

**Files:**
- Create: `lib/conversation/intents.js`
- Modify: `lib/conversation/engine.js`, `lib/budget.js`, `lib/knowledge/answer.js`, `lib/templates/index.js`
- Test: `tests/conversation-engine.test.js`, `tests/budget.test.js`, `tests/knowledge-answer.test.js`, `tests/conversation-intents.test.js`

**Interfaces:**
- Consumes: `state` (conversation state object), `template` (industry template from `lib/templates/index.js`)
- Produces: `detectIntent(message, state) -> { type, payload }`, `respondToIntent(intent, state, template) -> reply object`, extended `parseBudget` returning `{ amount, ready, min, max, currency }`

- [ ] **Step 1: Write failing tests for intent detection**
  - `tests/conversation-intents.test.js`: `detectIntent` returns correct type for `السلام عليكم`, `خطأ`, `اعملي موقع`, `عايز أكلم مسؤول`, and falls through to `NONE` for normal answers.
  - `tests/conversation-engine.test.js`: new cases — intro greeting rotates, mid-flow greeting ack + re-ask, correction at summary opens edit mode, correction mid-field overwrites, off-topic redirects, repeat escalation 3×, knowledge hijack blocked.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/conversation-intents.test.js tests/conversation-engine.test.js -v`
  Expected: FAIL (functions not defined)

- [ ] **Step 3: Implement `lib/conversation/intents.js`**

  ```js
  // Export: detectIntent(message, state), respondToIntent(intent, state, template)
  // Intents: GREETING, CORRECTION, OFF_TOPIC, HANDOFF, NONE
  // GREETING regex: Arabic + English; CORRECTION regex; OFF_TOPIC regex; HANDOFF regex
  // respondToIntent: rotates greeting from template.greetings, increments state.greetingCount
  // CORRECTION: summary → edit mode (quickReplies of filled fields); mid-flow → allow overwrite
  // OFF_TOPIC: polite redirect + re-ask current question
  // HANDOFF: offer handoff, set state.handoffRequested
  ```

- [ ] **Step 4: Integrate into `lib/conversation/engine.js`**

  - At top of `process()`: call `detectIntent`, if not `NONE` return `respondToIntent`
  - Init `state.greetingCount = 0` at intro
  - Add `السلام` to name prefix-strip list (engine.js line ~31)
  - Add `state.retryCount` per step; escalate on 3rd retry (paraphrase → quickReplies → handoff)
  - `extractName` allows overwrite when correction intent present
  - `extractFreeText` / `extractLocation` reject off-topic (handled by intent layer)

- [ ] **Step 5: Extend `lib/budget.js` for Egyptian numbers**

  - Add word map: `مليونين`/`اتنين`→2M, `نص`/`نصف`→0.5, `اتنين`/`تلاتة`/`اربعه`/`خمسة`/`ستة`/`سبعة`/`تمانية`/`تسعة`/`عشرة`
  - Dual handling: `مليونين` → 2M base before fraction
  - Latin suffixes: `M`/`m`/`K`/`k` multipliers
  - Word ranges: `من X لـ Y` with word numbers
  - Floor: amount < 10000 AND no unit/ألف/M/K context → `ready:false`
  - Preserve all existing test behavior (digit-based parsing, `مش عايز أعدي` ceiling)

- [ ] **Step 6: Harden knowledge intent in `lib/knowledge/answer.js`**

  - Replace bare `كام` substring with question-shaped regex: `/\b(بكام|السعر\s*كام|كام\s*السعر|بكم|price)\b.*[؟?]/i`
  - Bare property noun exclusion remains

- [ ] **Step 7: Add i18n keys for new replies**

  - `aqar.intent.greetingAck`, `aqar.intent.correctionEdit`, `aqar.intent.offTopic`, `aqar.intent.handoffOffer`, `aqar.intent.repeatParaphrase`, `aqar.intent.skipOption`, `aqar.intent.handoffEscalation`
  - Arabic + English in `public/platform-i18n.js`

- [ ] **Step 8: Run tests to verify they pass**

  Run: `npx vitest run tests/conversation-intents.test.js tests/conversation-engine.test.js tests/budget.test.js tests/knowledge-answer.test.js -v`
  Expected: PASS

- [ ] **Step 9: Commit**

  ```bash
  git add lib/conversation/intents.js lib/conversation/engine.js lib/budget.js lib/knowledge/answer.js lib/templates/index.js public/platform-i18n.js tests/conversation-intents.test.js tests/conversation-engine.test.js tests/budget.test.js tests/knowledge-answer.test.js
  git commit -m "feat(conversation): intent layer + Egyptian numbers + corrections + off-topic + repeat escalation"
  ```

---

### Task 2: Web Chat Server-Side Persistence + Widget Idempotency

**Files:**
- Modify: `api/chat.js`, `api/widget.js`, `lib/db-service.js` (add `saveConversation` for web), `lib/memory-store.js`, `public/chat-widget.js`
- Test: `tests/chat-handler.test.js`, `tests/widget.test.js`, `tests/db-service.test.js`

**Interfaces:**
- Consumes: `channel_session` for web (created/fetched by `clientId`), existing `saveLead`, `saveConversation`
- Produces: `/api/chat` returns `{ reply, quickReplies, state, isComplete }` after persisting both messages and updating session state; `/api/widget/lead` validates origin + idempotency key, returns `409` on duplicate

- [ ] **Step 1: Write failing tests**

  - `tests/chat-handler.test.js`: web chat creates `channel_session` (web, `clientId`), persists user+assistant messages to `conversations`, updates `session.state`, on completion calls `saveLead` with transcript.
  - `tests/widget.test.js`: origin check rejects non-allowed origin; `Idempotency-Key` header dedupe returns `409` on duplicate; valid request saves lead.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/chat-handler.test.js tests/widget.test.js -v`
  Expected: FAIL

- [ ] **Step 3: Modify `api/chat.js` for server persistence**

  - Resolve tenant (existing `resolveTenantConfig`)
  - Load/create `channel_session` for web: `external_user_id = clientId` (from embed `data-bot-id`)
  - Load `state` from `session.state` or init from template
  - Run engine with loaded state
  - Persist user message → `conversations` (role: "user", channel: "web", external_user_id)
  - Persist assistant reply → `conversations` (role: "assistant")
  - Update `session.state` with new engine state (via `upsertChannelSession`)
  - If `isComplete`: call `saveLead` from `session.state` + transcript
  - Return `{ reply, quickReplies, state, isComplete }`

- [ ] **Step 4: Harden `api/widget.js` (`widgetLeadHandler`)**

  - Origin check: reuse `isTenantOriginAllowedForClient(tenantId, origin)`
  - Idempotency key: read `Idempotency-Key` header; check/set in `lead.attributes.idempotency_key` with unique constraint (add `idempotency_key` to `leads` if needed, or use `attributes` JSONB)
  - Return `409` if duplicate; else proceed to `saveLead`

- [ ] **Step 5: Update `public/chat-widget.js` for idempotency**

  - Generate `Idempotency-Key` (UUID v4 or `crypto.randomUUID()`) on lead submission
  - Send header with `/api/lead` (widget) or `/api/widget/lead` (Aqar page uses `/api/lead` currently — unify)
  - State becomes read-only echo of server response

- [ ] **Step 6: Run tests to verify they pass**

  Run: `npx vitest run tests/chat-handler.test.js tests/widget.test.js tests/db-service.test.js -v`
  Expected: PASS

- [ ] **Step 7: Commit**

  ```bash
  git add api/chat.js api/widget.js lib/db-service.js lib/memory-store.js public/chat-widget.js tests/chat-handler.test.js tests/widget.test.js
  git commit -m "fix(web-chat): server persistence + origin/idempotency"
  ```

---

### Task 3: Channel Hardening (WhatsApp / Telegram)

**Files:**
- Modify: `lib/conversation/handler.js`, `api/whatsapp/webhook.js`, `api/telegram/webhook.js`, `lib/channels/whatsapp-adapter.js`, `lib/channels/telegram-adapter.js`
- Test: `tests/channel-integration.test.js`, `tests/whatsapp-adapter.test.js`, `tests/telegram-adapter.test.js`

**Interfaces:**
- Consumes: `external_message_id` from webhook payloads, `tenantId` from URL path
- Produces: dedupe check before processing; media-only → Arabic redirect; tenant greeting passed to engine

- [ ] **Step 1: Write failing tests**

  - `tests/channel-integration.test.js`: duplicate `external_message_id` ignored; media-only image → Arabic redirect; tenant greeting used in reply; tenant-specific webhook URL required.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/channel-integration.test.js tests/whatsapp-adapter.test.js tests/telegram-adapter.test.js -v`
  Expected: FAIL

- [ ] **Step 3: Add dedupe in `lib/conversation/handler.js`**

  - Before `hybridProcess`: query `conversations` for `tenant_id`, `channel`, `external_message_id`; if exists → return early.
  - WhatsApp: `external_message_id = message_id` from payload
  - Telegram: `external_message_id = message_id` (integer)

- [ ] **Step 4: Media-only reply policy**

  - In both adapters: if `!text && hasMedia` → send Arabic redirect via `sendReply`: "عذرًا، لا أستطيع التعامل مع الصور أو الملفات مباشرة. اكتبلي طلبك بالعربي وأقدر أساعدك."

- [ ] **Step 5: Tenant greeting parity**

  - Load `tenantConfig.greeting` from `getTenantConfig` and pass to `hybridProcess` / `createAiAdapter` (same as web mock adapter at `lib/ai/mock-adapter.js:18-19`).

- [ ] **Step 6: Enforce tenant in webhook URL**

  - Routes already exist with tenant: `src/server.js:320-324` has both `POST /api/whatsapp/webhook` and `POST /api/whatsapp/webhook/:tenantId` (same for Telegram). Add check: if `tenantId` not in path → return `400` with message.

- [ ] **Step 7: Rate limit on webhooks**

  - Apply existing `chatRateLimit` (or create `channelRateLimit` with same config) to webhook endpoints in `src/server.js`.

- [ ] **Step 8: Run tests to verify they pass**

  Run: `npx vitest run tests/channel-integration.test.js tests/whatsapp-adapter.test.js tests/telegram-adapter.test.js -v`
  Expected: PASS

- [ ] **Step 9: Commit**

  ```bash
  git add lib/conversation/handler.js api/whatsapp/webhook.js api/telegram/webhook.js lib/channels/whatsapp-adapter.js lib/channels/telegram-adapter.js src/server.js tests/channel-integration.test.js tests/whatsapp-adapter.test.js tests/telegram-adapter.test.js
  git commit -m "fix(channels): dedupe + tenant webhook + media reply + greeting parity"
  ```

---

### Task 4: Catalog v1 — Projects + Units Tables + Import Mapping + Structured Search + Tools

**Files:**
- Modify: `lib/migrate.js`, `lib/schema.sql`, `lib/knowledge/parse.js`, `lib/knowledge/service.js`, `api/knowledge.js`
- Create: `lib/catalog/search.js`, `lib/catalog/tools.js`
- Test: `tests/knowledge-parse.test.js`, `tests/knowledge-service.test.js`, `tests/knowledge-search.test.js`, `tests/migrate-version.test.js`, `tests/catalog-tools.test.js`

**Interfaces:**
- Consumes: CSV/Excel upload, `knowledge_files` + `knowledge_rows` (existing)
- Produces: `projects` + `units` tables; import maps CSV → `units`; structured search filters; `paymentCalc` / `compareUnits` tools

- [ ] **Step 1: Write failing tests**

  - `tests/migrate-version.test.js`: migration adds `projects` + `units` tables + indexes + `bot_paused` column + dedupe index.
  - `tests/knowledge-parse.test.js`: CSV with AR/EN headers maps to `units` fields; dry-run returns per-row accepted/rejected with reasons.
  - `tests/knowledge-service.test.js`: upsert by `external_id`; missing rows → `availability = 'reserved'`; `last_synced_at` + `content_hash` on `knowledge_files`.
  - `tests/knowledge-search.test.js`: structured filters (propertyType, purpose, price range, area range, bedrooms, availability, projectId, location text); OR/synonyms; returns matching units.
  - `tests/catalog-tools.test.js`: `paymentCalc` matches Egyptian mortgage formula; `compareUnits` returns structured comparison with deltas.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/migrate-version.test.js tests/knowledge-parse.test.js tests/knowledge-search.test.js tests/catalog-tools.test.js -v`
  Expected: FAIL

- [ ] **Step 3: Add migration in `lib/migrate.js` + `lib/schema.sql`**

  - `projects` table, `units` table with all fields, indexes (tenant, project, availability, price, type+purpose, GIN on arabic text)
  - `ALTER TABLE channel_sessions ADD COLUMN bot_paused BOOLEAN DEFAULT false, paused_by TEXT, paused_at TIMESTAMPTZ`
  - `CREATE UNIQUE INDEX uq_conversations_inbound ON conversations (tenant_id, channel, external_message_id) WHERE external_message_id IS NOT NULL`
  - Bump migration version

- [ ] **Step 4: Extend `lib/knowledge/parse.js` import mapping**

  - Map CSV/Excel columns (AR/EN synonyms) to `units` fields:
    - `name` (required): "اسم الوحدة" / "unit name" / "اسم"
    - `property_type`: "النوع" / "type" / "property type"
    - `purpose`: "الغرض" / "purpose"
    - `area_m2`: "المساحة" / "area" / "المساحة م2"
    - `bedrooms`: "غرف النوم" / "bedrooms" / "غرف"
    - `bathrooms`: "الحمامات" / "bathrooms"
    - `finishing`: "التشطيب" / "finishing"
    - `price`: "السعر" / "price" / "السعر بالجنيه"
    - `down_payment_pct`: "الدفعة المقدمة %" / "down payment %"
    - `installment_years`: "سنوات التقسيط" / "installment years"
    - `installment_freq`: "دورية السداد" / "installment frequency"
    - `maturity_payments`: "دفعات الاستحقاق" / "maturity payments" (JSON array)
    - `availability`: "التوفر" / "availability" / "الحالة"
    - `project`: "المشروع" / "project" / "compound" (lookup by name in `projects`)
    - `external_id`: "المفتاح" / "external_id" / "id" (stable key from source)
  - Dry-run returns: `{ accepted: [...], rejected: [{ row, reason }] }`
  - Upsert by `external_id` (stable key); missing rows in new upload → `availability = 'reserved'`
  - `knowledge_files`: add `last_synced_at`, `content_hash`

- [ ] **Step 5: Create `lib/catalog/search.js`**

  ```js
  export async function searchUnits({ tenantId, projectId, propertyType, purpose, minPrice, maxPrice, minArea, maxArea, bedrooms, bathrooms, availability, locationText, limit = 20, offset = 0 }) {
    // Build WHERE using available indexes; text search via to_tsvector('arabic', name || ' ' || description) for locationText
  }
  ```

- [ ] **Step 6: Create `lib/catalog/tools.js`**

  ```js
  export function paymentCalc({ price, downPaymentPct, years, frequency, maturityPayments = [] }) {
    const annualRate = 0.18; // 18% typical Egyptian mortgage
    const monthlyRate = annualRate / 12;
    const months = years * 12;
    const financed = price * (1 - downPaymentPct / 100);
    const monthly = financed * monthlyRate / (1 - Math.pow(1 + monthlyRate, -months));
    const total = monthly * months + maturityPayments.reduce((sum, m) => sum + m.amount, 0);
    return { monthly, total, financed, downPayment: price * downPaymentPct / 100 };
  }

  export async function compareUnits({ unitIds, tenantId }) {
    // fetch units, return side-by-side with deltas
  }
  ```

- [ ] **Step 9: Run tests to verify they pass**

  Run: `npx vitest run tests/migrate-version.test.js tests/knowledge-parse.test.js tests/knowledge-service.test.js tests/knowledge-search.test.js tests/catalog-tools.test.js -v`
  Expected: PASS

- [ ] **Step 10: Commit**

  ```bash
  git add lib/migrate.js lib/schema.sql lib/knowledge/parse.js lib/knowledge/service.js api/knowledge.js lib/catalog/search.js lib/catalog/tools.js tests/migrate-version.test.js tests/knowledge-parse.test.js tests/knowledge-service.test.js tests/knowledge-search.test.js tests/catalog-tools.test.js
  git commit -m "feat(catalog): projects+units tables + import mapping + structured search + tools"
  ```

---

### Task 5: Follow-Up Fixes + Human Takeover (Session Pause)

**Files:**
- Modify: `lib/templates/index.js`, `lib/conversation/engine.js`, `lib/followup.js`, `lib/followup-runner.js`, `lib/conversation/handler.js`, `lib/channels/whatsapp-adapter.js`, `lib/channels/telegram-adapter.js`
- Create: `api/admin/sessions.js` (pause/resume endpoints)
- Test: `tests/followup.test.js`, `tests/takeover.test.js`

**Interfaces:**
- Consumes: tenant config (`followups_enabled`, `whatsapp_template_id`), session `bot_paused` flag
- Produces: email collection step (optional); follow-up disabled by default unless channel available; admin PATCH API for pause/resume; channel adapters respect `bot_paused`

- [ ] **Step 1: Write failing tests**

  - `tests/followup.test.js`: email step added after phone (skippable); follow-ups disabled by default; WhatsApp follow-up sends if template configured; no email collected → follow-ups skipped.
  - `tests/takeover.test.js`: `bot_paused` flag stops auto-reply; admin PATCH `/api/admin/tenants/:tenantId/sessions/:sessionId/pause { paused: true }` sets flag; resume clears it; channel adapters respect flag.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run tests/followup.test.js tests/takeover.test.js -v`
  Expected: FAIL

- [ ] **Step 3: Add email step in `lib/templates/index.js` (realestate)**

  - Add `email` step after `phone` (skippable via `skipWords` ["تخطى", "skip"])
  - Validate email format (basic regex); quickReplies ["تخطى"]
  - Store in `state.data.email`; lead schema already has `attributes.email`

- [ ] **Step 4: Follow-up default behavior**

  - `lib/followup.js`: if tenant config has no `followups_enabled` → disabled by default.
  - `lib/followup-runner.js`: if `followups_enabled` and `whatsapp_template_id` configured → send WhatsApp template inside 24h window; else if email collected → send email; else skip (log skipped).
  - Admin API to enable/disable per tenant (no UI for pilot).

- [ ] **Step 5: Human takeover — session pause flag**

  - Migration adds `bot_paused`, `paused_by`, `paused_at` to `channel_sessions` (Task 4 migration).
  - `lib/conversation/handler.js`: if `session.bot_paused` → store inbound, do not auto-reply, return early.
  - Channel adapters (`whatsapp-adapter.js`, `telegram-adapter.js`): `sendMessage` checks `session?.bot_paused` → return `{ skipped: true }`.
  - Admin API: `PATCH /api/admin/tenants/:tenantId/sessions/:sessionId/pause { paused: true, by: "admin-id" }` and `PATCH .../resume` (new file `api/admin/sessions.js`).

- [ ] **Step 6: Run tests to verify they pass**

  Run: `npx vitest run tests/followup.test.js tests/takeover.test.js -v`
  Expected: PASS

- [ ] **Step 7: Commit**

  ```bash
  git add lib/templates/index.js lib/conversation/engine.js lib/followup.js lib/followup-runner.js lib/conversation/handler.js lib/channels/whatsapp-adapter.js lib/channels/telegram-adapter.js api/admin/sessions.js tests/followup.test.js tests/takeover.test.js
  git commit -m "fix(followup): email collection or disable + WhatsApp channel + takeover pause"
  ```

---

### Task 6: Docs, Eval Harness + Regression Tests

**Files:**
- Create: `docs/FEATURE_STATUS.md`, `docs/ROADMAP.md`, `tests/eval/`, `scripts/eval.js`, `npm run eval`
- Modify: `README.md` (fix drift), `package.json` (add eval script)
- Test: `tests/eval/*.test.js`, all existing test suites

**Interfaces:**
- Produces: `FEATURE_STATUS.md` (honest pilot status), `ROADMAP.md` (phased), eval harness with 60+ Egyptian/Franco/typo/injection/off-topic cases, `npm run eval` prints score table

- [ ] **Step 1: Write `FEATURE_STATUS.md`**

  | Capability | Status | Evidence | Pilot-Ready? |
  |---|---|---|---|
  | Web chat + lead | Working | `tests/chat-handler.test.js` | Yes |
  | WhatsApp | Partial (dedupe + media) | `tests/channel-integration.test.js` | With template |
  | Telegram | Partial (dedupe) | `tests/channel-integration.test.js` | Yes |
  | Follow-ups | Disabled by default | `tests/followup.test.js` | Opt-in |
  | Catalog import | Working | `tests/knowledge-parse.test.js` | Yes |
  | Catalog search | Structured | `tests/knowledge-search.test.js` | Yes |
  | Scoring | Working | `tests/scoring.test.js` | Yes |
  | Handoff | Working | `tests/lead-automation.test.js` | Yes |
  | Human takeover | Pause flag | `tests/takeover.test.js` | API only |
  | LLM | Mock only | `lib/ai/mock-adapter.js` | Opt-in |
  | Analytics | Working | `tests/analytics-api.test.js` | Yes |
  | Demo sandbox | Separate tenant | Manual | Manual |

- [ ] **Step 2: Write `ROADMAP.md`** (phased, honest, no wishlist)

- [ ] **Step 3: Fix README drift**

  - Remove auto-migrate claim → migrations are deploy step `npm run migrate`
  - Fix landing template claims → no property highlights, form has no handler
  - Fix channel env fallback claims → webhook secrets are tenant-config only
  - Fix keyword+vector claim → trigram only, no tsvector on knowledge
  - Fix PDF claim → PDF accepted but requires Neon AI Gateway
  - Fix follow-up claim → no email collected, runner email-only
  - Fix webhook error log → ephemeral on Vercel

- [ ] **Step 4: Create eval harness**

  - `tests/eval/cases.json` — 60+ cases: Egyptian/Franco/dialect/typos/injection/off-topic/greetings/corrections/off-topic/repeat
  - `scripts/eval.js` — runs engine against cases, prints score table: slot accuracy, fallback rate, grounding violations, off-topic rejection, repeat handling
  - `package.json`: add `"eval": "node scripts/eval.js"`

- [ ] **Step 5: Run full suite + eval**

  Run: `npm test && npm run eval`
  Expected: all 110 files pass, 1255+ tests green; eval prints score table

- [ ] **Step 6: Commit**

  ```bash
  git add docs/FEATURE_STATUS.md docs/ROADMAP.md README.md package.json scripts/eval.js tests/eval/ tests/... (all test files)
  git commit -m "docs: FEATURE_STATUS + ROADMAP + README drift fix + eval harness"
  ```

---

## Execution Approach

**Recommended: Subagent-driven** — Tasks 1–6 have clear boundaries and testable deliverables. Each task touches distinct file sets (conversation, web chat, channels, catalog, follow-up/takeover, docs). A fresh reviewer per task catches interface mismatches early. The whole branch gets a final builder check before PR.

**Native fallback:** If you prefer single-context execution, I can implement sequentially with `superpowers:executing-plans`.

---

**Plan complete and saved to `docs/superpowers/plans/2026-12-18-ys-aqar-pilot-readiness.md`. Please review the plan. Which execution approach would you prefer?**

- **Subagent-driven** - A fresh subagent implements each task and a fresh reviewer checks it before the next one starts, then a whole-branch review at the end. Most thorough; costs a fresh context per task and per review.
- **Native** - I implement every task myself in this session, the way this harness runs work, then one fresh reviewer on the most capable model checks the whole branch. Cheapest and fastest; no independent review until the end. Runs well with a mid-tier session model, since the plan carries the design.

**For this plan I recommend Subagent-driven**, because the tasks have independent file sets and clear interfaces, so parallel execution with independent review catches interface mismatches early and prevents rework. Does the plan capture what you want, and which approach should we use?