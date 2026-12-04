# Phase 3 — Handoff, Follow-up & Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add lead handoff, automated follow-up, and analytics/ROI to the existing multi-industry platform without breaking Phase 1/2 behavior.

**Architecture:** Extend the existing Express + PostgreSQL/Neon + in-memory fallback stack. Lead lifecycle and handoff/follow-up state live on `leads`; tenant configuration lives on `tenants`; follow-up touches are a durable `followup_jobs` queue processed by a protected cron endpoint. Analytics uses indexed live queries plus a `analytics_daily` pre-aggregation table.

**Tech Stack:** Node 24 ESM, Express 5, pg (Neon), nodemailer, vitest 5, Vercel.

**Spec:** Phase 3 brief in the user request (status lifecycle, handoff, follow-up, analytics, admin UI, tests, docs).

## Global Constraints

- 239 existing tests must keep passing; add 25+ tests (target: 264+ passing).
- Do not remove or replace working behavior; extend it.
- No TODOs, placeholders, or mock data in production paths.
- Bot copy: Egyptian Arabic; UI copy: simple MSA; code/commits/docs: English.
- Commit and push to `main`.

## Review Focus

- Backward compatibility for legacy status labels (`New Lead`, `Contacted`, `Interested`, `Meeting`).
- Handoff/follow-up idempotency under repeated cron runs and retries.
- SSRF protection on handoff webhooks; no secrets in public widget responses.
- Real-estate golden conversation behavior remains unchanged.

---

## Task 1: Lead status lifecycle

**Files:**
- Create: `lib/lead-status.js`
- Modify: `lib/schema.sql`, `lib/migrate.js`, `lib/db-service.js`, `lib/memory-store.js`, `lib/lead-mapper.js`, `src/server.js`
- Test: `tests/lead-status.test.js`

**Interfaces:**
- Produces: `LEAD_STATUSES`, `normalizeStatus`, `isValidStatus`, `canTransition`, `validateStatusTransition`.
- Produces: `PATCH /api/leads/:id/status`.
- Leads expose `contactedAt`, `statusChangedAt`.

- [ ] Write failing tests for valid transitions, invalid transitions, auth, legacy aliases, and default status.
- [ ] Run: `npx vitest run tests/lead-status.test.js` → FAIL.
- [ ] Implement lifecycle + columns + endpoint.
- [ ] Run test → PASS; run lead tests.
- [ ] Commit: `feat(leads): add status lifecycle and transition endpoint`.

## Task 2: Handoff settings

**Files:**
- Modify: `lib/schema.sql`, `lib/migrate.js`, `lib/db-service.js`, `lib/memory-store.js`, `lib/lead-mapper.js`, `src/server.js`
- Test: `tests/handoff.test.js`

**Interfaces:**
- Tenant fields: `handoffEnabled`, `handoffMethod`, `handoffEmail`, `handoffWebhookUrl`, `handoffOnStatus`.
- `GET/PATCH /api/tenants/:id/handoff`.

- [ ] Write failing tests for defaults, update, webhook URL validation, and auth.
- [ ] Run → FAIL.
- [ ] Implement schema + service + endpoints.
- [ ] Run → PASS.
- [ ] Commit: `feat(handoff): add tenant handoff settings`.

## Task 3: Email and webhook handoff

**Files:**
- Create: `lib/email.js`, `lib/handoff.js`
- Modify: `api/lead.js`, `api/widget.js`, `src/server.js`, `lib/db-service.js`, `lib/memory-store.js`, `.env.example`
- Test: `tests/handoff.test.js`

**Interfaces:**
- `sendEmail({to, subject, html, text, transport})`
- `buildHandoffEmail({lead, tenant})`
- `triggerLeadHandoff({lead, tenant, settings, transport})` → `{triggered, method, success, skipped, error}`
- Trigger on Hot lead creation or status reaching `handoffOnStatus`.
- Lead fields: `handoffStatus`, `handoffSentAt`, `handoffError`.

