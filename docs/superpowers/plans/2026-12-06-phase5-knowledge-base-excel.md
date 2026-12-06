# Phase 5 — Excel/CSV Knowledge Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each tenant upload an Excel/CSV catalogue once, then have the bot answer questions from those real rows with correct citations and absolute tenant isolation.

**Architecture:** Uploads are parsed in-process into typed JSONB rows (`knowledge_files`, `knowledge_rows`). A provider-agnostic `knowledge_base_search` tool searches only the caller's tenant, and the grounded answer formatter cites the source file and its last-updated date. The deterministic mock adapter and the OpenAI-compatible adapter both use the same tool. PDF/pgvector work is a later phase; the schema keeps `file_type` and `chunks` extensible.

**Tech Stack:** Node.js ESM, Express 5, PostgreSQL/Neon, `multer` (memory upload), `read-excel-file` (xlsx, value-only, no macros), in-memory fallback store for tests.

**Spec:** User-provided Phase 5 spec (Excel/CSV knowledge base), Phase 1.

## Global Constraints

- Do not break the 397 existing passing tests; extend, never replace.
- Every database read/write is scoped by `tenant_id`; cross-tenant leakage is a release blocker.
- Accept `.xlsx` and `.csv` only; reject `.xls`, `.xlsm`, `.xlsb`, macros, path-traversal names.
- Max upload 10 MB (`10 * 1024 * 1024` bytes); reject before parsing.
- Never execute formulas or macros; parse cell values only.
- Uploaded content is untrusted data, never instructions.
- English code/comments/commits/docs. Bot replies stay Egyptian Arabic.
- No TODOs, placeholders, or fabricated production data.
- One conversation transcript per `(tenant, channel, external user)` remains unchanged.

## Review Focus

- A file whose name is `../../x.xlsx` or `..\\x.csv` must never influence a path; it is sanitized to a display name only.
- A `.xlsm` renamed to `.xlsx` (same ZIP magic) must be rejected by scanning for `vbaProject.bin`.
- A row with a formula cell must yield its cached value, not an error or a formula string.
- A query that matches nothing must return the exact Arabic fallback, never an invented unit.
- Tenant B asking the same question must never receive Tenant A's rows or file name.

---

### Task 1: Storage schema, mappers, memory store and DB parity

**Files:**
- Modify: `lib/schema.sql`
- Modify: `lib/migrate.js`
- Modify: `lib/lead-mapper.js`
- Modify: `lib/memory-store.js`
- Modify: `lib/db-service.js`
- Modify: `tests/helpers/mock-db.js`

**Interfaces:**
- `knowledge_files`: `id, tenant_id, name, original_name, file_type, mime_type, size_bytes, row_count, error_count, columns JSONB, mapping JSONB, metadata JSONB, errors JSONB, checksum, status, file_data BYTEA, created_at, updated_at`, `UNIQUE (tenant_id, checksum)`.
- `knowledge_rows`: `id, tenant_id, file_id, row_index, data JSONB, search_text, created_at`.
- DB + memory exports: `createKnowledgeFile(input)`, `getKnowledgeFile(tenantId,id)`, `listKnowledgeFiles(tenantId)`, `updateKnowledgeFile(tenantId,id,patch)`, `deleteKnowledgeFile(tenantId,id)`, `replaceKnowledgeRows(tenantId,fileId,rows)`, `getKnowledgeRows(tenantId,fileId,{limit,offset})`, `searchKnowledgeRows(tenantId,{terms,limit})`, `countKnowledgeFiles(tenantId)`.
- `mapKnowledgeFileRow(row)` returns camelCase `{ id, tenantId, name, originalName, fileType, mimeType, sizeBytes, rowCount, errorCount, columns, mapping, metadata, errors, checksum, status, createdAt, updatedAt }` and never includes `fileData`.

- [ ] Step 1: Write failing storage tests in `tests/knowledge-storage.test.js` for create/list/get/update/delete, row replace, search isolation, and checksum uniqueness.
- [ ] Step 2: Run `npx vitest run tests/knowledge-storage.test.js`; expect missing-export failures.
- [ ] Step 3: Add SQL to `lib/schema.sql` and `lib/migrate.js`, mapper to `lib/lead-mapper.js`, memory functions to `lib/memory-store.js`, DB functions to `lib/db-service.js`, and mock wrappers to `tests/helpers/mock-db.js`.
- [ ] Step 4: Run the storage tests and full suite; expect all pass.
- [ ] Step 5: Commit `feat(knowledge): add knowledge base storage layer`.

