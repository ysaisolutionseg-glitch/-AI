# Dalil Platform Upgrade — Milestone 1 Implementation Plan (Auth Split, Admin Re-engineering, Client Portal)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split platform-admin and client authentication, rebuild the admin dashboard into five clear sections, and ship a premium client portal (tenant's own data in the tenant's company identity) with in-portal notifications.

**Architecture:** Two independent session namespaces on one Express app (`lib/admin.js` untouched for admin; new `lib/portal-auth.js` for portal). Tenant-scoped portal APIs derive `tenantId` from the session only. A rebuilt classic-script admin SPA (`public/admin.html|js`) with five sections; a new classic-script portal (`public/portal/`). Migrations v5 (`tenant_users`) and v6 (`notifications`) appended to `lib/migrate.js` and mirrored in `lib/schema.sql`; both DB backends (`lib/db-service.js`, `lib/memory-store.js` + `tests/helpers/mock-db.js`) gain the same new functions.

**Tech Stack:** Node.js/Express, Neon PostgreSQL, Vitest, classic-script vanilla JS, `crypto.scrypt` for passwords (no new dependencies).

**Spec:** `docs/superpowers/specs/2026-12-20-dalil-platform-upgrade-design.md` (§5.1–§5.4, §5.2 knowledge/widget, §8 criteria 1–3, 7). Milestone 2 (AI model layer + LLM strict rules + learning loop, spec §5.5–§5.7) gets its own plan after this one.

## Global Constraints

- Baseline before any task: **1508 passed / 8 skipped, 118 test files (+1 skipped)** on `feat/dalil-platform-upgrade` at `7b23caa` — the suite must never drop below green; every feature lands with Vitest tests (TDD).
- Zero new paid services; **no LLM calls and no network in tests**; no new runtime dependencies (Node built-ins only).
- Migrations are append-only: this milestone appends **v5** and **v6** only; never edit v1–v4; `lib/schema.sql` mirrors every migration; runtime `verifySchemaVersion` expectation moves to the latest applied version.
- Both data backends stay in sync: every new function exists in `lib/db-service.js` AND `lib/memory-store.js`, and is exposed through `tests/helpers/mock-db.js` (see its existing export-wrapping pattern).
- Tenant binding: every portal API resolves `tenantId` from the portal session only — never from body/query params. Admin endpoints keep `requireAdmin`; new admin write routes get `auditAdmin("...")` from `lib/audit.js:73`.
- No user enumeration: login failures return one generic Arabic message + code (`INVALID_CREDENTIALS`) for unknown email and wrong password alike.
- Code/comments/docs/commits in English; user-facing strings in Egyptian Arabic; every new user-facing string gets keys in **both** `ar` and `en` in `public/platform-i18n.js`.
- No frontend framework, no bundler — classic scripts like the existing admin/widget pages.
- `npm run eval` and `tests/eval/` are untouched by this milestone (deterministic engine only).
- One conventional commit per task; working tree clean before starting each task; branch: `feat/dalil-platform-upgrade`.
- Do not weaken existing security (admin auth, rate limiting, SSRF guard, webhook secrets, origin checks).

## Review Focus

The five failure modes most likely to bite a real user of this milestone, each pinned by a test in its owning task:

