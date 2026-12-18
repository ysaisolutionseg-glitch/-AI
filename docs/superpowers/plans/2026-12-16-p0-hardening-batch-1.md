# P0 Hardening — Batch 1 (items 1–5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the verified launch blockers in items 1–5 of the P0 list (bootstrap resilience + migration-as-deploy-step, env validation + key rotation, admin hardening, health/widget leakage, timing-safe secret comparison) and make product pages open in a new tab.

**Architecture:** Each item is one self-contained commit with its own RED→GREEN cycle. No framework rewrite: the existing Express 5 + lib/ modules stay; new behaviour lands in focused modules (`lib/migrate.js` versioning, `lib/audit.js`, `lib/secure-compare.js`) that existing modules call.

**Tech Stack:** Node.js 26 ESM, Express 5, Neon Postgres (`pg` pool), Upstash Redis, Vitest.

**Spec:** Owner-approved P0 list (items 1–5) + the owner's follow-up request for product pages to open in a new tab. Items 6–18 are explicitly out of scope for this batch.

## Global Constraints

- Work order is fixed: item 1 → 2 → 3 → 4 → 5, then the new-tab change. Do not start an item before the previous one is committed and green.
- Per item: read the code → write a failing test → implement → run the **full** suite → conventional commit → short report.
- All code, comments and commits in English. User-facing Arabic strings stay Egyptian Arabic.
- No TODOs, no over-engineering. One decision per item; if a real product decision appears, stop and ask one question.
- The suite must stay green and must not drop below the current count (1137 passing / 8 skipped at plan time).
- Do not touch the visual identity, landing copy or the platform design system.
- Production env changes are owner actions: never print secret values, only names.
- Deploy order after this batch: `npm run migrate` **before** promoting the new deployment (the runtime verifies the schema version).

## Review Focus

Input classes the spec implies but no single task's tests pin down:

- A transient DB/Redis failure at cold start must not poison the instance — the **next** request must retry and succeed (Task 1).
- A migration that fails halfway must leave the recorded schema version unchanged, so the runtime still refuses to serve (Task 1).
- `ADMIN_PASSWORD` set to a **documented placeholder** (e.g. `change-me`) must be rejected in production, not just short ones (Task 2).
- Provider secrets encrypted **before** this batch must still decrypt afterwards (Task 2).
- Sessions minted **before** a session-version bump must stop working (Task 3).
- A failed admin login from one IP must not lock out the owner from another IP (Task 3).
- The widget response must not leak plan or lifecycle state even though the chat path still needs it internally (Task 4).
- Comparing a secret of a **different length** must not throw and must not leak length information (Task 5).
- A product link must open in a new tab **and** keep `rel="noopener noreferrer"` (Task 6).

---

### Task 1: Resilient bootstrap and migration as an explicit deploy step

**Files:**
- Modify: `lib/migrate.js` — versioned migrations, `schema_migrations` table, advisory lock, version readers
- Modify: `src/server.js:82-120` — `ensureBootstrap()` retries after failure and verifies the schema version instead of migrating
- Create: `scripts/migrate.js` — CLI entry point
- Modify: `package.json` — add `"migrate": "node scripts/migrate.js"`
- Test: `tests/production-bootstrap.test.js` — retry + no-migration-in-request-path + version-mismatch
- Test: `tests/migrate-version.test.js` — new file

**Interfaces:**
- Produces: `lib/migrate.js` exports `SCHEMA_VERSION` (number), `run(): Promise<{migrated:boolean, version:number, reason?:string}>`, `getAppliedSchemaVersion(): Promise<number>`, `verifySchemaVersion(): Promise<{ok:boolean, applied:number, expected:number}>`, `resetMigrationState(): void` (tests only). `SCHEMA_STATEMENTS` stays exported (flattened list) for `tests/template-db.test.js`.
- `src/server.js` calls `verifySchemaVersion()` during bootstrap; in production a mismatch throws, elsewhere it only warns.

- [ ] **Step 1: Write the failing tests** — `tests/migrate-version.test.js`:
  - "records the applied schema version in schema_migrations" — mock `lib/database.js` `query`/`getClient`; assert `run()` issues `CREATE TABLE IF NOT EXISTS schema_migrations`, inserts version rows, and returns `{migrated:true, version:SCHEMA_VERSION}`.
  - "takes a postgres advisory lock while migrating and releases it" — assert `pg_advisory_lock` is called on the dedicated client before the first DDL and `pg_advisory_unlock` in a `finally`.
  - "keeps the recorded version unchanged when a migration fails" — make one statement throw; assert `run()` rejects and no version row for the failed version is recorded.
  - "reports a mismatch when the database is behind" — applied=1, expected=2 → `verifySchemaVersion()` returns `{ok:false, applied:1, expected:2}`.
  - "a failed migration run can be retried" — first `run()` rejects, second `run()` succeeds (no permanently cached rejection).
