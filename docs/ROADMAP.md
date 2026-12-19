# YS Aqar — Roadmap

**Generated:** 2026-12-18  
**Branch:** pilot-readiness (Tasks 1–5 complete)  
**Status:** Deterministic pilot ready; LLM opt-in only after deterministic pilot is green.

---

## Phase 0 — Deterministic Pilot (NOW)

All items below are **implemented, tested, and passing** on this branch.

- ✅ Intent layer: greetings, corrections, off-topic, handoff, repeat escalation (3×)
- ✅ Egyptian number parsing: `مليونين`, `اتنين مليون`, `نص مليون`, `2.5M`, `500k`, ranges
- ✅ Knowledge hijack fix: catalogue queries never hijack step extraction
- ✅ Server-side web chat persistence: per-visitor sessions, transcripts, completion lead + handoff/followups/webhook
- ✅ Widget origin check + idempotency key dedupe
- ✅ Channel dedupe (Telegram/WhatsApp `external_message_id`)
- ✅ Media-only Arabic redirect (`MEDIA_ONLY_REPLY`)
- ✅ Tenant greeting parity (Telegram/WhatsApp first reply uses tenant greeting)
- ✅ Webhook rate limiting (per-tenant, per-channel)
- ✅ Legacy + tenant-scoped webhook paths (`/api/telegram/webhook[:tenantId]`, `/api/whatsapp/webhook[:tenantId]`)
- ✅ Catalog v1: projects/units tables, migration v4, CSV/Excel import with dry-run, stable `external_id`, availability canonicalization (`available`/`reserved`/`sold`)
- ✅ Structured search: filters (type, purpose, price, area, bedrooms, bathrooms, availability, project, location text), pagination
- ✅ Catalog tools: `paymentCalc` (Egyptian annuity, verified to the cent), `compareUnits` (side-by-side + numeric deltas)
- ✅ Optional skippable email step (realestate template only)
- ✅ Follow-ups disabled by default; WhatsApp template path + email fallback
- ✅ Human takeover: `bot_paused` session flag + admin PATCH `/api/admin/tenants/:id/sessions/:sessionId/pause|resume`
- ✅ Evaluation harness: 60+ deterministic cases, `npm run eval` score table

**Gate:** Full test suite + `npm run eval` must pass before any Phase 1 work begins.

---

## Phase 1 — Pilot Hardening (NEXT)

Targeted fixes that unblock real pilots without changing the deterministic architecture.

| Item | Description | Effort | Blocker? |
|---|---|---|---|
| Admin takeover UI | Dashboard panel to list paused sessions, pause/resume with reason | 1–2 days | No |
| Demo automation | Scripted Playwright suite for `/aqar/` + widget smoke test | 1 day | No |
| WhatsApp template approval flow | Admin UI to submit/manage `lead_followup` template | 1 day | No |
| Lead export from dashboard | CSV with all lifecycle/handoff columns (already in API) | 0.5 day | No |
| Rate-limit observability | Custom metrics for chat/lead/channel limit hits | 0.5 day | No |
| Tenant onboarding wizard | Guided slug + branding + channel setup in admin | 1–2 days | No |

### Known Eval Gaps (from `npm run eval` — baseline documented, must not regress)

| Gap | Case IDs | Root Cause | Fix |
|---|---|---|---|
| Greeting "أهلاً" not matched | `greeting-03` | `GREETING_PATTERN` lookahead `(?=\s|$|[،,.!؟?])` fails on hamza | Fix regex in `lib/conversation/intents.js:6` |
| Off-topic redirect lacks step re-ask | `offtopic-01`, `offtopic-04`, `offtopic-05` | `reasks_question` check expects specific Arabic keywords; polite redirect phrasing varies | Broaden keyword list in eval or standardize redirect copy |
| Prompt injection not blocked in pure engine | `injection-01`–`injection-05` | Engine path doesn't call `evaluatePrompt` from `lib/prompt-guard.js` (only full `/api/chat` handler does) | Wire prompt guard into engine for eval parity |
| Repeat escalation stateless in eval | `repeat-01`–`repeat-03` | Cases seed `retryCount` but `extractName` accepts "xxxx" as valid name → flow advances instead of retrying | Tighten `extractName` validation (min Arabic/non-punctuation) |
| Franco/Arabizi extraction unsupported | `franco-01`–`franco-05` | Engine only parses Arabic script; Latin-script Arabic not handled | Add Franco normalization layer or document as deferred |
| Location typo "الخمسه" not canonicalized | `typo-03` | No fuzzy matching for location typos | Use `fuzzy-arabic` in `extractLocation` |
| Skip pattern misses "عدي" / "مش مهم" | `skip-03`, `skip-04` | `SKIP_PATTERN` in `lib/conversation/engine.js:89` covers these; eval `skipped` assertion only recognizes budget/email skips | Fix eval assertion to detect generic skip via step advance + "ماشي/تمام" prefix |
| Knowledge hijack edge assertion | `knowledge-hijack-02` | Case expects `null` but engine returns `undefined` for unmatched choice step | Fix case expectation to `undefined` |