1. **Cross-tenant data leakage through any portal endpoint** — a reasonable person expects that no portal URL, query param, or crafted id can ever return another company's leads, transcripts, knowledge or notifications. Pinned: Tasks 4, 5, 6 each carry a "cannot read another tenant's data" test (seed two tenants, request with session of one, assert the other's rows are absent).
2. **Tenant-branding injection into the portal page** — logo/colors come from tenant config; a reasonable person expects a malformed color or a `javascript:` logo URL to be ignored, not injected. Pinned: Task 7 test (invalid color → default palette applied; non-https logo URL → ignored; strings never interpolated raw into HTML).
3. **Login enumeration and email normalization** — a reasonable person expects `Ali@X.COM ` and `ali@x.com` to be the same account, and identical error responses whether the email exists or the password is wrong. Pinned: Task 2 tests (normalization; identical 401 body/code for both failure kinds).
4. **Session-namespace confusion** — a reasonable person expects logging into the portal to not grant admin, and logging out of one surface to not end the other session. Pinned: Task 2 tests (admin cookie on a portal route → 401; portal logout leaves admin cookie untouched; vice versa via existing admin tests).
5. **Monthly usage aggregation boundaries** — a reasonable person expects a month's totals to include every `llm_usage` row dated inside that month and no others, grouped by the stored UTC date string (as `recordLLMUsage` writes it), not by server-local parsing. Pinned: Task 8 test (rows on the 1st and last day of the month and one row in the adjacent month; only in-month rows counted).

---

### Task 1: `tenant_users` migration (v5) + portal auth primitives

**Files:**
- Modify: `lib/migrate.js` (append version 5), `lib/schema.sql` (mirror), `lib/portal-auth.js` (create)
- Test: `tests/migrate-version.test.js` (extend), `tests/portal-auth.test.js` (create)

**Interfaces:**
- Consumes: existing migration structure (`MIGRATIONS` array in `lib/migrate.js`; follow v3/v4 shape) and the admin cookie/HMAC patterns in `lib/admin.js`.
- Produces (used by Tasks 2–8):
  - `hashPassword(password: string): Promise<string>` — scrypt, format `scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>`
  - `verifyPassword(password: string, stored: string): Promise<boolean>` — constant-time compare; returns `false` on malformed stored value (never throws)
  - `createSessionToken(tenantUser: { id: string, tenantId: string }): string` — `base64url(payload).signature`, payload `{ tenantUserId, tenantId, v: <sessionVersion>, iat }`, HMAC-SHA256 with the portal secret
  - `verifySessionToken(token: string): { tenantUserId: string, tenantId: string } | null` — null on any tamper/expiry/version mismatch
  - `getPortalCookieName(): string` — `__Host-ys_portal` when `NODE_ENV==="production"`, else `ys_portal`
  - `setSessionCookie(res, token)` / `clearSessionCookie(res)` — HttpOnly, SameSite=Lax, Secure in production, Path=/ (mirror `lib/admin.js:82` options)
  - `getPortalSessionSecret(): string` — `process.env.PORTAL_SESSION_SECRET`, else `derived:<sha256(ADMIN_SESSION_SECRET + ":portal")>`; exported so tests can pin the fallback

- [ ] **Step 1: Write failing migration test** — in `tests/migrate-version.test.js`, add: after applying all migrations, `getAppliedSchemaVersion()` returns at least 5; querying `information_schema` (or the memory mirror) proves `tenant_users` exists with columns `id, tenant_id, email, password_hash, role, status, created_at, last_login_at` and a unique index on `email`.
- [ ] **Step 2: Run** `npx vitest run tests/migrate-version.test.js` — Expected: FAIL (v5 unknown).
- [ ] **Step 3: Implement** — append v5 to `MIGRATIONS` (CREATE TABLE `tenant_users` with `UNIQUE (email)`, index on `tenant_id`; `role TEXT NOT NULL DEFAULT 'owner'`; `status TEXT NOT NULL DEFAULT 'active'`) and mirror the DDL in `lib/schema.sql`. Create `lib/portal-auth.js` with the exact primitives above (scrypt defaults `N=16384, r=8, p=1`, 32-byte salt).
- [ ] **Step 4: Write failing auth tests** — `tests/portal-auth.test.js`: hash→verify true; wrong password false; malformed stored value → `verifyPassword` resolves false (does not throw); token roundtrip returns `{tenantUserId, tenantId}`; flipping one payload char → `verifySessionToken` returns null; cookie name per env; cookie options (HttpOnly/SameSite/Secure) asserted via a stub `res`.
- [ ] **Step 5: Run** `npx vitest run tests/portal-auth.test.js tests/migrate-version.test.js` — Expected: PASS.
- [ ] **Step 6: Commit** — `feat(auth): tenant_users migration v5 + portal session primitives`

