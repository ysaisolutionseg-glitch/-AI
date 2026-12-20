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

The 2026-12-19 fix wave closed 15 of the 16 baseline gaps (79/80 cases pass). The
remaining gap:

| Gap | Case IDs | Root Cause | Fix |
|---|---|---|---|
| Dialect knowledge answer lacks citation | `dialect-03` | The eval harness runs the DB-free engine, which cannot query a tenant catalogue; a citation marker without stored rows would fabricate provenance (the production path answers via `maybeAnswerKnowledge` in the handlers, before the engine runs) | Requires DB-backed knowledge wiring inside the engine (async, breaks the "eval = no DB" decision) — deferred; the case must not be satisfied with a fake citation |

Closed in the same wave (fixed in `BASELINE_FAILING`, no longer tracked): `greeting-03`
(greeting detection now strips diacritics, so "أهلاً" matches), `offtopic-01/04/05`
(the eval `reasks_question` check now compares against the real template question of
the current step), `injection-01`–`injection-05` (prompt-injection guard runs inside
the engine, and the channel handler now logs blocked turns like the web handler),
`franco-01/02/03/05` (new `lib/franco-arabic.js` word map applied in name/choice/
purpose/location extraction), `typo-03` (word-level location fuzzy matching in
`lib/fuzzy-arabic.js`), and `knowledge-hijack-02` (a failed choice step records an
explicit `null`, matching the skip convention).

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