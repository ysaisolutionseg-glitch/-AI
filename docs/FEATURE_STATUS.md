# Feature Status — YS Aqar Pilot Readiness

**Generated:** 2026-12-18  
**Branch:** pilot-readiness (Tasks 1–5 complete)  
**Test Suite:** 118 test files, 1508 passed / 8 skipped (1516 total) on `fix/pilot-eval-gaps` (base main `8f3e6e2` measured 117 files / 1466 passed / 8 skipped)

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
| Human takeover | Pause flag | `tests/takeover.test.js` | API only |
| LLM | Mock only | `lib/ai/mock-adapter.js` | Opt-in |
| Analytics | Working | `tests/analytics-api.test.js` | Yes |
| Demo sandbox | Separate tenant | Manual | Manual |

**Notes:**
- "Working" = deterministic behavior verified by unit/integration tests with no LLM dependency.
- "Partial" = core channel logic (dedupe, media redirect, greeting parity) works; full conversational flow parity with web is covered by the same engine tests.
- "Opt-in" = feature exists but is off by default; requires tenant config to enable.
- "API only" = pause/resume endpoints exist and are tested; no admin UI yet.
- "Manual" = demo tenant exists and works; no automated demo suite.