- [ ] **Step 2: Write the failing tests** — `tests/production-bootstrap.test.js`:
  - "a failed bootstrap is retried on the next request" — first request 500s, second request succeeds (bootstrap promise reset).
  - "the request path does not run migrations" — `lib/migrate.js` `run` mock is never called while serving a request.
  - "production refuses to serve when the schema version is behind" — `verifySchemaVersion` mock returns `{ok:false}` → request fails with a message naming `npm run migrate`.
- [ ] **Step 3: Run the focused tests and watch them fail**
  Run: `npx vitest run tests/migrate-version.test.js tests/production-bootstrap.test.js`
  Expected: FAIL — the new exports do not exist and the bootstrap still migrates.
- [ ] **Step 4: Implement `lib/migrate.js`**
  - Keep the existing statement list as migration version 1; add version 2 later in Task 3 (audit table).
  - `run()` acquires `pg_advisory_lock(<int>)` on `getClient()`, applies versions greater than the applied one inside a transaction per version, inserts into `schema_migrations(version)`, releases the lock in `finally`, and resets its cached promise on failure.
  - `getAppliedSchemaVersion()` returns `MAX(version)` or `0` when the table does not exist yet.
  - `verifySchemaVersion()` compares applied vs `SCHEMA_VERSION`.
- [ ] **Step 5: Implement the runtime change in `src/server.js`**
  - Remove `await runDatabaseMigration()` from `ensureBootstrap()`.
  - Wrap the bootstrap body in try/catch: on failure set `bootstrapPromise = null` before rethrowing, so the next request retries.
  - Call `verifySchemaVersion()`; in production a mismatch throws `Schema version mismatch: database is at X, application requires Y. Run "npm run migrate".`
- [ ] **Step 6: Add the CLI and npm script**
  - `scripts/migrate.js` imports `run()` from `lib/migrate.js`, prints the result, and exits non-zero on failure.
  - `package.json` gains `"migrate": "node scripts/migrate.js"`.
- [ ] **Step 7: Run the focused tests, then the full suite**
  Run: `npx vitest run tests/migrate-version.test.js tests/production-bootstrap.test.js` then `npm test`
  Expected: focused green; full suite green with no test count below 1137 passing.
- [ ] **Step 8: Commit**
  `git commit -m "fix(bootstrap): retry failed bootstrap and move migrations to a deploy step"`

---

### Task 2: Environment validation and rotatable provider key envelope

**Files:**
- Modify: `lib/config.js` — `validateEnv()` strength rules + `ENV_PLACEHOLDER_VALUES` export
- Modify: `.env.example` — document `AI_PROVIDER_ENCRYPTION_KEY` and `ADMIN_SESSION_VERSION`
- Modify: `lib/ai/provider-secrets.js` — versioned envelope with key id + keyring
- Test: `tests/config-validation.test.js` — new file
- Test: `tests/ai-provider-secrets.test.js` — extend

**Interfaces:**
- Produces: `lib/config.js` exports `ENV_PLACEHOLDER_VALUES: string[]` and `validateEnv()` now throws in production when `ADMIN_PASSWORD` is shorter than 16 chars or equals a placeholder, when `ADMIN_SESSION_SECRET` is shorter than 32 chars, or when `AI_PROVIDER_ENCRYPTION_KEY` is missing/invalid.
- Produces: `lib/ai/provider-secrets.js` exports `encryptSecret(plaintext): string` returning `v1:<keyId>:<base64 payload>`, `decryptSecret(stored): string` accepting both the new envelope and the legacy bare-base64 format, and `getEncryptionKeyRing(): Record<string, Buffer>`.

- [ ] **Step 1: Write the failing tests** — `tests/config-validation.test.js`:
  - "rejects a short admin password in production"
  - "rejects an admin password equal to a documented placeholder"
  - "rejects a short admin session secret in production"
  - "requires a valid AI_PROVIDER_ENCRYPTION_KEY in production"
  - "accepts strong production credentials"
  - "keeps development permissive"
  - "the placeholder list matches .env.example" — parse `.env.example`, assert every placeholder-looking value is in `ENV_PLACEHOLDER_VALUES` (so the two cannot drift).
- [ ] **Step 2: Write the failing tests** — `tests/ai-provider-secrets.test.js`:
  - "encrypts into a versioned envelope that carries the key id"
  - "decrypts the versioned envelope"
  - "still decrypts legacy ciphertext without an envelope"
  - "decrypts with a rotated key when the old key id stays in the keyring"
  - "fails clearly when the key id is unknown"