### Task 2: Tenant-user data layer + portal login/logout/change-password + `requireTenantUser`

**Files:**
- Modify: `lib/db-service.js`, `lib/memory-store.js`, `tests/helpers/mock-db.js`, `lib/portal-auth.js`, `src/server.js`, `lib/config.js` (rate limit entry)
- Test: `tests/portal-login.test.js` (create)

**Interfaces:**
- Consumes: Task 1 primitives; the `createRateLimitStore(name, windowMs)` pattern (`src/server.js:174`); admin lockout test patterns (`tests/admin-lockout.test.js`).
- Produces (used by Tasks 3–7):
  - Data layer (same signature in `lib/db-service.js` and `lib/memory-store.js`):
    - `createTenantUser({ tenantId, email, passwordHash }): Promise<user>` — lowercases/trims email; rejects with `Error("EMAIL_TAKEN")` when the email exists (global unique)
    - `getTenantUserByEmail(email: string): Promise<user | null>`
    - `getTenantUserById(id: string): Promise<user | null>`
    - `setTenantUserStatus(userId, status: "active" | "disabled"): Promise<user>`
    - `updateTenantUserPassword(userId, passwordHash): Promise<user>`
    - `touchTenantUserLogin(userId): Promise<void>`
  - `requireTenantUser(req, res, next)` — verifies the portal cookie, loads the user, rejects (`401 PORTAL_AUTH_REQUIRED`) when missing/disabled; attaches `req.portalUser = { id, tenantId, email }`
  - Routes in `src/server.js`: `POST /api/portal/login` `{email, password}`; `POST /api/portal/logout`; `POST /api/portal/change-password` `{currentPassword, newPassword}` (min 8 chars)
  - Rate limit store `"portal-login"` (5 failures / 15 min / IP, then 429 `PORTAL_LOCKED` with `retryAfterSeconds`)

