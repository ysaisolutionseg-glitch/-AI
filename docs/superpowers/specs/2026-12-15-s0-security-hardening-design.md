# S0 Security Hardening — Design

**Date:** 2026-12-15  
**Scope:** Only the P0 security gate verified from Claude's report plus the Vercel bootstrap defect found during controller review. No P1/P2, deployment, paid activation, or customer contact.

## 1. Mandatory webhook authenticity

- `lib/channels/whatsapp-adapter.js` and `telegram-adapter.js` must fail closed when the channel secret is absent; never return `{ ok: true }` by default.
- Channel configuration/enablement must also reject missing required secrets before activation.
- Tests: missing secret rejects without lead/LLM/outbound call; valid secret accepts; invalid signature rejects.

## 2. Tenant and origin authorization

- Resolve the tenant config from the authoritative `clientId` (or `tenantId` only when clientId is absent) and reject mismatched `clientId`/`tenantId` pairs instead of accessing another tenant.
- `isTenantOriginAllowedForClient(origin, tenantId)` must query only that tenant's active `allowed_origins`; no fallback to any tenant.
- When Origin is present, require an exact per-tenant match. When absent, allow only the configured same-origin/host path used by trusted channels; unknown cross-origin hosts are rejected.
- Tests prove cross-tenant knowledge is not returned, wrong origins get 403, valid origins work, and absent/mismatched pairs are rejected without changing response shape.

## 3. SSRF comprehensive protection

- Centralize validation in `lib/url-safety.js`: public HTTPS only, robust private/reserved IP detection including `0.0.0.0/8`, `100.64.0.0/10`, loopback/link-local/ULA/IPv4-mapped IPv6 and reserved ranges.
- Resolve hostnames and reject when any resolved address is private/reserved. Connect with `https.request` `lookup` bound to the validated public address while preserving hostname/SNI for TLS.
- `redirect: "manual"` semantics: 3xx is rejected and never followed. Preserve the existing 5s timeout.
- `api/ai-providers.js` must use the shared validator instead of its weaker duplicate while keeping its named `validateBaseUrl` export for `api/chat.js`.
- Registry/provider calls use the same safe request wrapper with dependency-injected fetch/request doubles in tests; no real network/DNS calls in tests.

## 4. Distributed rate limiting and production bootstrap

- Add a Redis-compatible shared store factory with an in-memory fallback for development/test only. Production requires `RATE_LIMIT_REDIS_URL` and `RATE_LIMIT_REDIS_TOKEN` (secrets not logged).
- Express limiters use the shared store. Provider RPM uses atomic shared increment+TTL keyed by tenant/provider, not a process-local Map. First limited provider continues to the next provider.
- `NODE_ENV=production` requires a reachable `DATABASE_URL`; no in-memory fallback in production.
- Vercel default export and direct `start()` must both execute `validateEnv()` and migration exactly once before serving, without double migration.
- Tests use fake Redis/DB validators and startup checks, not real services.

## 5. Final verification and documentation

- Focused RED→GREEN per task, full `npm test` after each commit, independent reviews for security, regressions, secret leakage and multi-tenant isolation.
- README update for required production envs and secure bootstrap. No deployment until owner approval and required free Redis provisioning.