- [ ] **Step 3: Run and watch them fail**
  Run: `npx vitest run tests/config-validation.test.js tests/ai-provider-secrets.test.js`
- [ ] **Step 4: Implement `validateEnv()` and the placeholder list**
  - Production-only checks; development keeps warning-only behaviour.
  - `AI_PROVIDER_ENCRYPTION_KEY`: reuse `validateEncryptionKey()` from `lib/ai/provider-secrets.js` (32-byte hex).
- [ ] **Step 5: Implement the versioned envelope**
  - Current key id comes from `AI_PROVIDER_ENCRYPTION_KEY_ID` (default `"k1"`); older keys may be supplied as `AI_PROVIDER_ENCRYPTION_KEYRING` (JSON object of id → hex) so rotation keeps old secrets readable.
  - `decryptSecret` keeps the legacy path for values without the `v1:` prefix.
- [ ] **Step 6: Update `.env.example`** with `AI_PROVIDER_ENCRYPTION_KEY` (32-byte hex), `AI_PROVIDER_ENCRYPTION_KEY_ID`, `AI_PROVIDER_ENCRYPTION_KEYRING`, `ADMIN_SESSION_VERSION`.
- [ ] **Step 7: Focused tests, full suite, commit**
  `git commit -m "feat(config): enforce production credential strength and version provider key envelopes"`

---

### Task 3: Admin hardening — cookie, session version, lockout, audit log

**Files:**
- Modify: `lib/admin.js` — cookie naming, session version, lockout helpers
- Create: `lib/audit.js` — `auditAdmin(action)` middleware + `recordAdminAudit(entry)`
- Modify: `lib/db-service.js` + `lib/memory-store.js` — audit persistence (Postgres + in-memory fallback)
- Modify: `lib/migrate.js` — migration version 2 creates `admin_audit_log`
- Modify: `src/server.js` — apply the audit middleware to admin write routes
- Test: `tests/admin-session.test.js`, `tests/admin-lockout.test.js`, `tests/admin-audit.test.js` — new files

**Interfaces:**
- Produces: `lib/admin.js` exports `ADMIN_COOKIE_NAME` (`__Host-ys_ai_admin` in production, `ys_ai_admin` otherwise), `LEGACY_ADMIN_COOKIE_NAME` (`ys_ai_admin`), `createSessionToken()`, `verifySessionToken(token)` (rejects a token whose session version differs from `ADMIN_SESSION_VERSION`), `clearSessionCookie(res)`.
- Produces: `lib/audit.js` exports `auditAdmin(action: string)` middleware and `recordAdminAudit({actor, action, tenantId, target, details, requestId, ip})`.

- [ ] **Step 1: Write the failing tests** — `tests/admin-session.test.js`:
  - "issues a __Host- prefixed cookie in production"
  - "accepts a session minted before the session version was bumped" → assert rejection
  - "accepts a session minted with the current session version"
- [ ] **Step 2: Write the failing tests** — `tests/admin-lockout.test.js`:
  - "locks out after repeated failed logins"
  - "allows a successful login to clear the failure counter"
  - "does not lock out a different client id"
- [ ] **Step 3: Write the failing tests** — `tests/admin-audit.test.js`:
  - "records actor, action, tenant and time for an admin write"
  - "does not record failed admin writes as success"
  - "exposes the audit entries to the admin API" (read endpoint `GET /api/admin/audit`)
- [ ] **Step 4: Run and watch them fail** — `npx vitest run tests/admin-session.test.js tests/admin-lockout.test.js tests/admin-audit.test.js`
- [ ] **Step 5: Implement the cookie and session version**
  - Token payload becomes `v<version>.exp<ms>`; the HMAC covers the whole payload.
  - `requireAdmin` accepts the production name and the legacy name.
- [ ] **Step 6: Implement the Redis-backed lockout**
  - Reuse `createRateLimitStore("admin-login-lockout", windowMs)`; count failures per client id, lock after `ADMIN_LOGIN_LOCKOUT_MAX` (default 5) for `ADMIN_LOGIN_LOCKOUT_WINDOW_MS` (default 900000), reset on success. A store failure must not lock the owner out (log and continue).
- [ ] **Step 7: Implement the audit log**
  - Migration version 2 creates `admin_audit_log(id, actor, action, tenant_id, target, details JSONB, request_id, ip, created_at)`.
  - `lib/db-service.js` gets `insertAdminAudit()` / `listAdminAudit()`; `lib/memory-store.js` gets the in-memory equivalents.
  - `auditAdmin(action)` middleware records after the response finishes, only for 2xx responses, with the actor from `ADMIN_ACTOR` (default `admin`) and the tenant from the route params.
  - Apply it to every admin write route (tenants, channels, ai-providers, lead status/notes/delete, followups, backup/restore).
