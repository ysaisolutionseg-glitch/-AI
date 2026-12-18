# YS Aqar — Pilot Readiness Design

**Branch:** `feat/ys-aqar-pilot-readiness` (from `origin/main`, merge commit `e9e7d14`)
**Approved approach:** Pilot path (Option B) — deterministic chat fixes + data safety + catalog + operational pilot, LLM last.
**Prerequisite:** PR #2 (Copper City identity) already merged; this branch builds on it.

---

## 1. Intent & Why

The current demo looks good but **is not pilot-ready**:
- Web chat state and lead submission live entirely in the browser → no server transcript, no origin check, no idempotency, abandoned chats are lost.
- WhatsApp/Telegram lack message dedupe, media replies, tenant-scoped webhooks; fallback to `demo` tenant mixes traffic.
- Follow-up jobs are created but only email works; qualification flow collects no email; handler claims they work.
- Catalog is 13-string-field JSONB with AND-substring search → no structured filters, no numeric price/area, no project/availability.
- `MILLION` parsing bugs, missing greetings/corrections/off-topic handling, off-topic accepted as data.
- LLM layer is idle (correctly); when enabled later it must be extraction/phrasing only, low token, grounded, with deterministic fallback.

**Goal:** A single real-estate tenant can run a real pilot: Excel/CSV catalog → web widget + WhatsApp → server-persisted leads with transcripts → Hot-lead handoff to owner via email/webhook → optional manual follow-up. No LLM, no Google Sheets, no PDF, no media, no new paid services.

---

## 2. Goals / Non-Goals / Anti-Goals

| Goals (Pilot) | Non-Goals (Deferred) | Anti-Goals (Must Not) |
|---|---|---|
| Fix Egyptian number parsing, greetings, corrections, off-topic, repeat escalation | Google Sheets sync, PDF/embeddings, media understanding | Weaken existing security (SSRF, rate limit, tenant isolation) |
| Server-side web chat persistence + origin/idempotency | ROI dashboard, campaign management, ad lead ingestion | Add LLM before deterministic pilot is green |
| WhatsApp/Telegram dedupe, tenant webhook URLs, media reply | Automated assignment/routing, agent console, campaign spend | Store fabricated prices/unit IDs from LLM |
| Catalog v1: projects + units with typed fields, availability, payment plan JSONB | Multi-agent roles, digest, outcomes calibration, white-label | Rebuild existing working code (import, channels, handoff, scoring, provider registry) |
| Structured catalog search + `payment_calc` + `compare_units` tools | Voice STT, OCR, Messenger/Instagram, English/Franco | Trust LLM `extracted`/`isComplete` verbatim |
| Handoff config via API; session pause for human takeover | White-label, reactivation campaigns, sales copilot | Remove `AI_PROVIDER=mock` default kill switch |

---

## 3. Constraints

- **Zero new paid services:** Free tiers only. Every external dep behind adapter + env flag.
- **No security regression:** SSRF guard, shared rate limiting, tenant binding, webhook HMAC must stay intact.
- **No unrelated refactors:** Keep existing tests green. Add Vitest tests for every new feature.
- **English code/comments/docs/commits; Arabic user strings (Egyptian dialect).**
- **LLM never originates prices/unit IDs/dates/installments** — catalog/tools only; grounding check required.
- **Free LLM assumptions:** ~40 RPM, random failures, weak JSON, provider may use data → adapter + flag.
- **Phase-gated:** Each phase tests pass before next. Owner approval before deployment.
- **Schema changes via migration only:** `npm run migrate` is a deploy step; runtime verifies version.

---

## 4. Architecture (Reuse What Exists)

