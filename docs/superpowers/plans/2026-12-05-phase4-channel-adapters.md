# Phase 4 — Channel Adapters (Telegram + WhatsApp) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Telegram and WhatsApp Cloud API as first-class conversation channels without changing the existing web/widget flow.

**Architecture:** A small adapter contract + registry normalises inbound webhook payloads into one `InboundMessage` shape and normalises outbound sends. A multi-channel conversation handler keeps one session per `(tenant_id, channel, external_user_id)`, reuses the existing template conversation engine, and on completion creates a lead through the same scoring/handoff/follow-up pipeline as web.

**Tech Stack:** Node 20 ESM, Express 5, PostgreSQL/Neon with in-memory parity, Vitest, global `fetch`.

**Spec:** User-provided Phase 4 brief (2026-12-05).

## Global Constraints

- Existing suite: 291 passing tests must keep passing.
- Extend, never replace: web/widget chat and `/api/lead` behaviour stay unchanged.
- No TODOs, placeholders, or mock data in production paths.
- Code, commits and docs in English.
- Secrets are never returned unmasked by the channel APIs.
- Telegram/WhatsApp network calls are skipped (not failed) when credentials are absent.

## Review Focus

- A webhook with a bad secret must not create a conversation or lead.
- Two channels with the same external user id must not share session state.
- WhatsApp sends outside the 24-hour window must not send free text.
- `STOP` must stop further outbound messages until an explicit opt-in.
- A disabled channel must not process inbound messages.

---

### Task 1: Adapter contract + registry

**Files:** create `lib/channels/adapter-interface.js`, `lib/channels/web-adapter.js`, `lib/channels/registry.js`; test `tests/channel-registry.test.js`.

**Interfaces:**
- `ChannelAdapter` base class with `name`, `capabilities()`, `isConfigured(config)`, `verifyWebhook(input)`, `parseInbound(body)`, `send(input)`, `getUserInfo(input)`.
- `registerChannel(adapter)`, `getChannel(name)`, `getAllChannels()`, `resetChannelRegistry()`.
- `capabilities()` returns `{ quickReplies, templates, media, maxTextLength }`.

- [ ] Write failing registry/contract tests.
- [ ] Implement contract and registry; register `web`.
- [ ] Run `npx vitest run tests/channel-registry.test.js`.
- [ ] Commit.

### Task 2: Telegram adapter + setup

**Files:** create `lib/channels/telegram-adapter.js`, `lib/channels/telegram-setup.js`; test `tests/telegram-adapter.test.js`.

**Interfaces:**
- `TelegramAdapter extends ChannelAdapter`; `name = "telegram"`.
- `verifyWebhook({ headers, config })` checks `x-telegram-bot-api-secret-token` when `config.webhookSecret` / `TELEGRAM_WEBHOOK_SECRET` is set.
- `parseInbound(body)` handles `message.text`, `message.contact`, and `callback_query`; returns `{ messages, statuses: [] }` with `{ externalUserId, externalMessageId, message, quickReply, profile, timestamp }`.
- `send({ externalUserId, message, quickReplies, config })` POSTs `sendMessage` and maps `quickReplies` to a one-time keyboard.
- `getUserInfo({ externalUserId, config })` calls `getChat`.
- `setWebhook`, `getWebhookInfo`, `deleteWebhook` in `telegram-setup.js`.

- [ ] Write failing tests with a stubbed global `fetch`.
- [ ] Implement adapter + setup.
- [ ] Run tests.
- [ ] Commit.

### Task 3: WhatsApp adapter

**Files:** create `lib/channels/whatsapp-adapter.js`; test `tests/whatsapp-adapter.test.js`.

**Interfaces:**
- `WhatsAppAdapter extends ChannelAdapter`; `name = "whatsapp"`.
- `verifyWebhook({ method, query, config })` returns `{ ok, challenge }` for `hub.mode=subscribe` + matching verify token.
- `parseInbound(body)` handles text, interactive button/list replies, contacts profile names, and delivery statuses.
- `send({ externalUserId, message, quickReplies, template, windowOpen, config })`:
  - `template` sends an approved template; reject names not in `config.approvedTemplates`.
  - free text only when `windowOpen !== false`.
  - returns `{ success:false, skipped:true, error:"WHATSAPP_WINDOW_CLOSED" | "WHATSAPP_TEMPLATE_NOT_APPROVED" }` otherwise.
- `getUserInfo` returns `{ id }` (Graph API has no profile lookup by phone).
- `isOptOutMessage(text)` and `isOptInMessage(text)` exported.

- [ ] Write failing tests.
- [ ] Implement adapter.
- [ ] Run tests.
- [ ] Commit.

### Task 4: Schema + storage

**Files:** modify `lib/schema.sql`, `lib/migrate.js`, `lib/db-service.js`, `lib/memory-store.js`, `lib/lead-mapper.js`, `tests/helpers/mock-db.js`; test `tests/channel-config.test.js` storage cases.