- [ ] Write failing tests with a fake transporter and mocked fetch; assert idempotency and SSRF rejection.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(handoff): send email and webhook handoffs for hot leads`.

## Task 4: Follow-up scheduling

**Files:**
- Create: `lib/followup.js`
- Modify: `lib/schema.sql`, `lib/migrate.js`, `lib/db-service.js`, `lib/memory-store.js`, `lib/lead-mapper.js`, `src/server.js`
- Test: `tests/followup.test.js`

**Interfaces:**
- Tenant fields: `followupEnabled`, `followupSequence`, `followupQuietHours`, `followupMaxTouches`.
- `GET/PATCH /api/tenants/:id/followup`.
- `scheduleFollowupsForLead({leadId, tenantId, settings, now})` respects quiet hours and max touches.
- `saveConversation(..., role="user")` cancels pending follow-ups.
- Follow-up jobs are unique per `(lead_id, touch_index)`.

- [ ] Write failing tests for sequence, quiet hours, max touches, stop-on-reply, auth.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(followup): schedule quiet-hour aware follow-ups`.

## Task 5: Follow-up cron processor

**Files:**
- Modify: `lib/followup.js`, `src/server.js`, `vercel.json`, `.env.example`
- Test: `tests/followup.test.js`

**Interfaces:**
- `processDueFollowups({now, limit, transport})` → `{processed, sent, skipped, failed}`.
- `POST/GET /api/cron/followups` protected by `CRON_SECRET`.
- Claim jobs atomically before sending; never send the same touch twice.

- [ ] Write failing tests for due processing, idempotency, quiet-hour reschedule, cron auth.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(followup): process due follow-ups from cron`.

## Task 6: Analytics service and APIs

**Files:**
- Create: `lib/analytics-export.js`
- Modify: `lib/analytics.js`, `lib/db-service.js`, `lib/memory-store.js`, `lib/schema.sql`, `lib/migrate.js`, `src/server.js`
- Test: `tests/analytics.test.js`

**Interfaces:**
- `GET /api/analytics/overview`
- `GET /api/analytics/leads-by-day`
- `GET /api/analytics/leads-by-source`
- `GET /api/analytics/conversion-funnel`
- `GET /api/analytics/export?format=csv`
- `analytics_daily` pre-aggregation table.

- [ ] Write failing tests for metrics, funnel, source/day breakdown, auth.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(analytics): add overview, funnel, breakdown APIs`.

## Task 7: CSV export

**Files:**
- Create: `lib/analytics-export.js` (shared with Task 6)
- Test: `tests/analytics.test.js`

- [ ] Write failing test asserting header/columns, BOM, escaping, and auth.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(analytics): export leads CSV`.

## Task 8: Admin analytics dashboard

**Files:**
- Modify: `public/admin.html`, `public/admin.js`
- Test: `tests/admin-html.test.js`

- [ ] Write failing tests for analytics cards, chart, source table, and lifecycle status controls.
- [ ] Run → FAIL.
- [ ] Implement.
- [ ] Run → PASS.
- [ ] Commit: `feat(admin): add analytics dashboard and lifecycle controls`.

## Task 9: Integration and regression tests

**Files:**
- Test: `tests/handoff-integration.test.js`, existing suite

- [ ] Add end-to-end tests: Hot lead → handoff; follow-up scheduled → processed; analytics aggregation.
- [ ] Run full suite → PASS (264+).
- [ ] Commit: `test(phase3): cover handoff, follow-up and analytics end to end`.

## Task 10: Documentation, migration, deploy

**Files:**
- Create: `docs/handoff.md`, `docs/followup.md`, `docs/analytics.md`
- Modify: `README.md`, `docs/api.md`, `.env.example`

- [ ] Update documentation.
- [ ] Run live Neon migration and verify columns/tables.
- [ ] Run full suite.
- [ ] Commit: `docs: document handoff, follow-up and analytics`.
- [ ] Push `main`; deploy; verify production endpoints.