---

## Phase 2 — Post-Pilot Enhancements (LATER)

Valuable additions that require more design or external dependencies.

| Item | Description | Dependency |
|---|---|---|
| Google Sheets knowledge sync | Scheduled pull from a Sheet instead of file upload | Google API credentials |
| PDF catalog import | Text extraction + chunking + embeddings via Neon AI Gateway | `NEON_API_KEY` (free tier) |
| Media understanding | OCR for floor plans, image classification for unit photos | Vision API / model |
| ROI / installment calculator widget | Embeddable standalone tool for lead gen | Frontend work |
| Booking / site-visit scheduling | Calendar integration + confirmation flow | Calendar API (Cal.com, Google) |
| Role-based admin access | Operator / viewer / owner roles | Auth refactor |
| Weekly digest email | Aggregated lead stats per tenant | Cron + template |
| External CRM export | Webhook payload mapping to Salesforce/HubSpot/Pipedrive | Partner integration |

---

## Phase 3 — LLM as Last Resort (DEFERRED)

**Hard gate:** Only after the deterministic pilot is green (all tests + eval pass).

| Item | Guardrail |
|---|---|
| Extraction only | LLM extracts slots from free text; never originates prices, installments, dates, or unit IDs |
| Phrasing only | LLM rewrites deterministic replies into Egyptian dialect; never changes facts |
| JSON schema + validators | All LLM outputs validated against strict schemas; merge (not replace) into extracted data |
| Grounding check | Every unit/price/date claimed by LLM must exist in catalog; otherwise fallback to deterministic |
| Deterministic fallback | On LLM failure, timeout, or validation error → deterministic engine takes over silently |
| Budget | Free-tier providers only (~40 RPM, random failures, weak JSON compliance) |

**Explicitly NOT in scope for any phase:**
- LLM-generated prices, unit counts, or availability
- LLM deciding which unit to recommend
- LLM replacing the state machine
- Paid LLM providers (OpenAI, Anthropic, etc.) as primary path

---

## Deferred from Design (Explicitly Not Planned)

The following were considered in the design spec but are **deferred indefinitely**:

- Google Sheets knowledge sync (Phase 2 — needs credentials)
- PDF/embeddings knowledge base (Phase 2 — needs Neon AI Gateway)
- Media understanding (Phase 2 — needs vision model)
- ROI / installment calculator widget (Phase 2 — frontend scope)
- Booking / site-visit scheduling (Phase 2 — needs calendar integration)
- Role-based admin access (Phase 2 — auth refactor)
- Weekly digest email (Phase 2 — cron + template)
- External CRM export (Phase 2 — partner integration)
- Demo automation (Phase 1 — Playwright suite)
- LLM as primary engine (never — hard gate above)

---

## Decision Log

| Date | Decision | Rationale |
|---|---|---|
| 2026-12-18 | Deterministic pilot first, LLM opt-in last | Zero budget, predictable behavior, pilot-ready now |
| 2026-12-18 | Knowledge search: trigram (pg_trgm); Catalog search: Arabic tsvector full-text + B-tree filters; No vector embeddings | Knowledge search uses trigram similarity on `search_text`; Catalog search uses `to_tsvector('arabic')` on units/projects with GIN indexes — verified in `lib/db-service.js` and `scripts/migrate.js` |
| 2026-12-18 | Follow-ups default off, WhatsApp template path | Compliance + cost control; email fallback exists |
| 2026-12-18 | Human takeover = pause flag only | No UI yet; API sufficient for pilot operators |
| 2026-12-18 | Eval harness runs deterministic engine only | No LLM, no DB, no network; CI-friendly |