### Already Solid (Do Not Touch)
| Area | Key Files |
|---|---|
| Tenant isolation + SSRF | `lib/security.js`, `lib/url-safety.js`, `api/*` origin checks |
| Rate limiting (Redis + in-memory fallback) | `lib/rate-limit-store.js`, `src/server.js:170-174` |
| Provider registry + encryption + fallback chain | `lib/ai/provider-registry.js`, `lib/ai/provider-secrets.js`, `api/ai-providers.js` |
| Knowledge base: Excel/CSV parse, upload, reindex, admin UI | `lib/knowledge/parse.js`, `lib/knowledge/service.js`, `api/knowledge.js`, `public/admin.html` |
| Scoring, handoff, follow-up scheduler | `lib/scoring.js`, `lib/lead-automation.js`, `lib/followup.js`, `lib/followup-runner.js` |
| Email/webhook delivery with retries & SSRF | `lib/email.js`, `lib/webhook.js` |
| Admin auth (HMAC session, timing-safe compare) | `lib/admin.js`, `lib/secure-compare.js` |
| Migration safety (advisory lock, version check) | `lib/migrate.js`, `src/server.js:93-100` |

### Needs Extension (This Design)

| Area | What Changes |
|---|---|
| **Conversation engine** | Intent layer before step handlers; Egyptian number parsing; corrections; off-topic guard; quick-replies on retry; repeat escalation; greeting counter |
| **Web chat path** | Server conversation state + transcript persistence; `saveConversation` + `saveLead` from `/api/chat`; origin validation on `/api/widget/lead`; idempotency key |
| **Channel handlers** | External message dedupe (`external_message_id`); tenant in webhook URL path; media-only reply policy; tenant greeting parity |
| **Follow-ups** | Collect email in flow (optional) OR add WhatsApp channel; disable default follow-ups if no channel; admin visibility |
| **Catalog model** | `projects` + `units` tables with typed fields; payment plan JSONB; availability enum; structured filters; `payment_calc` / `compare_units` tools |
| **Search** | Structured filters + OR/synonyms/normalization; `payment_calc` + `compare_units` deterministic tools; LLM only phrases results |
| **Handoff/Takeover** | Minimal session `bot_paused` flag + admin toggle; API to set/clear; channel adapter respects pause |
| **LLM constraints (when enabled)** | Extraction/phrasing only; JSON schema + validators; merge not replace; grounding check; token budget; deterministic fallback |

---

## 5. Data Model Changes (Additive Migrations Only)

### 5.1 Projects & Units (New Tables)

```sql
-- Projects (one per developer/compound)
CREATE TABLE IF NOT EXISTS projects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  developer       TEXT,
  location        TEXT,
  description     TEXT,
  status          TEXT NOT NULL DEFAULT 'active', -- active/archived
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

-- Units (the actual inventory)
CREATE TABLE IF NOT EXISTS units (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,              -- e.g. "شقة 3 غرف - جاردينيا"
  property_type       TEXT NOT NULL,              -- apartment/villa/duplex/townhouse/studio/office/shop/medical/land/other
  purpose             TEXT NOT NULL,              -- residential/investment/commercial/rent
  area_m2             NUMERIC NOT NULL,
  bedrooms            INTEGER,
  bathrooms           INTEGER,
  finishing           TEXT,                       -- unfinished/semi/finished/luxury
  price               NUMERIC NOT NULL,           -- total price in EGP
  price_per_m2        NUMERIC GENERATED ALWAYS AS (price / NULLIF(area_m2, 0)) STORED,
  down_payment_pct    NUMERIC,                    -- 0-100
  installment_years   INTEGER,
  installment_freq    TEXT,                       -- monthly/quarterly/semi-annual/annual
  maturity_payments   JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{"amount": 100000, "due_date": "2026-12-01"}]
  availability        TEXT NOT NULL DEFAULT 'available', -- available/reserved/sold
  floor               INTEGER,
  view                TEXT,
  delivery_date       DATE,
  images              JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{"url": "...", "caption": "..."}]
  description         TEXT,
  status              TEXT NOT NULL DEFAULT 'active', -- active/archived
  external_id         TEXT,                       -- stable key from source file
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, external_id)
);
CREATE INDEX idx_units_tenant ON units (tenant_id);
CREATE INDEX idx_units_project ON units (project_id);
CREATE INDEX idx_units_availability ON units (tenant_id, availability) WHERE availability = 'available';
CREATE INDEX idx_units_price ON units (tenant_id, price);
CREATE INDEX idx_units_type_purpose ON units (tenant_id, property_type, purpose);
CREATE INDEX idx_units_search ON units USING GIN (to_tsvector('arabic', name || ' ' || coalesce(description, '')));
```

