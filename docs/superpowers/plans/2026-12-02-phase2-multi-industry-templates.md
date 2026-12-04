# Phase 2 — Multi-Industry Template System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a declarative per-industry conversation template system on top of the Phase 1 brand platform.

**Architecture:** Global template registry feeds a template-aware conversation engine; tenants select a template; leads are qualified per industry.

**Tech Stack:** Node 24 ESM, Express, helmet/cors, pg (Neon), vitest 5. Vercel legacy `builds`+`routes` (route-level `headers` verified working).

**Spec:** `docs/superpowers/specs/2026-12-01-phase2-multi-industry-templates-design.md`

## Global Constraints

- 197 existing tests must keep passing; Phase 2 adds 20+ new tests (target: >217 passing).
- Real-estate template must remain behaviourally identical (golden tests).
- Bot copy: Egyptian Arabic; UI copy: simple MSA. Code/docs in English only.

## Review Focus

- Tenant-scoped lead queries (Phase 2 adds `tenant_id` filtering; existing admin list currently un-scoped).
- Migration idempotency for new tenant columns (must run on live Neon without data loss).

---

## Task 1: Template registry + types

**Files:**
- Create: `lib/templates/index.js`
- Create: `lib/templates/types.js` (or co-locate types in index)

**Interfaces:**
- Produces: `TEMPLATES` map `{ [id: string]: Template }`, `getTemplate(id) -> Template | null`, `listTemplateIds() -> string[]`, `Template` shape.

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect } from "vitest";
import { TEMPLATES, getTemplate, listTemplateIds } from "../lib/templates/index.js";