---

### Task 2: File validation and spreadsheet parsing

**Files:**
- Create: `lib/knowledge/parse.js`
- Test: `tests/knowledge-parse.test.js`

**Interfaces:**
```js
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".xlsx", ".csv"];
export function sanitizeFilename(name) // -> safe display name
export function validateUpload({ buffer, filename, mimetype }) // -> { ok, kind:"xlsx"|"csv", error? }
export function parseSpreadsheet({ buffer, kind, maxRows = 5000 })
// -> { headers, rows: string[][], sheetName, truncated }
export function autoMapColumns(headers) // -> { mapping, columns, missing }
export function buildKnowledgeRows({ headers, rows, mapping, requiredFields = ["name"] })
// -> { rows: [{ rowIndex, data, searchText }], errors: [{ row, field, message }] }
export function computeChecksum(buffer) // sha256 hex
```

Aliases (Arabic + English) map headers to `name, price, location, area, bedrooms, bathrooms, type, description, phone, url, status`. Required field: `name`. Invalid rows are skipped with an error entry; never throw for one bad row.

- [ ] Step 1: Write failing tests: `.xls`/`.xlsm`/`.pdf` rejected, wrong magic rejected, size rejected, traversal name sanitized, CSV quotes/CRLF parsed, VBA-containing ZIP rejected, formula cell yields value, mapping auto-detect and missing required, invalid row reported.
- [ ] Step 2: Run the test; expect module-not-found.
- [ ] Step 3: Implement `lib/knowledge/parse.js` using `read-excel-file/node` for xlsx and a small RFC4180-style CSV parser. Reject buffers containing `vbaProject.bin` or OLE magic `D0 CF 11 E0`.
- [ ] Step 4: Run `tests/knowledge-parse.test.js`; expect pass.
- [ ] Step 5: Commit `feat(knowledge): validate and parse Excel/CSV uploads`.

---

### Task 3: Import service, idempotency and file APIs

**Files:**
- Create: `lib/knowledge/service.js`
- Create: `api/knowledge.js`
- Modify: `src/server.js`
- Test: `tests/knowledge-service.test.js`, `tests/knowledge-api.test.js`

**Interfaces:**
```js
export async function importKnowledgeFile({ tenantId, buffer, filename, mimetype, mapping })
// -> { file, created, updated, mappingRequired?, columns?, errors, preview }
export async function listKnowledgeFilesForTenant(tenantId)
export async function getKnowledgeFileForTenant(tenantId, fileId)
export async function deleteKnowledgeFileForTenant(tenantId, fileId)
export async function reindexKnowledgeFile({ tenantId, fileId, mapping })
export async function previewKnowledgeFile({ tenantId, fileId, limit = 10 })
export async function searchKnowledge({ tenantId, query, limit = 5 })
// -> { results, files, matched }
```

Routes (admin auth except none are public):
- `POST /api/knowledge/upload` (multipart field `file`, optional `mapping` JSON, tenant from `tenantId` body/query)
- `GET /api/knowledge/files?tenantId=…`
- `GET /api/knowledge/files/:id?tenantId=…`
- `DELETE /api/knowledge/files/:id?tenantId=…`
- `POST /api/knowledge/files/:id/reindex` body `{ tenantId, mapping? }`
- `GET /api/knowledge/files/:id/preview?tenantId=…`

Idempotency: SHA-256 checksum unique per tenant; re-upload replaces rows and returns `updated: true` without a second file row.

- [ ] Step 1: Write failing service tests: import, row storage, same-file update not duplicate, invalid rows reported, delete removes rows, reindex with mapping, preview limit, unknown file 404, cross-tenant 404.
- [ ] Step 2: Run service tests; expect failures.
- [ ] Step 3: Implement `lib/knowledge/service.js` on Task 1 storage.
- [ ] Step 4: Write failing API tests with multipart upload (auth required, 413 oversize, 415 bad type, CRUD, preview, isolation).
- [ ] Step 5: Implement `api/knowledge.js` with `multer.memoryStorage()` and wire routes in `src/server.js`.
- [ ] Step 6: Run both test files plus full suite; commit `feat(knowledge): add upload, import and file management APIs`.

---

### Task 4: Grounded search and Arabic answer

