# AI Provider Management — Phase 2B Design

**Date:** 2026-12-14  
**Status:** Approved for implementation in isolated worktree. No paid provider or external activation is included.

## Intent

Allow the operator to add and manage AI providers from the admin instead of editing code or redeploying. Support global providers and per-tenant overrides, free/BYOK providers, encrypted keys, connection tests, fallback, and usage limits while preserving the existing rule-based/mock path.

## Boundaries

- New `ai_providers` table with `tenant_id TEXT NOT NULL DEFAULT ''`; empty string means global. Unique `(tenant_id, name)`.
- `lib/ai/provider-secrets.js`: AES-256-GCM using `AI_PROVIDER_ENCRYPTION_KEY` (32-byte key supplied via env). Missing key fails closed for create/decrypt operations; listing only returns `hasApiKey` and masked metadata.
- `lib/ai/provider-registry.js`: dependency-injected query/validation functions for unit tests. CRUD, ordered provider chain, safe OpenAI-compatible test call, and reply generation with fallback.
- `api/ai-providers.js`: admin-only CRUD and `POST /:id/test`. API responses never return keys, encrypted payloads, raw provider response bodies, or upstream error details.
- Admin UI: one provider-management section with list/create/test/enable-disable. Existing usage dashboard remains unchanged.
- `api/chat.js`: tries enabled configured providers in priority order, with tenant-specific rows before global rows, and only then falls back to the existing adapter. `checkRateLimit` prevents paid/configured calls when limited; rule/mock fallback still works without AI keys.
- `lib/schema.sql` and `lib/migrate.js`: additive idempotent table/index changes only. No changes to existing tenant/lead/widget behavior.

## Provider fields

`id`, `tenant_id`, `name`, `provider_type` (only `openai` initially), `base_url`, `model`, `api_key_encrypted`, `enabled`, `priority`, `timeout_ms`, `daily_token_limit`, `daily_message_limit`, `created_at`, `updated_at`.

Validation:
- name 2–80 chars; model required; base URL must pass the existing public-HTTPS SSRF guard.
- priority positive integer; timeout 1000–30000ms; limits non-negative integers (0 = unlimited).
- API key required on create, optional on edit. Masked key (`********`) never overwrites the stored key.

## Security and reliability

- AES-GCM per-record IV and auth tag; decrypted values exist only in server memory during a request.
- No key in browser, logs, tests, response JSON, or README.
- `POST /:id/test` uses a minimal OpenAI-compatible completion with timeout and sanitized success/failure, never raw upstream content.
- Base URL passes `isWebhookUrlSafe`; non-public URLs and private/loopback targets are rejected before any request.
- Registry is dependency-injected so tests use controlled query/fetch/validation doubles without real provider traffic or credentials.
- Chat fallback tries each configured provider once, then returns `null` so the existing adapter handles the request. Errors are logged without keys or sensitive URLs beyond the configured provider name.

## Tasks / acceptance

1. Secrets + registry + migration: roundtrip encryption, CRUD, validation, priority chain, idempotent schema.
2. Admin API: auth required, masked CRUD, edit-preserves-secret, enable/disable, sanitized connection test.
3. Chat integration: tenant override precedes global, first success wins, failure advances fallback, rate limit bypasses configured providers, no configured provider returns existing adapter result.
4. Admin UI: accessible RTL section for list/create/test/toggle with masked key field and no inline handlers; API-backed behavior verified with unit/static and API tests.
5. Full suite and review: focused RED/GREEN for each task, full `npm test`, README admin section, independent review, no deployment until owner approval.

## Non-goals

- No paid model purchase, no live key activation, no external publication, no model-specific adapters beyond OpenAI-compatible, no accounting/billing UI, no schema rewrite, no change to subscriber `public/widget/embed.js`.
