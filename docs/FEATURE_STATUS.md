# Feature Status — YS Aqar Pilot Readiness

**Generated:** 2026-12-26  
**Branch:** feat/dalil-milestone-2 (Milestone 2 — Tasks 1–11 complete)  
**Test Suite:** 139 test files (138 passed + 1 skipped), 1965 passed / 8 skipped (1973 total), observed 2026-12-26 on `feat/dalil-milestone-2`

| Capability | Status | Evidence | Pilot-Ready? |
|---|---|---|---|
| Web chat + lead | Working | `tests/chat-handler.test.js` | Yes |
| WhatsApp | Partial (dedupe + media) | `tests/channel-integration.test.js` | With template |
| Telegram | Partial (dedupe) | `tests/channel-integration.test.js` | Yes |
| Follow-ups | Disabled by default | `tests/followup.test.js` | Opt-in |
| Catalog import | Working | `tests/knowledge-parse.test.js` | Yes |
| Catalog search | Structured | `tests/knowledge-search.test.js` | Yes |
| Scoring | Working | `tests/scoring.test.js` | Yes |
| Handoff | Working | `tests/handoff.test.js` | Yes |
| Human takeover | Working (API + admin UI) | `tests/takeover.test.js`, `tests/admin-dashboard.test.js` | Yes |
| AI model pool (presets, one-click add-model, health, failover, probe) | Working | `tests/ai-presets.test.js`, `tests/ai-provider-health.test.js`, `tests/admin-ai-providers.test.js`, `tests/provider-health-cron.test.js` | Opt-in (provider keys) |
| LLM call path (web + channel on the shared pool) | Working | `tests/ai-chat-handler-fallback.test.js`, `tests/hybrid-shared-pool.test.js` | Opt-in (provider keys) |
| LLM guardrails (grounding / off-topic / Egyptian-dialect post-checks) | Working (scripted stub-provider gate — no live LLM in tests) | `tests/llm-guardrails.test.js`, `tests/guardrail-wiring.test.js` | Yes |
| Ask-and-learn + knowledge-gap loop (close → tenant manual Q&A + guardrail-suite growth) | Working | `tests/knowledge-gaps-api.test.js`, `tests/knowledge-gaps-data.test.js` | Yes |
| Per-tenant LLM usage, daily caps + rate-limit events | Working | `tests/usage-rate-limit-enforcement.test.js`, `tests/llm-cost-tracking.test.js`, `tests/admin-usage.test.js` | Yes |
| LLM | Deterministic adapter + opt-in provider pool (was: mock only) | `lib/ai/mock-adapter.js`, `lib/ai/provider-registry.js` | Opt-in |
| Analytics | Working | `tests/analytics-api.test.js` | Yes |
| Demo sandbox | Separate tenant | Manual | Manual |
| Client portal (`/portal`) | Working | `tests/portal-frontend.test.js`, `tests/portal-leads.test.js` | Yes |
| Portal accounts (admin-managed) | Working | `tests/admin-accounts.test.js`, `tests/portal-login.test.js` | Yes |
| In-portal notifications | Working | `tests/portal-notifications.test.js` | Yes |
| Monthly usage & overview APIs | Working | `tests/admin-usage.test.js` | Yes |
| Admin five-section IA | Working | `tests/admin-dashboard.test.js` | Yes |
| Learning-loop dashboards (admin gaps panel, Usage rate-limit column) + portal value snapshot & gaps panel | Working | `tests/portal-value-snapshot.test.js`, `tests/admin-dashboard.test.js`, `tests/portal-frontend.test.js` | Yes |

**Notes:**
- "Working" = deterministic behavior verified by unit/integration tests with no LLM dependency.
- "Partial" = core channel logic (dedupe, media redirect, greeting parity) works; full conversational flow parity with web is covered by the same engine tests.
- "Opt-in" = feature exists but is off by default; requires tenant config to enable.
- "Manual" = demo tenant exists and works; no automated demo suite.
- Human takeover now has an admin UI control (Clients panel → sessions pause/resume with an explicit session id) on top of the tested API.
- The admin dashboard is rebuilt into five sections (Overview, Clients, Usage & Cost, AI Models, System); per-tenant leads browsing moved to an explicit "support mode" inside Clients.
- `GET /api/admin/usage/monthly` aggregates `llm_usage` per tenant by stored UTC date string; `GET /api/admin/overview` answers the Overview panel counts. Both are admin-authenticated and covered by `tests/admin-usage.test.js`.
- Milestone 2 (this branch): the AI layer is a real multi-model pool — provider presets with a `/v1`-free base-URL convention, one-flow add-model (preset → discover → tick models + purpose), health tracking with failover across providers, a probe cron, and model events — all behind admin auth. The registry is the single source for LLM calls on both the web (`api/chat.js`) and channel (`lib/conversation/handler.js` → `lib/llm/hybrid-engine.js`) paths, with env keys kept only as bootstrap fallback.
- The shared guardrail layer (`lib/llm/guardrails.js`) enforces the prompt contract (grounded, Egyptian-dialect, off-topic-refusing) with post-checks on both paths: a violating model reply is discarded for the deterministic fallback and recorded as a `guardrail_violation` event. Its honest gate is a Vitest suite with a scripted stub provider (`tests/llm-guardrails.test.js`); `npm run eval` / `tests/eval/` remain deterministic-only and untouched.
- The ask-and-learn loop: unknown questions are recorded as `knowledge_gaps` rows (+ a portal notification); closing a gap — from the admin Clients panel's "الفجوات المعرفية" panel or the portal Knowledge section's "أسئلة محتاج إجابتك" panel — writes the answer into that tenant's manual Q&A file (searchable for that tenant only) and appends a sanitized case to the committed guardrail fixture.
- Per-tenant daily caps (`LLM_MAX_TOKENS_PER_TENANT_PER_DAY` / `LLM_MAX_MESSAGES_PER_TENANT_PER_DAY`) are enforced before each LLM call on both paths against DB-persisted totals; rate-limited turns stay deterministic and appear in Usage & Cost as `rateLimitedEvents` per tenant per month.
- The portal Overview shows the learning-loop value snapshot (`GET /api/portal/value-snapshot?month=YYYY-MM`, session tenant only): instantly-answered share of AI messages, gaps opened/closed for the month, and hot leads — with the honest UI note "نسبة الإجابات الفورية من رسائل الذكاء الاصطناعي". No figure is ever fabricated: zero in-month messages reports 100%.