**Interfaces:**
- `channel_configs(id, tenant_id, channel, config JSONB, enabled, timestamps, UNIQUE(tenant_id, channel))`.
- `channel_sessions(id, tenant_id, channel, external_user_id, lead_id, state JSONB, opted_out, last_inbound_at, last_outbound_at, timestamps, UNIQUE(tenant_id, channel, external_user_id))`.
- `conversations` gains `channel`, `external_user_id`, `external_message_id`, `state` and an index.
- DB + memory exports: `listChannelConfigs`, `getChannelConfig`, `upsertChannelConfig`, `deleteChannelConfig`, `getChannelStats`, `getChannelSession`, `upsertChannelSession`.
- `saveConversation(leadId, tenantId, role, message, meta?)` and `getConversations(leadId, options?)` stay backward compatible.

- [ ] Write failing storage tests against the memory store.
- [ ] Implement schema/migration and both stores.
- [ ] Run focused + full suite.
- [ ] Commit.

### Task 5: Multi-channel conversation handler

**Files:** create `lib/conversation/handler.js`; test `tests/conversation-handler.test.js`.

**Interfaces:**
- `handleChannelMessage({ tenantId, channel, externalUserId, externalMessageId, message, quickReply, profile })` returns `{ reply, quickReplies, isComplete, lead, session, skipped? }`.
- Session state is stored per `(tenantId, channel, externalUserId)`; the engine is `createConversationEngine(template)`.
- On completion, create one lead with `source = channel`, using `computeLeadScore`, `saveLead`, `runLeadHandoff`, `scheduleLeadFollowups`.
- `detectOptOut(text)` / `detectOptIn(text)` update `session.optedOut`.

- [ ] Write failing handler tests: multi-channel isolation, lead creation once, opt-out/opt-in, handoff called.
- [ ] Implement handler.
- [ ] Run tests.
- [ ] Commit.

### Task 6: Webhook routes

**Files:** create `api/telegram/webhook.js`, `api/whatsapp/webhook.js`; modify `src/server.js`; test `tests/channel-integration.test.js`.

**Interfaces:**
- `POST /api/telegram/webhook` and `POST /api/telegram/webhook/:tenantId`.
- `GET /api/whatsapp/webhook` (challenge) and `POST /api/whatsapp/webhook` (messages).
- Both resolve tenant channel config, verify the webhook, parse inbound, call the handler and send replies.
- Disabled channels return `200 { ok:true, skipped:"channel_disabled" }` without processing.
- Invalid secrets return `401`.

- [ ] Write failing HTTP tests: Telegram message → lead saved, WhatsApp message → lead saved, bad secret rejected, multi-channel isolation.
- [ ] Implement routes.
- [ ] Run tests.
- [ ] Commit.

### Task 7: Channel management APIs

**Files:** create `api/channels.js`; modify `src/server.js`; test `tests/channel-config.test.js`.

**Interfaces:**
- `GET /api/channels`
- `GET|POST /api/tenants/:id/channels`
- `PATCH|DELETE /api/tenants/:id/channels/:channel`
- `POST /api/channels/:channel/test`
- Responses mask `botToken`, `webhookSecret`, `accessToken`, `verifyToken`, `appSecret`; masked values preserve the stored secret on save.
- `GET /api/tenants/:id/channels` includes `stats: { leads, messages }` and always lists web.

- [ ] Write failing API tests (CRUD, tenant isolation, masking, web default, unconfigured test send).
- [ ] Implement handlers and routes.
- [ ] Run tests.
- [ ] Commit.

### Task 8: Admin channel management

**Files:** modify `public/admin.html`, `public/admin.js`; extend `tests/admin-html.test.js`.

**Interfaces:**
- Section `#ysa-channels-section` with one card per channel, enable toggle, config inputs, test target, Save/Test buttons, and lead/message stats.
- Reads `GET /api/tenants/:id/channels`; writes `POST /api/tenants/:id/channels`; tests `POST /api/channels/:channel/test`.
- Reloads when the tenant selector changes.

- [ ] Add failing markup/wiring assertions.
- [ ] Implement HTML/CSS/JS.
- [ ] Run admin tests.
- [ ] Commit.

### Task 9: Docs + env

**Files:** create `docs/channels/telegram.md`, `docs/channels/whatsapp.md`; modify `README.md`, `docs/api.md`, `.env.example`.

- [ ] Document setup, webhook URLs, env vars, 24-hour rules, opt-out behaviour, API shapes.
- [ ] Run full suite.
- [ ] Commit and push.

### Task 10: Final verification

- [ ] `npx vitest run` → 291 previous + new tests pass.
- [ ] Neon integration run with `YSP_TEST_DATABASE_URL`.
- [ ] Deploy and verify production health + webhook auth.