### 5.2 Conversation Pause Flag (Human Takeover)

```sql
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS bot_paused BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_by TEXT;      -- admin user id
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;
```

### 5.3 External Message Dedupe (Already in schema, ensure used)

```sql
-- conversations.external_message_id already exists (line 101 in schema.sql)
-- channel_sessions has UNIQUE(tenant_id, channel, external_user_id)
-- Add partial unique index for dedupe on inbound messages
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_inbound
  ON conversations (tenant_id, channel, external_message_id)
  WHERE external_message_id IS NOT NULL;
```

### 5.4 Migration Version

Add as version N+1 in `lib/migrate.js` and `lib/schema.sql`; run `npm run migrate` in deploy.

---

## 6. Conversation Engine — Intent Layer (No-LLM)

### 6.1 New Module: `lib/conversation/intents.js`

```js
// Returns { type: "GREETING" | "CORRECTION" | "OFF_TOPIC" | "HANDOFF" | "NONE", payload }
export function detectIntent(message, state) { ... }
export function respondToIntent(intent, state, template) { ... }
```

**Intents (ordered):**

| Intent | Regex (Egyptian) | Action |
|---|---|---|
| `GREETING` | `^(\s*)(السلام\s*عليكم|وعليكم\s*السلام|سلام|مرحبا|أهلا|اهلا|صباح\s*الخير|مساء\s*الخير|ازيك|هاي|hi|hello)\b` | Acknowledgment + re-ask current question; increment `state.greetingCount` (init at intro). Add `السلام` to name prefix-strip. |
| `CORRECTION` | `(خطأ|غلط|عدلت|غيرت|مش\s*صحيح|مش\s*مضبوط|لا\s*مش\s*ده|تغيير|عدل)` | Summary → edit mode (quickReplies of filled fields); mid-flow → allow overwrite of extracted field. |
| `OFF_TOPIC` | `(موقع|website|برمجة|كود|اكتبلي|اعمللي|صمم|نكتة|قصة|مقال|شرح|خدعة|لعبة)` | Polite redirect + re-ask current question; **do not store**. |
| `HANDOFF` | `(عايز\s*(أتكلم|أكلم|كلام)\s*مع\s*(مسؤول|سيلز|مدير|بشري|إنسان|شخص)|تحويل|human|agent)` | Offer handoff; if confirmed set `state.handoffRequested = true`. |
| `NONE` | — | Proceed to step handler. |

### 6.2 Egyptian Number Parsing (lib/budget.js)

Extend `UNIT_PATTERN` + word map:

| Input | Parsed | Notes |
|---|---|---|
| `مليونين` / `اتنين مليون` | 2,000,000 | Dual & word map |
| `مليونين ونص` / `اتنين مليون ونص` | 2,500,000 | Fraction on correct base |
| `نص مليون` / `نصف مليون` | 500,000 | |
| `تلاتة مليون` / `3 مليون` / `٣ مليون` | 3,000,000 | |
| `2.5M` / `2.5m` / `2.5M` | 2,500,000 | Latin suffix M/K |
| `500k` / `500K` | 500,000 | |
| `من مليونين لتلاتة` / `من 2 لـ 3 مليون` | min=2M, max=3M | Word & digit ranges |
| `مش عايز أعدي 5` | not-ready (ceiling) | Existing |
| Bare `2.5` with no unit & no ألف/M/K context | not-ready (floor 10k) | Prevents `2.5 جنيه` bug |

