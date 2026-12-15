# Task 4 Review: Distributed Rate Limits and Production Bootstrap

## Verdict: CHANGES_REQUIRED

### Critical Findings

#### 1. Rate Limit Window Mismatch (Critical)
**File:** `lib/rate-limit-store.js:147,240,87,291`  
**Exploit/Failure:** The `RedisRateLimitStore.increment()` (line 147) and `createProviderRateLimitStore()` (line 240) hardcode `windowMs = 60000` (1 minute). The `MemoryRateLimitStore.increment()` (line 87) and provider memory store (line 291) also hardcode 60 seconds. However, `src/server.js` configures different windows per limiter via `config.rateLimit`:
- `chat`: 3600000ms (1 hour) — **30× more restrictive in production**
- `lead`: 3600000ms (1 hour) — **60× more restrictive in production**
- `leads`: 60000ms (1 minute) — matches
- `adminLogin`: 60000ms (1 minute) — matches
- `landing`: 60000ms (1 minute) — matches

In production, chat and lead limiters enforce 30 req/min and 5 req/min instead of 30 req/hr and 5 req/hr. This breaks configured rate limit contracts and may block legitimate traffic.

**Smallest Safe Fix:** Pass `windowMs` to `createRateLimitStore(prefix, windowMs)` and thread it through both store implementations. Update the five call sites in `src/server.js:140-144` to supply `config.rateLimit.<name>.windowMs`. The provider RPM store correctly uses 1-minute windows (RPM = requests per minute), so no change needed there.

**Regression Test:** Add a test in `tests/rate-limit-store.test.js` that creates a store with `windowMs = 3600000`, increments twice, and asserts `resetTime` is ~1 hour in the future (not ~1 minute).

---

### Important Findings

#### 2. Redis Connectivity Not Verified at Startup (Important)
**File:** `src/server.js:83-100` (`ensureBootstrap`)  
**Exploit/Failure:** `ensureBootstrap()` calls `validateEnv()` which validates Redis URL *format* (HTTPS, parseable), but never pings Redis. A misconfigured `RATE_LIMIT_REDIS_TOKEN` or unreachable Redis host would only surface at runtime when `increment()` is called. For provider rate limits (`api/chat.js`), this throws and returns 500 (fail-closed). For Express limiters, `express-rate-limit` may fail-open (allow request) or fail-closed depending on internal error handling — behavior is undefined.

**Smallest Safe Fix:** In `ensureBootstrap()`, after `validateEnv()`, call `await chatStore.assertReady()` (or a dedicated shared-store readiness check) in production. This pings Redis and validates config via `RedisRateLimitStore.assertReady()` (line 192-205).

**Regression Test:** `tests/production-bootstrap.test.js` should have a test where Redis URL/token are valid format but connection fails — `start()` should reject.

#### 3. `leadsRateLimit` Missing Custom JSON Handler (Important)
**File:** `src/server.js:170-176`  
**Exploit/Failure:** `leadsRateLimit` (used on `/api/cron/followups`, `/api/tenants/*/channels`, `/api/knowledge`, `/api/llm/usage`, `/api/ai-providers`, `/api/analytics`, `/api/leads`, `/api/tenants`) has no `handler` property. The default `express-rate-limit` handler returns `text/html` ("Too many requests, please try again later."). These are API endpoints expecting JSON. Clients receiving HTML on 429 will break.

**Smallest Safe Fix:** Add the same JSON handler used by other limiters:
```javascript
handler: (req, res) => res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE })
```

**Regression Test:** Add a test that hits a `leadsRateLimit`-protected endpoint past the limit and asserts response is `application/json` with `error.code === "RATE_LIMITED"`.

---

### Minor Findings

#### 4. Non-Atomic Fallback Paths (Minor)
**File:** `lib/rate-limit-store.js:165-177, 259-273`  
**Exploit/Failure:** When `eval` fails (e.g., script not loaded, Redis version), the fallback does separate `incr` + `pexpire` calls. Between these calls, a crash or concurrent request could leave the key without TTL (permanent key) or double-count. Low probability (only on `eval` failure), but a correctness gap.

**Fix:** Acceptable as-is for now; `eval` is standard in Upstash. Document the fallback limitation.

#### 5. Provider Rate Limit Memory Store Not Shared Across Instances (Minor)
**File:** `lib/rate-limit-store.js:284`  
**Exploit/Failure:** `createProviderRateLimitStore()` creates a new `Map()` each call. Current code uses singleton pattern (`providerRateLimitStore` in `api/chat.js:57-64`), so not an issue today. But if another module called the factory, they'd get isolated counters in dev/test.

