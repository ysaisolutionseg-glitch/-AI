# AI Provider Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add secure admin-managed AI providers with global/per-tenant overrides, encrypted keys, connection tests, fallback, and usage limits while preserving the existing mock/rule-based chat path.

**Architecture:** Additive `ai_providers` table and dependency-injected registry, admin-only API, one admin UI section, and a configured-provider attempt before the current chat adapter. Every implementation task begins with focused failing tests.

**Tech Stack:** Node.js ESM, Express 5, PostgreSQL `pg`, built-in `crypto`, vanilla admin JS, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-ai-provider-management-design.md`

## Global Constraints

- `AI_PROVIDER_ENCRYPTION_KEY` is required for key creation/decryption; no plaintext key in browser/log/test/docs/JSON.
- Only OpenAI-compatible providers initially. Public HTTPS base URLs must pass `isWebhookUrlSafe`.
- Empty `tenant_id=''` means global; tenant-specific enabled providers precede global providers by ascending `priority`.
- `checkRateLimit` must prevent configured-provider attempts when limited. If every configured provider fails, return `null` so the existing adapter handles the request.
- No deployment, paid activation, external customer contact, or change to `public/widget/embed.js`.
- TDD: focused RED → implementation → focused GREEN → full `npm test` before each commit.

## Review Focus

- Secrets accidentally returned in list/get/edit/test responses or thrown error messages: pin masked responses and sanitized failures in Tasks 1–2.
- Masked edit overwriting the stored key: pin preservation in Tasks 1–2.
- Tenant/global fallback order and exhausted providers: pin first-success/fallback/null behavior in Task 3.
- Private/loopback provider endpoints and upstream error leakage: pin rejection and sanitized test failures in Tasks 1–2.
- Admin UI exposing a plaintext key or inline handler: pin the new section and script contract in Task 4.

---

### Task 1: Secrets, registry, and additive schema

**Files:**
- Create: `lib/ai/provider-secrets.js`
- Create: `lib/ai/provider-registry.js`
- Modify: `lib/schema.sql`
- Modify: `lib/migrate.js`
- Test: `tests/ai-provider-secrets.test.js`
- Test: `tests/ai-provider-registry.test.js`

**Interfaces:**
- Produces: AES-GCM encrypt/decrypt/mask helpers and `createProviderRegistry({ query, validateBaseUrl, fetchImpl })` with `list`, `create`, `update`, `setEnabled`, `getChain`, and `testConnection`.

- [ ] **Step 1: Write failing tests** for encryption roundtrip, missing-key failure, masked metadata, create/update validation, list/create/update/setEnabled behavior, key preservation, ordered tenant/global chain, SSRF rejection, and idempotent schema containing `ai_providers`.
- [ ] **Step 2: Run focused tests RED** with `npx vitest run tests/ai-provider-secrets.test.js tests/ai-provider-registry.test.js`.
- [ ] **Step 3: Implement secrets, registry, and additive table/index statements** without changing existing tables.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `feat(ai): add encrypted provider registry and schema`.

### Task 2: Admin provider API and sanitized connection tests

**Files:**
- Create: `api/ai-providers.js`
- Modify: `src/server.js`
- Test: `tests/ai-providers-api.test.js`

**Interfaces:**
- Consumes: Task 1 registry/secrets.
- Produces: `GET/POST/PATCH/DELETE /api/ai-providers` and `POST /api/ai-providers/:id/test`, all behind `requireAdmin` and `leadsRateLimit`.

- [ ] **Step 1: Write failing API tests** for 401 unauthenticated, masked list, create, invalid base URL, masked edit preserving the key, enable/disable, and successful/failed sanitized connection tests with no upstream body leakage.
- [ ] **Step 2: Run focused API tests RED** with `npx vitest run tests/ai-providers-api.test.js`.
- [ ] **Step 3: Implement handlers/routes** with sanitized errors and no decrypted data in responses.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `feat(ai): add admin provider management API`.

### Task 3: Configured-provider chat fallback

**Files:**
- Modify: `lib/ai/provider-registry.js`
- Modify: `api/chat.js`
- Test: `tests/ai-provider-chat.test.js`

**Interfaces:**
- Produces: `generateReplyWithProviders({ tenantId, args, checkRateLimit }) -> result|null`; tenant overrides precede global priority, then existing `createAiAdapter` fallback remains.

- [ ] **Step 1: Write failing chat tests** for tenant-before-global order, first success, second-provider fallback after failure, all-failed returns null, rate-limited returns null without provider fetch, and no-provider returns the existing adapter result.
- [ ] **Step 2: Run focused chat tests RED** with `npx vitest run tests/ai-provider-chat.test.js`.
- [ ] **Step 3: Implement fallback generation and integrate `api/chat.js`** without changing response shape or knowledge-first behavior.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `feat(ai): route chat through managed provider fallback`.

### Task 4: Admin provider-management section

**Files:**
- Modify: `public/admin.html`
- Modify: `public/admin.js`
- Test: `tests/admin-ai-providers.test.js`

**Interfaces:**
- Consumes: Task 2 API and existing admin tenant selection/auth state.
- Produces: RTL accessible provider list/create/test/toggle UI with masked API key field and no inline handlers.

- [ ] **Step 1: Write failing admin tests** for section IDs/labels, required form fields, masked key input, no inline handlers, list/create/test/toggle behavior with controlled fetch, and sanitized errors.
- [ ] **Step 2: Run focused admin tests RED** with `npx vitest run tests/admin-ai-providers.test.js`.
- [ ] **Step 3: Implement the section and API-backed JS behavior** using existing admin state and `escapeHtml`, without changing the usage dashboard.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `feat(admin): add AI provider management section`.

### Task 5: Documentation and final verification

**Files:**
- Modify: `README.md` (one short provider-management section)
- No feature changes unless verification exposes a defect requiring its own RED→GREEN fix.

- [ ] **Step 1: Document admin route, encryption-key requirement, safe add/edit/test flow, and no-key/mock fallback in README.**
- [ ] **Step 2: Run focused provider tests and full `npm test`; commit** `docs(ai): document provider administration and security`.
- [ ] **Step 3: Independent whole-branch review and one fix wave only for Critical/Important findings; stop for owner approval before Phase 2C/deployment.**