Sanity: amount < 10,000 AND no `ألف`/`مليون`/`M`/`K` context → `ready:false`.

### 6.3 Knowledge Intent Hardening

In `lib/knowledge/answer.js`, price intent requires question shape:

```js
// Current: bare substring "كام" → true (hijacks names like "كاميليا")
// Fixed: price word must be in question context
const PRICE_QUESTION_RE = /\b(بكام|السعر\s*كام|كام\s*السعر|بكم|price)\b.*[؟?]/i;
```

### 6.4 Integration Point (engine.js)

```js
// At top of process():
const intent = detectIntent(message, state);
if (intent.type !== "NONE") {
  return respondToIntent(intent, state, template);
}
// existing step handlers...
```

### 6.5 Repeat Escalation

- `state.retryCount` (per step).
- 1st retry: existing question + quickReplies (all steps, not just choice).
- 2nd retry: paraphrased question + quickReplies + skip option.
- 3rd retry: offer handoff / escalate to human.

### 6.5 Greeting Counter

- Init `state.greetingCount = 0` at intro.
- Increment on each `GREETING` intent; rotate acknowledgments.

---

## 7. Web Chat — Server-Side Persistence

### 7.1 `/api/chat` Changes

```js
// Current: stateless, client sends state, no persistence
// New:
export async function chatHandler(req, res) {
  // 1. Resolve tenant (existing)
  // 2. Load/create channel_session for web (clientId as external_user_id)
  // 3. Load state from session.state
  // 4. Run engine with loaded state
  // 5. Persist user message → conversations (role: "user")
  // 6. Persist assistant reply → conversations (role: "assistant")
  // 7. Update session.state with new engine state
  // 8. If lead complete: saveLead from session.state
  // 9. Return { reply, quickReplies, state, isComplete }
}
```

### 7.2 `/api/widget/lead` Hardening

- Origin check against tenant `allowed_origins` (reuse `isTenantOriginAllowedForClient`).
- Idempotency key: client sends `Idempotency-Key` header; server checks/sets in `lead.attributes.idempotency_key` with unique constraint.
- Return `409` if duplicate.

### 7.3 Widget Script Update

- Widget sends `Idempotency-Key` on lead submission.
- Widget state becomes read-only echo of server state (optional: server can push via SSE later).

---

## 8. Channel Hardening (WhatsApp / Telegram)

### 8.1 External Message Dedupe

```js
// In lib/conversation/handler.js, before hybridProcess:
const existing = await query(
  `SELECT 1 FROM conversations WHERE tenant_id=$1 AND channel=$2 AND external_message_id=$3`,
  [tenantId, channel, externalMessageId]
);
if (existing.rows.length) return; // already processed
```

### 8.2 Tenant in Webhook URL

- Routes **already exist** with tenant in path: `POST /api/whatsapp/webhook/:tenantId` and `/api/telegram/webhook/:tenantId` (see `src/server.js:320-324`).
- Update webhook registration docs; reject requests without tenant in path.

### 8.3 Media-Only Reply Policy

```js
if (!text && hasMedia) {
  return sendReply(channel, userId, "عذرًا، لا أستطيع التعامل مع الصور أو الملفات مباشرة. اكتبلي طلبك بالعربي وأقدر أساعدك.", tenantId);
}
```

### 8.4 Tenant Greeting Parity

- `tenantConfig.greeting` already stored in `tenants.config.greeting` (see `lib/migrate.js:263`, `lib/db-service.js:1009`, `lib/tenant-defaults.js:10`).
- Channel handler loads `tenantConfig.greeting` and passes to `hybridProcess` / `createAiAdapter` (same as web).

### 8.4 Rate Limit on Webhooks

- Apply `chatRateLimit` (or dedicated `channelRateLimit`) to webhook endpoints.

---

## 9. Follow-Up Fixes

### 9.1 Collect Email in Qualification (Optional)

Add `email` step after phone in template flow (can be skipped via `skipWords`).