- [ ] **Step 8: Focused tests, full suite, commit**
  `git commit -m "feat(admin): harden sessions, lock out repeated logins, and audit admin writes"`

---

### Task 4: Minimal public health, protected deep health, and widget payload cleanup

**Files:**
- Modify: `src/server.js:225-236` — `/health` becomes a constant, DB-free response
- Modify: `src/server.js` — new `GET /api/admin/health` behind `requireAdmin`
- Modify: `api/widget.js:19-43` — drop `status` and `subscription` from the widget payload
- Test: `tests/health-endpoint.test.js` — new file
- Test: `tests/widget.test.js` — update the assertions that pin the old fields

**Interfaces:**
- Produces: `GET /health` → `{status, uptime, timestamp, version}` with no database call and no tenant count.
- Produces: `GET /api/admin/health` → `{status, database, tenants, redis, schemaVersion, uptime, version}`, admin only.

- [ ] **Step 1: Write the failing test** — `tests/health-endpoint.test.js`:
  - "the public health endpoint answers without touching the database" (spy on the db module; assert it is not called)
  - "the public health endpoint exposes no tenant count"
  - "the deep health endpoint requires admin authentication"
  - "the deep health endpoint reports database, tenant and schema state"
- [ ] **Step 2: Update the widget test** — `tests/widget.test.js`: assert the payload **does not** contain `status` or `subscription` while keeping the branding fields.
- [ ] **Step 3: Run and watch them fail** — `npx vitest run tests/health-endpoint.test.js tests/widget.test.js`
- [ ] **Step 4: Implement** — constant `/health`; new admin-protected deep health; remove the two widget fields. Keep the internal tenant status checks untouched (the chat path still needs them).
- [ ] **Step 5: Focused tests, full suite, commit**
  `git commit -m "fix(api): keep public health and widget payloads free of tenant internals"`

---

### Task 5: Timing-safe secret comparisons

**Files:**
- Create: `lib/secure-compare.js` — `safeEqual(a, b): boolean`
- Modify: `src/server.js:244-253` — `requireCron` uses `safeEqual`
- Modify: `lib/channels/telegram-adapter.js:79-94` — webhook secret uses `safeEqual`
- Modify: `lib/admin.js` — reuse the shared helper for the password check
- Test: `tests/secure-compare.test.js` — new file
- Test: `tests/telegram-adapter.test.js` — extend
- Test: `tests/cron-auth.test.js` — new file

**Interfaces:**
- Produces: `lib/secure-compare.js` exports `safeEqual(a: unknown, b: unknown): boolean` — hashes both sides with SHA-256 and compares with `crypto.timingSafeEqual`, so different lengths never throw.

- [ ] **Step 1: Write the failing tests** — `tests/secure-compare.test.js`: equal values, different values, different lengths, empty vs non-empty.
- [ ] **Step 2: Write the failing tests** — `tests/cron-auth.test.js`: the cron route accepts the exact secret, rejects a wrong secret, rejects a prefix of the secret, and rejects an empty secret when `CRON_SECRET` is unset.
- [ ] **Step 3: Extend `tests/telegram-adapter.test.js`**: a wrong Telegram secret is rejected, the exact secret is accepted, a prefix is rejected.
- [ ] **Step 4: Run and watch them fail**
- [ ] **Step 5: Implement** `lib/secure-compare.js` and use it in the three call sites.
- [ ] **Step 6: Focused tests, full suite, commit**
  `git commit -m "fix(security): compare webhook and cron secrets in constant time"`

---

### Task 6: Product pages open in a new tab (owner request)

**Files:**
- Modify: `public/index.html:143` — the YS Aqar product link
- Test: `tests/platform.test.js` — extend

**Interfaces:**
- Produces: every product/vertical link on the platform page uses `target="_blank" rel="noopener noreferrer"`, so YS Aqar and future product pages open in a new tab.

- [ ] **Step 1: Write the failing test** — the product link opens in a new tab and keeps `rel="noopener noreferrer"`.
- [ ] **Step 2: Run and watch it fail**
- [ ] **Step 3: Implement** — add the attributes to the product link (and to any other link that opens a product page).
- [ ] **Step 4: Focused test, full suite, commit**
  `git commit -m "feat(platform): open product pages in a new tab"`

---

## Definition of Done for this batch

- Items 1–5 implemented with RED→GREEN evidence, each in its own commit, full suite green after every commit.
- The new-tab change committed and verified in the browser.
- A report listing: what changed per item, files touched, new tests, remaining risks, and the deploy order (`npm run migrate` → deploy).