- [ ] **Step 1: Write failing tests** — `tests/portal-login.test.js`: (a) login with seeded user returns 200, sets the portal cookie, body `{ user: { email, tenantId } }` (no hash in response); (b) unknown email and wrong password return the **identical** 401 JSON `{ error: { code: "INVALID_CREDENTIALS" } }`; (c) `" Ali@X.COM "` logs in the same as `ali@x.com`; (d) 6th failed attempt from the same IP → 429; (e) `status:"disabled"` user → 401 even with correct password; (f) `requireTenantUser` with the **admin** cookie (and no portal cookie) → 401; (g) portal logout clears the portal cookie but leaves an existing admin cookie value untouched; (h) change-password with wrong current password → 400, with correct → 200 and old password stops working; (i) `createTenantUser` with an existing email rejects `EMAIL_TAKEN`.
- [ ] **Step 2: Run** `npx vitest run tests/portal-login.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — data-layer functions in both backends + mock-db exposure; `requireTenantUser` + cookie helpers in `lib/portal-auth.js`; routes in `src/server.js` near the admin routes; generic Arabic message `بيانات الدخول غير صحيحة` for INVALID_CREDENTIALS (strings in code where the existing handlers keep them).
- [ ] **Step 4: Run** — Expected: PASS. Then `npm test` (full suite once) — Expected: green.
- [ ] **Step 5: Commit** — `feat(auth): portal login/logout/change-password with tenant-scoped sessions`

### Task 3: Admin account management for tenants

**Files:**
- Create: `api/admin/accounts.js`
- Modify: `src/server.js` (routes), `lib/audit.js` (no change expected — reuse)
- Test: `tests/admin-accounts.test.js` (create)

**Interfaces:**
- Consumes: Task 2 data-layer functions; `requireAdmin`; `auditAdmin(action)` (`lib/audit.js:73`); the tenant-path admin route style (`/api/admin/tenants/:tenantId/...`, see `src/server.js:858-871` session pause/resume).
- Produces (used by Task 8 UI):
  - `GET /api/admin/tenants/:tenantId/accounts` → `{ accounts: [{ id, email, status, createdAt, lastLoginAt }] }` (never `password_hash`)
  - `POST /api/admin/tenants/:tenantId/accounts` `{email, password}` → 201 (409 `EMAIL_TAKEN` on duplicate; 400 when password < 8 chars); audited as `"account.create"`
  - `POST /api/admin/accounts/:userId/reset-password` `{password}` → 200; audited `"account.reset-password"`
  - `POST /api/admin/accounts/:userId/set-status` `{status}` → 200; audited `"account.set-status"`

- [ ] **Step 1: Write failing tests** — all four routes reject without admin session (401); create → account appears in list and can log in via the Task 2 route; duplicate email → 409; short password → 400; reset-password → old password 401, new works; set-status disabled → login 401; each write produced an `admin_audit_log` row with the action name.
- [ ] **Step 2: Run** `npx vitest run tests/admin-accounts.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — `api/admin/accounts.js` handlers calling the Task 2 functions (`hashPassword` for new/reset passwords); register routes in `src/server.js` with `requireAdmin, auditAdmin(...)`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(admin): tenant account management (create, reset, status) with audit`

### Task 4: Portal leads + conversation transcripts API

**Files:**
- Create: `api/portal/leads.js`
- Modify: `src/server.js` (routes)
- Test: `tests/portal-leads.test.js` (create)

**Interfaces:**
- Consumes: Task 2 `requireTenantUser`; existing query helpers `getLeads(filters)` (`lib/db-service.js:107`) and `getConversations(leadId, options)` (`lib/db-service.js:335`) — call them with the session's `tenantId`, never a client-supplied one.
- Produces (used by Task 7):
  - `GET /api/portal/leads?status=&minScore=&source=&page=&pageSize=` → `{ leads: [...], total, page, pageSize }` (same lead shape the admin endpoint returns; default pageSize 20, max 100)
  - `GET /api/portal/leads/:id` → `{ lead, conversations: [...] }` (404 when the lead's `tenant_id` ≠ session tenant — do not distinguish "exists elsewhere")

- [ ] **Step 1: Write failing tests** — seed two tenants with leads (use the mock-db seeding pattern from `tests/chat-handler.test.js`): (a) portal session of tenant A lists only A's leads; (b) `?tenantId=<B>` is ignored — response still scoped to A; (c) lead detail of a B lead requested by an A session → 404; (d) detail includes conversations ordered by `created_at`; (e) filters work (`status=Hot`, `minScore=60`); (f) no portal session → 401.
- [ ] **Step 2: Run** `npx vitest run tests/portal-leads.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — `api/portal/leads.js` with the two handlers; register under `requireTenantUser`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(portal): tenant-scoped leads and conversation transcripts API`

### Task 5: Portal knowledge + widget/origins API (manual Q&A file)

**Files:**
- Create: `api/portal/knowledge.js`, `api/portal/widget.js`
- Modify: `lib/knowledge/service.js` (manual file helper), `src/server.js` (routes)
- Test: `tests/portal-knowledge.test.js` (create)

**Interfaces:**
- Consumes: Task 2 `requireTenantUser`; the knowledge import pipeline internals (`api/knowledge.js`: upload parsing, dry-run `{accepted, rejected}` contract, availability canonicalization) and `lib/knowledge/service.js` functions the admin router calls; existing origins logic (`src/server.js:656,711`).
- Produces (used by Task 7; the manual file is also written by Milestone 2's ask-and-learn):
  - `ensureManualKnowledgeFile(tenantId): Promise<fileRow>` — idempotent; one per tenant; metadata `{ name: "أسئلة وأجوبة يدوية", source: "manual" }`; **must be excluded from delete in every path**
  - `GET /api/portal/knowledge` → `{ files: [...], rows: [...] }` for the session tenant
  - `POST /api/portal/knowledge/upload` — multipart CSV/Excel, `dryRun` first then confirm; same per-row `{accepted, rejected}` contract as the admin import
  - `DELETE /api/portal/knowledge/files/:fileId` → 409 `{ error: { code: "MANUAL_FILE_PROTECTED" } }` for the manual file; deletes other own files
  - `POST /api/portal/knowledge/qa` `{question, answer}` → creates/updates a row inside the manual file; `PATCH /api/portal/knowledge/rows/:rowId` `{answer}` → edits (own rows only)
  - `GET /api/portal/widget` → `{ clientId, origins, snippet }` (snippet = the exact `<script src=".../widget/embed.js" data-bot-id="...">` string)
  - `PUT /api/portal/origins` `{ origins: string[] }` → validated (public https URLs only, existing rules) and saved for the session tenant

- [ ] **Step 1: Write failing tests** — (a) knowledge list returns only the session tenant's files/rows; (b) upload dry-run returns counts and persists nothing; confirm persists rows with canonicalized availability; (c) manual Q&A add creates/uses the manual file exactly once and the row is searchable in the tenant's grounded answers path (call the knowledge service search the way `lib/knowledge/answer.js` does); (d) DELETE on the manual file → 409 from the portal route **and** from the admin delete path; (e) PATCH another tenant's row → 404; (f) widget snippet contains the tenant's clientId; origins PUT rejects `http://` and private-range URLs; (g) no session → 401.
- [ ] **Step 2: Run** `npx vitest run tests/portal-knowledge.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — manual-file helper in `lib/knowledge/service.js` (guarded against duplicate creation), portal routers reusing the admin pipeline internals with tenant from session; register routes.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(portal): tenant knowledge manager with protected manual Q&A + widget/origins API`

