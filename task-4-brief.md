# Task 4 Brief: Distributed Rate Limits and Production Bootstrap

## Verdict: CHANGES_REQUIRED

### Critical (1)
- **Rate limit window mismatch**: Redis/memory stores hardcode 60s window; config specifies 1hr for chat/lead. Production enforces 30 req/min instead of 30 req/hr.

### Important (2)
- **Redis not pinged at startup**: Misconfigured Redis only fails at runtime (500 for chat, undefined for Express limiters).
- **`leadsRateLimit` returns HTML on 429**: Missing JSON handler breaks API clients.

### Minor (4)
- Non-atomic fallback paths in Redis store
- Provider memory store not shared across factory calls (singleton assumption)
- Bootstrap failure permanent until restart
- Misleading test comment about "second logical instance"

### Spec Compliance
| Area | Status |
|------|--------|
| Atomic INCR+PEXPIRE | ✅ |
| Shared Redis client + prefixes | ✅ |
| Dev/test memory fallback | ✅ |
| Production fail-closed (DB) | ✅ |
| Production fail-closed (Redis) | ⚠️ Runtime only |
| Provider RPM isolation | ✅ |
| Five Express limiters on shared store | ⚠️ Windows wrong, one missing handler |
| Bootstrap runs once (middleware + start) | ✅ |
| Default export preserved | ✅ |
| Tests use fakes only | ✅ |

### Fixes Required
1. Pass `windowMs` to `createRateLimitStore(prefix, windowMs)` and use in both stores.
2. Add `await store.assertReady()` in `ensureBootstrap()` for production Redis ping.
3. Add JSON `handler` to `leadsRateLimit` in `src/server.js`.

### Test Evidence
- Full suite: 1115 passed, 8 skipped
- Focused: rate-limit-store (11), production-bootstrap (9), chat-rate-limit-isolation (5) — all pass