```js
// templates/index.js: add email step
// engine.js: validate email format; quickReplies ["تخطى"]
// lead schema already has attributes.email
```

### 9.2 Follow-Up Channel Reality

- If no email collected AND no WhatsApp template configured → **disable follow-ups for that tenant** (flag `followups_enabled: false` in tenant config).
- If WhatsApp configured: send inside 24h window using approved template; else email.
- Admin API to list/enable/disable per tenant (or just API-configured, no UI for pilot).

---

## 10. Catalog v1 — Structured Search & Tools

### 10.1 Import Mapping → Units Table

- Extend `lib/knowledge/parse.js` to map CSV/Excel columns to `units` table fields (synonyms for EN/AR headers).
- Dry-run returns per-row validation report: accepted / rejected with reason.
- Upsert by `external_id` (stable key from source).
- Rows missing in new upload → `availability = 'reserved'` (not deleted).
- `last_synced_at`, `content_hash` on `knowledge_files`.

### 10.2 Search Filters (New Module `lib/catalog/search.js`)

```js
export async function searchUnits({ tenantId, projectId, propertyType, purpose, minPrice, maxPrice, minArea, maxArea, bedrooms, bathrooms, availability, locationText, limit, offset }) {
  // Build WHERE with available indexes; text search via trigram on name+description
}
```

### 10.3 Deterministic Tools (No LLM)

```js
// lib/catalog/tools.js
export function paymentCalc({ price, downPaymentPct, years, frequency, maturityPayments }) { ... }
export function compareUnits({ unitIds, tenantId }) { ... } // returns structured comparison
```

### 10.4 LLM Integration (Future)

- Engine calls `searchUnits` → passes results to LLM prompt → LLM phrases Arabic reply.
- LLM **never** invents numbers; grounding check: every number in reply must match a tool result.

---

## 11. Handoff / Human Takeover (Minimal)

### 11.1 Session Pause Flag

```js
// lib/conversation/handler.js
if (session.bot_paused) {
  // store inbound, do not auto-reply
  await saveConversation(...);
  return;
}
```

### 11.2 Admin Toggle (API + simple UI)

```
PATCH /api/admin/tenants/:tenantId/sessions/:sessionId/pause { paused: true, by: "admin-id" }
PATCH /api/admin/tenants/:tenantId/sessions/:sessionId/resume
```

### 11.3 Channel Adapter Respects Pause

```js
// In lib/channels/*-adapter.js sendMessage:
if (session?.bot_paused) return { skipped: true };
```

---

## 12. LLM Constraints (When Enabled — Opt-In Only)

| Rule | Enforcement |
|---|---|
| Extraction/phrasing only | System prompt + JSON schema; LLM never chooses next step or `isComplete` |
| Low tokens | System prompt < 400 tokens; history ≤ 4 turns; `maxTokens: 150`; `temp ≤ 0.2` |
| Trigger gate | Structured-step check **before** keyword triggers; exact/fuzzy match on options → never LLM |
| JSON schema + validation | Strict `{reply, extracted}` schema; per-field validators (phone/budget/enums); merge into `state.extractedData` (never replace) |
| Grounding | Every number/price/unit code/date in reply must match a tool result; else safe fallback + log `grounding_violation` |
| Off-topic | Explicit out-of-scope intent → fixed redirect phrase |
| Kill switch | `AI_PROVIDER=mock` default; LLM opt-in per tenant via flag; provider down → deterministic retry |

---

## 13. Test Matrix (New + Extended)