### Task 6: Notifications (migration v6) + hot-lead writing + portal endpoints

**Files:**
- Modify: `lib/migrate.js` (append v6), `lib/schema.sql`, `lib/db-service.js`, `lib/memory-store.js`, `tests/helpers/mock-db.js`, `api/chat.js` (completion side effects), `lib/conversation/handler.js` (channel lead/handoff path)
- Create: `api/portal/notifications.js`
- Test: `tests/portal-notifications.test.js` (create)

**Interfaces:**
- Consumes: `classifyScore(score)` (`lib/scoring.js:3` — "Hot" at ≥ 60); the lead-completion points: web (`runCompletedLeadSideEffects` path in `api/chat.js`) and channel (`lib/conversation/handler.js` where the lead is saved/handoff fires).
- Produces (used by Task 7; Milestone 2 adds `knowledge_gap` type):
  - Migration v6: `notifications` table — `id UUID PK`, `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`, `type TEXT NOT NULL` (`hot_lead` | `handoff` | `knowledge_gap` | `system`), `title TEXT NOT NULL`, `body TEXT`, `lead_id UUID NULL`, `channel TEXT NOT NULL DEFAULT 'portal'`, `read_at TIMESTAMPTZ NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, index `(tenant_id, created_at DESC)`
  - Data layer: `createNotification({ tenantId, type, title, body, leadId })`, `listNotifications(tenantId, { unreadOnly, limit, offset })`, `markNotificationRead(tenantId, notificationId)`, `countUnreadNotifications(tenantId)`
  - Routes: `GET /api/portal/notifications`, `GET /api/portal/notifications/unread-count` → `{ count }`, `PATCH /api/portal/notifications/:id/read`

- [ ] **Step 1: Write failing tests** — (a) a completed web lead with score ≥ 60 creates one `hot_lead` notification for that tenant with the lead id; a score < 60 lead creates none; (b) the channel handoff path creates a `handoff` notification; (c) list returns newest-first, only session tenant's rows; (d) unread-count reflects `read_at IS NULL`; mark-read is idempotent and refuses another tenant's notification id (404); (e) no session → 401.
- [ ] **Step 2: Run** `npx vitest run tests/portal-notifications.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — v6 migration + mirror; data layer in both backends + mock-db; write the notification inside the existing side-effect blocks (web: where `saveLead` result is handled in `api/chat.js`; channel: where the handler completes/hands off in `lib/conversation/handler.js`) — failure to write a notification must never fail the lead flow (catch + log); routes under `requireTenantUser`.
- [ ] **Step 4: Run** `npx vitest run tests/portal-notifications.test.js tests/chat-handler.test.js tests/conversation-handler.test.js` — Expected: PASS (existing suites stay green).
- [ ] **Step 5: Commit** — `feat(notifications): tenant notifications with hot-lead + handoff writers and portal API`

