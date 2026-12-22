# Feature Status — YS Aqar Pilot Readiness

**Generated:** 2026-12-22  
**Branch:** feat/dalil-platform-upgrade (Milestone 1 — Tasks 1–8 complete)  
**Test Suite:** 127 test files (126 passed + 1 skipped), 1651 passed / 8 skipped (1659 total), observed 2026-12-22 on `feat/dalil-platform-upgrade`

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
| LLM | Mock only | `lib/ai/mock-adapter.js` | Opt-in |
| Analytics | Working | `tests/analytics-api.test.js` | Yes |
| Demo sandbox | Separate tenant | Manual | Manual |
| Client portal (`/portal`) | Working | `tests/portal-frontend.test.js`, `tests/portal-leads.test.js` | Yes |
| Portal accounts (admin-managed) | Working | `tests/admin-accounts.test.js`, `tests/portal-login.test.js` | Yes |
| In-portal notifications | Working | `tests/portal-notifications.test.js` | Yes |
| Monthly usage & overview APIs | Working | `tests/admin-usage.test.js` | Yes |
| Admin five-section IA | Working | `tests/admin-dashboard.test.js` | Yes |

**Notes:**
- "Working" = deterministic behavior verified by unit/integration tests with no LLM dependency.
- "Partial" = core channel logic (dedupe, media redirect, greeting parity) works; full conversational flow parity with web is covered by the same engine tests.
- "Opt-in" = feature exists but is off by default; requires tenant config to enable.
- "Manual" = demo tenant exists and works; no automated demo suite.
- Human takeover now has an admin UI control (Clients panel → sessions pause/resume with an explicit session id) on top of the tested API.
- The admin dashboard is rebuilt into five sections (Overview, Clients, Usage & Cost, AI Models, System); per-tenant leads browsing moved to an explicit "support mode" inside Clients.
- `GET /api/admin/usage/monthly` aggregates `llm_usage` per tenant by stored UTC date string; `GET /api/admin/overview` answers the Overview panel counts. Both are admin-authenticated and covered by `tests/admin-usage.test.js`.