**Fix:** Export the memory store Map at module level or document singleton requirement.

#### 6. Bootstrap Failure Is Permanent Until Restart (Minor)
**File:** `src/server.js:82-100`  
**Exploit/Failure:** `bootstrapPromise` caches the rejected promise. A transient DB/Redis blip on first request causes permanent 500s until process restart. On Vercel (new instance per deploy), this is acceptable. For long-running daemons, consider a retry or reset mechanism.

#### 7. Misleading Test Comment (Minor)
**File:** `tests/chat-rate-limit-isolation.test.js:146-149`  
**Issue:** Comment says "Second logical instance (simulating another request handler) should see same counter" but the test uses the same singleton `checkProviderRateLimit` import. It verifies counter accumulation, not cross-instance sharing. In Redis mode the sharing works; in memory mode it wouldn't (separate Maps per factory call). Update comment or add a real cross-instance test.

---

### Spec Compliance Checklist

| Requirement | Status | Notes |
|-------------|--------|-------|
| Atomic INCR+PEXPIRE Lua script | ✅ | `INCR_WITH_TTL_SCRIPT` correct |
| Decrement/reset map to DECR/DEL | ✅ | Both stores implement |
| One shared Redis client | ✅ | `getSharedRedisClient()` singleton |
| Per-limiter prefixes prevent collisions | ✅ | `rl:${prefix}:${key}` format; tests pass |
| Fake-client tests prove sharing + isolation | ✅ | `rate-limit-store.test.js:148-178` |
| Memory fallback only dev/test | ✅ | `assertReady()` throws in production |
| Production missing Redis/DB fails closed | ⚠️ | DB yes; Redis only at runtime (see #2) |
| No token/secret logging | ✅ | Test confirms; no logging in store |
| Five Express limiters use shared store | ✅ | `chatStore`..`landingStore` with distinct prefixes |
| Preserve existing limits, windows, keyGenerator, headers, handlers | ❌ | **Windows not preserved** (see #1); `leadsRateLimit` missing handler (see #3) |
| No limiter silently remains MemoryStore in production | ✅ | `assertReady()` throws |
| Provider RPM uses shared atomic store keyed `provider:<tenant>:<provider>` | ✅ | `rl:provider:${tenantId}:${providerId}` |
| Provider isolation (limited A, B works) | ✅ | Tests pass |
| Placeholder `expect(true)` tests replaced | ✅ | Real assertions in `chat-rate-limit-isolation.test.js` |
| `validateEnv` production requires DATABASE_URL + RATE_LIMIT_REDIS_URL + RATE_LIMIT_REDIS_TOKEN + admin creds | ✅ | `lib/config.js:81-101` |
| Redis URL validated without leaking secrets | ✅ | `new URL()` parse, no logging |
| Dev/test behavior not weakened | ✅ | Memory fallback works |
| Default export remains Express app | ✅ | `export default app` at line 904 |
| Early middleware runs `ensureBootstrap()` before routes | ✅ | `app.use` at line 103-110 |
| `start()` shares same cached promise | ✅ | `bootstrapPromise` module-level |
| `validateEnv` + migration + production DB reachability run exactly once | ✅ | Verified by `production-bootstrap.test.js` |
| Failures return generic 500 | ✅ | `errorHandler` at line 868-879 |
| No in-memory DB fallback in production | ✅ | Tested |
| Tests use fakes, no real Redis/Postgres/network | ✅ | All mocks |
| No Task5/P1/P2/deployment changes | ✅ | Only Task 4 scope |

---

### Commands/Counts

```bash
# Full suite
npm test
# 1115 passed, 8 skipped (at b780279)

# Focused suites
npx vitest run tests/rate-limit-store.test.js        # 11 passed
npx vitest run tests/production-bootstrap.test.js   # 9 passed
npx vitest run tests/chat-rate-limit-isolation.test.js  # 5 passed
```

---

### Summary

**Critical:** Window mismatch breaks configured rate limits for chat/lead in production.  
**Important:** Redis connectivity not verified at startup; `leadsRateLimit` returns HTML on 429.  
**Minor:** Non-atomic fallback, singleton assumption, permanent bootstrap failure, misleading test comment.

**Required fixes before APPROVED:**
1. Thread `windowMs` through `createRateLimitStore` and both store implementations.
2. Call `assertReady()` (or equivalent Redis ping) in `ensureBootstrap()` for production.
3. Add JSON handler to `leadsRateLimit`.

Once these three fixes are applied and regression tests added, the implementation meets spec.