### Task 7: Client portal frontend (identity, sections, notifications)

**Files:**
- Create: `public/portal/index.html`, `public/portal/portal.js`, `public/portal/portal.css`, `api/portal/branding.js`
- Modify: `src/server.js` (`GET /portal` route), `vercel.json` (`/portal` route + CSP), `public/platform-i18n.js` (ar + en keys)
- Test: `tests/portal-frontend.test.js` (create; follow the DOM-testing patterns of `tests/frontend-widget.test.js`)

**Interfaces:**
- Consumes: every endpoint from Tasks 2, 4, 5, 6; `tenants.config` branding fields `primaryColor`, `accentColor`, `logo` (`lib/schema.sql:291`).
- Produces:
  - `GET /api/portal/branding` → `{ companyName, logo, primaryColor, accentColor }` — colors must match `/^#[0-9a-fA-F]{6}$/` else the platform defaults are returned; `logo` must be an `https:` URL else `null` (validated server-side; the portal never interpolates these values into HTML raw — colors go to CSS custom properties only, logo into an `<img src>` with the validated URL)
  - `GET /portal` — serves the portal page; `vercel.json` gains a `/portal` route with the `/admin` CSP plus `img-src 'self' https: data:` for tenant logos
  - Portal page: login view (platform-branded) → app view with sections **Overview** (value strip: leads today/week, Hot/Warm/Cold counts, instant-answer stats), **Leads** (table + score badges + detail with transcript), **Analytics** (own data only), **Knowledge** (list/upload/manual Q&A, manual file shown but delete hidden), **Widget** (snippet + copy button + origins editor), **Notifications** (bell + unread badge + list + mark-read, 30s polling), **Settings** (change password; branding display)
  - i18n: every portal string registered under both `ar` and `en`

