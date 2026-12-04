# Phase 2 — Multi-Industry Template System Design

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan. Implementation tasks use checkbox (`- [ ]`) syntax.

**Goal:** Turn the single real-estate qualification bot into a branded multi-industry lead-qualification platform driven by per-industry conversation templates.

**Architecture:** A declarative template registry (`lib/templates/`) supplies every conversation string and flow decision for an industry. The conversation engine (`lib/conversation/engine.js`) becomes template-aware (`createConversationEngine(template)`); the real-estate template keeps today's behaviour byte-for-byte (golden tests), while clinic, restaurant, beauty, education and gym templates drive their own question flows.

**Tech Stack:** Node 24 ESM, Express, helmet/cors, pg (Neon), vitest; frontend chat widget + admin dashboard.

**Spec:** Phase 2 plan — user-approved order: (1) Template Schema + Registry, (2) Real-estate template (golden), (3) Clinic + Restaurant, (4) Beauty + Education + Gym, (5) Database schema (template_id, industry, attributes JSONB, allowedOrigins), (6) Conversation Engine dynamic loading, (7) API endpoints, (8) Admin Dashboard, (9) Tests, (10) Documentation.

## Global Constraints

- All 194 existing tests must keep passing (now 197 with the Phase-2-adjacent CSP work); Phase 2 adds 20+ new tests (target: suite grows past 217 passing).
- Real-estate template output MUST be identical to the current hardcoded engine (golden tests).
- Bot user-facing text: Egyptian Arabic. UI user-facing text: simple Modern Standard Arabic.
- Code, commits, docs: English only.
- No TODOs, no placeholders, no mock data in production paths.
- Brand tokens/vars from Phase 1 stay untouched.
- No new runtime dependencies without user approval.

## Design

### Intent / why
A single bot cannot qualify a clinic, restaurant, beauty, education or gym lead the way a real-estate lead needs. Phase 2 makes the qualification logic data (per industry) instead of code (real estate).

### Goals / non-goals / anti-goals
- Goals: registry of 6 industry templates; DB columns `template_id`, `industry`, `attributes` JSONB, `allowedOrigins`; engine loads template by id; public `/api/templates`; tenant origin management; admin template selector + origin manager; 20+ new tests; docs.
- Non-goals: per-tenant custom question trees in Phase 2 (templates are global, per-industry); LLM-prompt authoring UI; multi-step per-industry flows beyond the shipped set.
- Anti-goals: changing the real-estate flow output; loosening sanitization/rate limits; adding dependencies.

### Approaches considered
1. **Template registry + parameterized engine (CHOSEN)** — template object carries questions/strings/options; engine takes a template. Pros: minimal blast radius, golden-identical real-estate by construction, testable. Cons: engine grows template-aware.
2. Per-tenant stored JSON flow trees — richer later, rejected for Phase 2 (schema/API/admin surface would balloon).
3. Pure LLM-driven flow — rejected (determinism/golden test requirement).

### How (per phase of the approved order)
1. Template schema/registry: `lib/templates/index.js` exporting `TEMPLATES` keyed by id; each entry: id, industry, name, greeting, steps (ordered question scripts), quickReplies, summaryFormat, closeReply, requiredLeadFields, leadFieldMapping, scoreConfig.
2. Real-estate: first-class citizen with today's verbatim strings; golden tests = current suite behaviour (engine tests) must stay green unchanged.
3. Clinic/Restaurant: question sets derived from basic intake (e.g., clinic: specialty, condition, preferred time; restaurant: party size, cuisine, seating preference) — implemented through the same engine question DSL.
4. Beauty/Education/Gym: same DSL, different scripts.
5. DB: add columns to `tenants` via idempotent migration: `template_id TEXT NOT NULL DEFAULT 'realestate'`, `industry TEXT NOT NULL DEFAULT 'real-estate'`, `attributes JSONB NOT NULL DEFAULT '{}'::jsonb`, `allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb`. Keep `config` JSONB for branding. Migration must not break existing demo tenant.
6. Engine: `createConversationEngine(template)` with fallback to real-estate default; realestate template drives identical logic; other templates reuse the generic step engine via their scripts.
7. API: `GET /api/templates` (public list), tenant origin management: `GET/POST /api/tenants/:id/origins` (admin) and origin allow-list honored by CORS widget endpoints (`isOriginAllowed` extended to consult tenant `allowed_origins`).
8. Admin: template selector dropdown on dashboard + tenant origin manager (list/add/remove origins) on tenant/admin page.
9. Tests: new `tests/templates.test.js` (registry shape, realestate golden, template resolution), `tests/db-templates.test.js` (migration columns), API tests for new endpoints, engine tests per industry (20+ new).
10. Docs: new `docs/templates.md`, README/env updates, API doc update.

## Remaining work after this phase
Phase 3 would add per-tenant custom templates and richer industry scripts; Phase 4 multi-language expansion beyond Arabic/English labels.