| Area | New Tests | Extended Existing |
|---|---|---|
| Budget parsing | `مليونين=2M`, `مليونين ونص=2.5M`, `2.5M`, `نص مليون`, word ranges, floor | `budget.test.js` |
| Greetings | Intro + mid-flow + name step; `greetingCount` rotation | `conversation-engine.test.js` |
| Corrections | Summary edit mode; mid-field overwrite; quickReplies | `summary-repeat.test.js` |
| Off-topic | All steps + media; nothing stored | `security.test.js` (new cases) |
| Repeat escalation | 3 retries → paraphrase → quickReplies → handoff | `conversation-engine.test.js` |
| Knowledge hijack | `كاميليا` at name step → no knowledge answer | `knowledge-answer.test.js` |
| Web chat persistence | `saveConversation` + `saveLead` from `/api/chat` | `chat-handler.test.js` |
| Widget lead idempotency | Duplicate key → 409; origin check | `widget.test.js` |
| Channel dedupe | Duplicate `external_message_id` ignored | `channel-integration.test.js` |
| Media-only reply | Text-less image → Arabic redirect | `whatsapp-adapter.test.js` |
| Catalog search | Filters + OR/synonyms; `paymentCalc` / `compareUnits` | `knowledge-search.test.js` |
| Human takeover | Pause flag + admin toggle + adapter respect | new file `takeover.test.js` |
| LLM constraints | Extraction merge, grounding check, fallback | `ai-chat-handler-fallback.test.js` |
| Eval harness | 60+ Egyptian/Franco/typo/injection/off-topic cases | `npm run eval` script |

---

## 14. Branch / Commit / PR Strategy

```
main (merged PR #2: Copper City)
  ├── feat/ys-aqar-pilot-readiness
       ├── fix(conversation): intent layer + Egyptian numbers + corrections + off-topic + repeat
       ├── fix(budget): word numbers, duals, fractions, suffixes, floor
       ├── fix(web-chat): server persistence + origin/idempotency
       ├── fix(channels): dedupe + tenant webhook + media reply + greeting parity
       ├── feat(catalog): projects+units tables + import mapping + structured search + tools
       ├── fix(followup): email collection or disable + WhatsApp channel
       ├── feat(takeover): session pause + admin API
       ├── docs: FEATURE_STATUS.md + README drift fix + ROADMAP.md
       └── chore(test): eval harness + new regression tests
```

- Each commit = one logical fix/feature; tests green before next.
- No force-push after review starts; add fixup commits.
- Final PR includes builder-check summary + manual test steps.

---

## 15. Builder Questions — Answers (from codebase)