- [ ] **Step 1: Write failing tests** — `tests/portal-frontend.test.js`: (a) unauthenticated page renders the login form (no data sections); (b) after stubbing a portal session, sections render from the API responses (leads table rows, unread badge count, knowledge files list); (c) branding endpoint returns defaults for invalid color (`"javascript:alert(1)"`, `"red"`) and drops a non-https logo; (d) the page applies colors only via CSS custom properties (assert no `innerHTML` insertion of config values in `portal.js` source); (e) every string key used by `portal.js` exists in **both** `ar` and `en` maps (reuse the i18n contract-test pattern from `tests/aqar-i18n-contract.test.js`); (f) manual file has no delete button.
- [ ] **Step 2: Run** `npx vitest run tests/portal-frontend.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — page + scripts + branding endpoint + routes + CSP; wire the sections to the Task 2/4/5/6 endpoints; polling for notifications.
- [ ] **Step 4: Run** `npx vitest run tests/portal-frontend.test.js tests/portal-login.test.js tests/portal-leads.test.js tests/portal-knowledge.test.js tests/portal-notifications.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(portal): client portal frontend with company identity and notifications`

### Task 8: Admin dashboard re-engineering + usage/overview APIs + docs

**Files:**
- Create: `api/admin-usage.js` (monthly aggregation + overview)
- Modify: `public/admin.html`, `public/admin.js`, `public/platform-i18n.js` (ar + en), `src/server.js` (routes), `docs/FEATURE_STATUS.md`, `README.md` (admin/portal sections)
- Test: `tests/admin-usage.test.js` (create), `tests/admin-dashboard.test.js` (create)

**Interfaces:**
- Consumes: `llm_usage` table (PK `(tenant_id, date)`, `by_provider` jsonb — lib/migrate.js:211-221); Task 3 account endpoints; existing provider/tenant/health/audit endpoints (list unchanged); `classifyScore`.
- Produces (used by Task 8's UI; Milestone 2 populates `llm_usage` for real):
  - `GET /api/admin/usage/monthly?month=YYYY-MM` → `{ month, tenants: [{ tenantId, tenantName, tokens, messages, cost, byProvider, dailyCap: { tokensLimit, messagesLimit } }] }` — groups by the stored `date` string inside the month (UTC date strings as written by `recordLLMUsage`); a tenant with rows but no tenant row still renders (name "—")
  - `GET /api/admin/overview` → `{ activeTenants, leadsToday, hotLeadsToday, providers: { total, enabled }, dbConnected, schemaVersion }`
  - Admin IA rebuilt into exactly five sections: **Overview** (counts + health dots + links), **Clients** (list + detail: profile, channels, knowledge size, **Accounts** panel using Task 3 endpoints, pause/resume sessions, "support mode" for leads/transcripts behind an explicit click), **Usage & Cost** (month picker + per-tenant table + remaining daily cap), **AI Models** (provider cards from `GET /api/ai-providers` with enable/disable + test button — the smart add-model flow arrives in Milestone 2; the existing create form stays collapsed under "Advanced"), **System** (health + audit viewer)
  - Docs: `docs/FEATURE_STATUS.md` gains Working entries for the portal/accounts/usage (with real figures), README admin + portal sections updated

- [ ] **Step 1: Write failing tests** — `tests/admin-usage.test.js`: seed `llm_usage` rows for two tenants across two months (include the 1st and last day of the target month and one row in the adjacent month) → aggregation counts only in-month rows, sums tokens/messages/cost, merges `byProvider`, includes the daily caps from config; admin-only (401 otherwise). `tests/admin-dashboard.test.js`: admin page source contains exactly the five section navs; client lead browsing is not on the Overview (moved under Clients support mode); i18n contract: every new admin string key exists in ar + en; Accounts panel renders Task 3 endpoints' data.
- [ ] **Step 2: Run** `npx vitest run tests/admin-usage.test.js tests/admin-dashboard.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** — aggregation SQL/memory path (GROUP BY the stored `date` string with `strftime`-free comparisons: `date >= 'YYYY-MM-01' AND date <= last-day`, computed from the month string, not local Date parsing); overview handler; rebuild `admin.html`/`admin.js` nav and sections (reuse existing handlers — do not rewrite working endpoint logic); update docs.
- [ ] **Step 4: Run** — Expected: PASS. Then **full suite once** `npm test` — Expected: green (baseline 1508 + all new tests). Then `npm run eval` — Expected: exit 0 (unchanged).
- [ ] **Step 5: Commit** — `feat(admin): five-section admin IA with usage/cost + overview APIs and docs`

---

## Self-Review Notes

- Spec coverage: §5.1 (Tasks 1–3), §5.2 (Tasks 4–7), §5.3 (Task 8), §5.4 (Task 6), §8 criteria 1–3+7 (Tasks 4/5/6/2 tests). Spec §5.5–§5.7 are Milestone 2 (separate plan) — declared in the header.
- Type consistency: `portalUser = { id, tenantId, email }` everywhere; data-layer names identical across both backends; notification types fixed to the four listed values.
- Review Focus lines 1–5 each have their pinning tests inside Tasks 4/5/6, 7, 2, 2, 8 respectively.
- Proportion: signatures + test intents only; no implementation transcripts.