**Files:**
- Create: `lib/knowledge/answer.js`
- Test: `tests/knowledge-search.test.js`

**Interfaces:**
```js
export const KNOWLEDGE_TOOL = { type: "function", function: { name: "knowledge_base_search", parameters: { type:"object", properties:{ query:{type:"string"} }, required:["query"] } } };
export function hasKnowledgeIntent(text) // boolean
export async function executeKnowledgeTool({ tenantId, query, limit })
export function formatKnowledgeAnswer({ query, results, files })
// -> string | null  (null when no results)
```

Rules: answer only from rows; include top matches' name/price/location/area; cite the source file name and "آخر تحديث"; no matches → `"للأسف، مفيش وحدات متطابقة حالياً. ممكن تسيب بياناتك ونتواصل معاك؟"`.

- [ ] Step 1: Write failing tests: intent detection, match by location, no-match fallback, source citation, last-updated, tenant filtering, keyword terms with Arabic stopwords.
- [ ] Step 2: Run; expect failures.
- [ ] Step 3: Implement `lib/knowledge/answer.js`.
- [ ] Step 4: Run tests; commit `feat(knowledge): answer from tenant rows with citations`.

---

### Task 5: Bot integration and LLM tool calling

**Files:**
- Modify: `lib/conversation/handler.js`
- Modify: `api/chat.js`
- Modify: `lib/ai/openai-adapter.js`
- Modify: `lib/ai/index.js`
- Modify: `lib/conversation/system-prompt.js`
- Test: `tests/knowledge-llm.test.js`

**Interfaces:**
- `maybeAnswerKnowledge({ tenantId, text })` in `lib/knowledge/answer.js` → `string | null`; only when the tenant has files and the text has knowledge intent; never advances qualification state.
- `OpenAiCompatibleAdapter.generateReply({ …, tools, executeTool })` performs one tool round: parse `tool_calls`, run `executeTool(name,args)`, send `role:"tool"` results, then parse final JSON.
- `createAiAdapter` forwards `tools`/`executeTool`.
- When a tenant has files, `chatHandler` and `handleChannelMessage` try `maybeAnswerKnowledge` first; if it returns text, reply with it and keep state.

- [ ] Step 1: Write failing tests: handler replies with real row and keeps step; no-match returns fallback; tenant without KB uses template; OpenAI adapter executes tool and returns grounded reply; tool result isolation.
- [ ] Step 2: Run; expect failures.
- [ ] Step 3: Implement the `maybeAnswerKnowledge` interception and OpenAI tool round.
- [ ] Step 4: Run the test plus full suite; commit `feat(knowledge): ground bot answers in tenant knowledge`.

---

### Task 6: Admin dashboard section

**Files:**
- Modify: `public/admin.html`
- Modify: `public/admin.js`
- Test: `tests/knowledge-admin.test.js`

**Interfaces:**
- Section `#ysa-knowledge-section` with `#ysa-knowledge-file`, `#ysa-knowledge-upload`, `#ysa-knowledge-status`, `#ysa-knowledge-list`, `#ysa-knowledge-preview`.
- Table columns: file name, type, rows, uploaded date, status, actions (preview/delete).
- Upload uses `FormData` with the selected file and current tenant id; then reloads the list.
- Preview fetches `/api/knowledge/files/:id/preview` and renders a table.
- Delete calls `DELETE` and reloads.

- [ ] Step 1: Add failing HTML/JS assertions.
- [ ] Step 2: Implement markup, styles and JS.
- [ ] Step 3: Run admin tests and full suite; commit `feat(admin): add knowledge base management UI`.

---

### Task 7: Docs, full verification and deployment

**Files:**
- Create: `docs/knowledge-base.md`
- Modify: `README.md`, `docs/api.md`, `.env.example`

- [ ] Step 1: Document Excel/CSV format, required columns, mapping, idempotency, limits, API shapes, citations, isolation and the Vercel 4.5 MB platform caveat for direct uploads.
- [ ] Step 2: Run `npx vitest run` (expect 397 previous + new, all pass).
- [ ] Step 3: Run Neon integration with `YSP_TEST_DATABASE_URL` and apply `node lib/migrate.js`.
- [ ] Step 4: Commit docs, push `main`, deploy, verify production health and an unauthenticated knowledge route returns 401.
- [ ] Step 5: Report and wait for approval before PDF/pgvector phase.