| Question | Answer |
|---|---|
| **1. Web chat `clientId` source** | `public/chat-widget.js:56-80` — cookie `ys_ai_conversation` stores state; `clientId` is the `data-bot-id` from the embed script (`public/widget/embed.js:179`, `public/admin.js:689`). The widget loads `public/chat-widget.js` which reads the cookie. For server session: use the `clientId` from the embed as `external_user_id` when creating the web `channel_session`. |
| **2. Widget codebase location** | Two widgets exist: (a) `public/chat-widget.js` — used by `/aqar/` page, served from this repo, shared across tenants via `data-bot-id`. (b) `public/widget/embed.js` — separate embeddable widget for external sites. Both served from this repo. Changes to `chat-widget.js` affect the Aqar page widget; `embed.js` is separate for external embeds. |
| **3. WhatsApp/Telegram webhook migration** | Routes **already exist** with tenant in path: `src/server.js:320-324` has both `POST /api/whatsapp/webhook` and `POST /api/whatsapp/webhook/:tenantId` (same for Telegram). No breaking change needed — just update docs and optionally reject non-tenant path. |
| **4. Tenant greeting config storage** | Already in `tenants.config.greeting` (JSONB): `lib/migrate.js:263` (default), `lib/db-service.js:1009` (read), `lib/tenant-defaults.js:10` (default empty). Admin onboarding already accepts it (`lib/tenant-onboarding.js:10, 352-353`). Channel handler just needs to pass it to the engine. |
| **5. Catalog CSV/Excel column mapping** | `lib/knowledge/parse.js:38-137` currently maps to 13 generic string fields. For Pilot, extend mapping to `units` table: `name`, `property_type`, `purpose`, `area_m2`, `bedrooms`, `bathrooms`, `finishing`, `price`, `down_payment_pct`, `installment_years`, `installment_freq`, `maturity_payments`, `availability`, `project` (by name lookup), `external_id`. Synonyms: AR/EN headers → field (e.g., "السعر" / "price", "المساحة" / "area"). Dry-run → per-row report. |
| **6. `paymentCalc` formula** | Standard Egyptian mortgage (declining balance / annuity):<br>```js<br>const monthlyRate = annualRate / 12;<br>const months = years * 12;<br>const financed = price * (1 - downPaymentPct / 100);<br>const monthly = financed * monthlyRate / (1 - Math.pow(1 + monthlyRate, -months));<br>```<br>Maturity payments: sum of `amount / (1 + monthlyRate)^monthIndex`. Frequency mapping: monthly=1, quarterly=3, semi-annual=6, annual=12. |
| **7. Follow-up WhatsApp template** | Meta Business Manager approves templates. Store in `tenants.config.whatsapp_template_id` (new JSONB field). Template content: "مرحباً {{1}}، تواصلنا معاك بخصوص {{2}}. فريق المبيعات هيتواصل معاك خلال ٢٤ ساعة." — variables: name, property type. If no template configured → skip WhatsApp follow-up. |
| **8. Search: trigram vs full-text** | Current migration creates `pg_trgm` extension (`lib/migrate.js:163`) and GIN index on `knowledge_rows.search_text` with `gin_trgm_ops` (`lib/migrate.js:201`). For `units`, use `to_tsvector('arabic', ...)` with GIN for full-text + trigram on `name+description`. Both extensions can coexist. |
| **9. Admin UI for human takeover** | For Pilot: **API only** (no new UI). Admin toggles pause via PATCH API. Existing `public/admin.html` can add a button later if operator self-serve is needed. |
| **10. Rate limiter for webhooks** | Use `chatRateLimit` (existing, 30 msg/hr per IP). Channels have different traffic patterns but this is safe for Pilot. Can add dedicated `channelRateLimit` later if needed. |
| **11. External message ID format** | WhatsApp: `message_id` from webhook payload (`messages[0].id`). Telegram: `message_id` integer. Both unique per message. Edited messages have same ID — acceptable for Pilot dedupe. |
| **12. LLM grounding tolerance** | Numeric equality after parsing: strip formatting, compare `Number(replyValue) === Number(toolValue)`. For calculated values (price/m²): allow ±1% tolerance. Exact string match not required. |
| **13. Current migration version** | `lib/migrate.js` highest version is the last entry in `MIGRATIONS` array. Check at implementation time. |
| **14. Compare units output schema** | ```js { unitId, name, propertyType, areaM2, price, pricePerM2, downPaymentPct, installmentYears, availability, images, deltas: { priceDiff, areaDiff, ... } } ``` — used for LLM phrasing and direct display. |
| **15. Pilot tenant** | **Create fresh `pilot` tenant** with its own catalogue. Seed via migration or first import. Keeps `demo` tenant clean for the Aqar demo page. |

---

## 16. Open Items (Owner Input Needed)

| Item | Decision Needed |
|---|---|
| **Email in qualification** | Add as optional step after phone? (adds 1 step, gives follow-up a channel) |
| **Follow-up default** | Disable by default for pilot (since no email/WhatsApp guaranteed) and require explicit enable via API? |
| **Catalog migration** | Run `npm run migrate` now to add tables, or wait until first import? |
| **LLM flag** | Keep `AI_PROVIDER=mock` default; add `AI_PROVIDER_ENABLED` flag for future per-tenant opt-in? |
| **Pilot tenant** | Use existing `demo` tenant (seeded) or create a fresh `pilot` tenant with its own catalogue? |

---

## 17. Appendix — What Was Reviewed

- Three independent audits (conversation, catalog/features, architecture/security) with file:line evidence.
- Full test suite green: **109 files, 1247 passed, 8 skipped**.
- PR #2 (Copper City identity) merged and deployed; production verified.
- README/ROADMAP drift documented; `docs/ROADMAP.md` does not exist.