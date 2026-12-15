# S0 Security Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task with independent reviewers. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the verified P0 webhook, tenant-isolation, SSRF, distributed-rate-limit, and production-bootstrap defects before merging or deploying Phase 2B.

**Architecture:** Focused security patches with shared URL-safety and Redis-store abstractions, preserving existing API shapes and dev/test fallbacks. Production fails closed when required configuration is missing. No P1/P2 or deployment.

**Tech Stack:** Node.js ESM, Express 5, `ipaddr.js`, Upstash Redis-compatible REST client, Vitest with controlled fakes.

**Spec:** `docs/superpowers/specs/2026-12-15-s0-security-hardening-design.md`

## Global Constraints

- Missing webhook secret always fails closed; no default-accept behavior.
- Authoritative tenant config comes from `clientId` (or `tenantId` only when absent); mismatches and cross-tenant knowledge/origin access are rejected.
- No private/reserved IPs, redirects, or DNS-rebinding access. Every connection uses the validated public address with hostname/SNI preserved.
- Production requires reachable `DATABASE_URL`, `RATE_LIMIT_REDIS_URL`, and `RATE_LIMIT_REDIS_TOKEN`; dev/test may use in-memory.
- No real network, DNS, Redis, or paid provider calls in tests. No P1/P2 or deployment.
- TDD: focused RED → implementation → focused GREEN → full `npm test` before each commit.

## Review Focus

- Missing-secret acceptance and signature bypass: Task 1.
- Cross-tenant body/Origin access and mismatch rejection: Task 2.
- `100.64.0.1`, `0.1.2.3`, IPv4-mapped IPv6, redirect and rebinding bypasses: Task 3.
- Shared-store non-atomic counters and cross-instance isolation: Task 4.
- Vercel default export skipping migration/config validation: Task 4.

---

### Task 1: Mandatory webhook secrets

**Files:**
- Modify: `lib/channels/whatsapp-adapter.js`
- Modify: `lib/channels/telegram-adapter.js`
- Modify: `api/channels.js` (configuration/enablement validation only)
- Test: `tests/webhook-secrets.test.js`

**Interfaces:**
- Produces: missing/invalid secret returns a non-ok verification result; no lead, LLM call, or outbound send.

- [ ] **Step 1: Write failing tests** for both adapters: missing secret rejects, wrong secret rejects, correct secret accepts, channel enablement without required secret rejects, and no lead/outbound side effects on rejected requests.
- [ ] **Step 2: Run focused tests RED** with `npx vitest run tests/webhook-secrets.test.js`.
- [ ] **Step 3: Implement fail-closed verification and configuration validation** without changing existing valid-secret behavior.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `fix(security): require webhook secrets before accepting traffic`.

### Task 2: Tenant and per-client origin authorization

**Files:**
- Modify: `lib/security.js`
- Modify: `api/chat.js`
- Test: `tests/tenant-authorization.test.js`

**Interfaces:**
- Produces: `isTenantOriginAllowedForClient(origin, tenantId)` querying only that tenant's active allowed origins; chat uses resolved config's tenantId and rejects mismatches.

- [ ] **Step 1: Write failing tests** for cross-tenant knowledge denial, mismatched pair rejection, wrong-origin 403, exact-origin success, absent-origin trusted same-host behavior, and no arbitrary-tenant fallback.
- [ ] **Step 2: Run focused tests RED** with `npx vitest run tests/tenant-authorization.test.js`.
- [ ] **Step 3: Implement per-client origin validation and authoritative tenant resolution** while preserving response shape and knowledge-first behavior.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `fix(security): bind chat tenant access to client and origin`.

### Task 3: Comprehensive SSRF guard and safe connections

**Files:**
- Create: `lib/url-safety.js`
- Modify: `lib/webhook.js`
- Modify: `api/ai-providers.js`
- Modify: `api/chat.js`
- Modify: `lib/ai/provider-registry.js`
- Modify: `package.json` and lockfile only for the small IP/URL dependency if needed.
- Test: `tests/url-safety.test.js`
- Test: `tests/webhook-ssrf.test.js`

**Interfaces:**
- Produces: robust `isPrivateIp`, public URL validation, and safe `requestWithResolvedPublicUrl` using validated lookup + manual redirects and timeout; shared `validateBaseUrl` export remains available for chat.

- [ ] **Step 1: Write failing tests** for `100.64.0.1`, `0.1.2.3`, IPv4-mapped loopback/private, public IPv4/IPv6, non-HTTPS, private DNS answers, redirect rejection, lookup IP matching, and no raw sensitive log output.
- [ ] **Step 2: Run focused tests RED** with `npx vitest run tests/url-safety.test.js tests/webhook-ssrf.test.js`.
- [ ] **Step 3: Implement shared URL safety and route provider/webhook connections through it** with injected request/DNS doubles and no real network.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `fix(security): block SSRF bypasses and bind validated connections`.

### Task 4: Distributed rate limits and production bootstrap

**Files:**
- Create: `lib/rate-limit-store.js`
- Modify: `src/server.js`
- Modify: `api/chat.js`
- Modify: `lib/config.js`
- Modify: `package.json` and lockfile for Redis client dependencies.
- Test: `tests/rate-limit-store.test.js`
- Test: `tests/production-bootstrap.test.js`

**Interfaces:**
- Produces: dev/test in-memory fallback, production Redis-compatible store with atomic increment+TTL, provider RPM keyed by tenant/provider, and Vercel/default-start validation+migration exactly once.

- [ ] **Step 1: Write failing tests** for two-store-instance counters, provider A limited but B succeeds, tenant isolation, production missing Redis/DB rejection, Vercel default-export validation and single migration, and dev in-memory fallback.
- [ ] **Step 2: Run focused tests RED** with `npx vitest run tests/rate-limit-store.test.js tests/production-bootstrap.test.js`.
- [ ] **Step 3: Implement store factory, shared express limiters/provider counter, and production fail-fast/bootstrap** without logging secrets.
- [ ] **Step 4: Run focused GREEN and full suite; commit** `fix(security): share rate limits and harden production bootstrap`.

### Task 5: Documentation and independent security review

**Files:**
- Modify: `README.md`
- No production changes unless verification finds a defect requiring its own RED→GREEN fix.

- [ ] **Step 1: Document production requirements and secure bootstrap** including Redis URL/token, DB requirement, and no in-memory production fallback.
- [ ] **Step 2: Run all focused security suites and full `npm test`; commit** `docs(security): document S0 production requirements`.
- [ ] **Step 3: Independent whole-branch security review and one fix wave only for Critical/Important findings. Stop for owner approval before merge/deploy or P1.**