describe("lib/templates — registry", () => {
  it("registers the real-estate template as the default/golden", () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual(["clinic","education","gym","restaurant","beauty","realestate"].sort());
    expect(getTemplate("realestate")).toBeTruthy();
    expect(listTemplateIds()).toContain("realestate");
  });
  it("returns null for unknown ids", () => { expect(getTemplate("nope")).toBeNull(); });
});
```

- [ ] **Step 2: Run test to verify it fails** — `npx vitest run tests/templates.test.js` → FAIL (module missing).
- [ ] **Step 3: Implement `lib/templates/index.js`** — define `Template` type: `{ id, industry, name, greeting, steps: [{ key, question, quickReplies?, options? }], quickReplies, summaryFormat, closeReply, requiredLeadFields, propertyTypes, purposes, locations }`. Seed `realestate` first with current strings verbatim.
- [ ] **Step 4: Run test to verify it passes**.
- [ ] **Step 5: Commit** — `feat(templates): add multi-industry template registry skeleton`.

## Task 2: Real-estate golden template

**Files:**
- Modify: `lib/templates/index.js` (realestate entry) — exact current strings.
- Test: reuse `tests/conversation-engine.test.js` as golden; must stay green.

- [ ] **Step 1: Write the failing test** — none new; instead add a golden test pinning current behaviour: engine with `realestate` template produces identical reply/state/extracted for the full flow (port existing conversation-engine tests against the new engine signature).
- [ ] **Step 2: Run test to verify it fails** — if we keep the old engine signature the golden tests should already pass; the failing part will be the new engine integration. Adjust per implementation.
- [ ] **Step 3: Implement** — make `realestate` template carry the verbatim strings; keep engine behaviour unchanged.
- [ ] **Step 4: Run tests to verify they pass** — `npx vitest run tests/conversation-engine.test.js tests/multi-tenant-chat.test.js tests/widget*.test.js tests/frontend-widget.test.js tests/embed-widget.test.js`.
- [ ] **Step 5: Commit** — `test(brand): pin real-estate qualification golden flow`.

## Task 3: Clinic + Restaurant templates

**Files:**
- Modify: `lib/templates/index.js` — add `clinic`, `restaurant` templates with their question scripts.

- [ ] **Step 1: Write failing tests** for clinic/restaurant: `getTemplate("clinic")` returns questions; engine processes intro for clinic → step name, greeting from template.
- [ ] **Step 2: Run test → FAIL**.
- [ ] **Step 3: Implement template entries**.
- [ ] **Step 4: Run tests → PASS**.
- [ ] **Step 5: Commit** — `feat(templates): add clinic and restaurant conversation templates`.

## Task 4: Beauty + Education + Gym templates

- [ ] **Step 1: Write failing tests** for the remaining three templates.
- [ ] **Step 2: Run → FAIL**. **Step 3: Implement** entries. **Step 4: Run → PASS**. **Step 5: Commit** — `feat(templates): add beauty, education and gym templates`.

## Task 5: Database schema — template fields

**Files:**
- Modify: `lib/schema.sql`, `lib/migrate.js` (idempotent ALTER/CREATE additions).
- Test: extend `tests/integration/neon.test.js`? Keep existing; add unit-style test via migrate statements shape? Real DB integration test already runs migration.

- [ ] **Step 1: Write failing test** — e.g. `tests/template-db.test.js` asserting migration statements include the new columns (against migration promise shape) and that tenant mapping accepts `templateId`.
- [ ] **Step 2: Run → FAIL**. **Step 3: Implement** migration columns `template_id`, `industry`, `attributes JSONB`, `allowed_origins JSONB` with idempotent statements (no destructive ops). **Step 4: Run existing suite → PASS**. **Step 5: Commit** — `feat(db): add template and origin fields to tenants`.

## Task 6: Conversation engine dynamic template loading

**Files:**
- Modify: `lib/conversation/engine.js` — accept template param.
- Modify: `lib/conversation/system-prompt.js` — export builder from template.
- Modify: `api/chat.js` — resolve template by `tenantConfig.templateId`.

**Interfaces:**
- Consumes: `Template` from `lib/templates/index.js` (Task 1); `tenantConfig` from `lib/tenant.js` (Phase 1 fields + Phase 2 `templateId`).
- Produces: `createConversationEngine(template: Template = getTemplate("realestate")) -> ConversationEngine` where
  `ConversationEngine.process({ message, quickReply, state })` →
  `{ reply, quickReplies, state: { ...nextState, lastActivityAt }, extracted, isComplete }`.
  `createAiAdapter()` (mock) internally calls `createConversationEngine(template)` with the tenant's template.
- Produces: `buildSystemPrompt(template) -> string` in `lib/conversation/system-prompt.js`.

- [ ] **Step 1: Write failing tests** — engine created from clinic template behaves per clinic script; realestate default equals golden.
- [ ] **Step 2: Run test → FAIL**. **Step 3: Implement** (engine signature + template resolution + prompt builder). **Step 4: Run → PASS**. **Step 5: Commit** — `feat(chat): load conversation template dynamically per tenant`.

## Task 7: API endpoints — templates + origins

**Files:**
- Modify: `api/widget.js` or new `api/templates.js`; modify `src/server.js` routes; modify `lib/tenant.js`/`lib/db-service.js` for allowed origins.

- [ ] **Step 1: Write failing tests** for `GET /api/templates`, origin add/list/remove endpoint.
- [ ] **Step 2: Run → FAIL**. **Step 3: Implement**. **Step 4: Run → PASS**. **Step 5: Commit** — `feat(api): template list + tenant origin endpoints`.

## Task 8: Admin dashboard — template selector + origin manager

**Files:**
- Modify: `public/admin.html`, `public/admin.js`, `public/admin-login` untouched.

- [ ] **Step 1: Write failing tests** (admin endpoints for updating tenant template/origins; or test admin.js rendering hooks).
- [ ] **Step 2: Run → FAIL**. **Step 3: Implement** UI. **Step 4: Run → PASS**. **Step 5: Commit** — `feat(admin): template selector and origin manager`.

## Task 9: Tests — 20+ new (target suite > 217 passing)

- [ ] **Step 1: Write new failing tests** across `tests/templates*.test.js`, `tests/engine-templates.test.js`, `tests/db-templates.test.js` (registry, golden, per-industry flows, API, migration fields) — aim for 22+ new tests.
- [ ] **Step 2–5:** run full suite, fix regressions, run integration, commit.

## Task 10: Documentation

- [ ] **Step 1: Write `docs/templates.md`** + update README + docs/api.md.
- [ ] **Step 2: Commit** — `docs(templates): Phase 2 documentation`.

---

## Agent Notes for Phase 2 executor

- Keep `lib/ai/mock-adapter.js` contract stable: `generateReply({message, quickReply, state, tenantConfig})`.
- Keep API error envelope `{ error: { code, message } }` and widget response shapes stable.
- Tenant lookup by clientId: widget demo must keep working (`demo`).
- Admin leads list currently un-scoped by tenant — when adding tenant fields, consider scoping (part of Task 8 risk list).
- The user approved this plan's order; execute tasks sequentially within the phase, commit each task, run the full suite before declaring phase done.
