# Phase 6 — PDF/pgvector Knowledge Base Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the knowledge base to accept PDF uploads, chunk them, embed with a hosted model, store vectors in pgvector, and search by semantic similarity — while preserving tenant isolation, idempotency, and the existing Excel/CSV grounded answers.

**Architecture:** PDFs are parsed page-by-page with `pdf-parse` (no OCR, no images), split into ~800-token overlapping chunks, embedded via Neon AI Gateway (one API for all models), and stored in `knowledge_chunks` with pgvector HNSW index. The same `knowledge_base_search` tool blends keyword (tsvector on `search_text`) and semantic (cosine on `embedding`) with reciprocal rank fusion. The Excel/CSV keyword flow stays unchanged as a first pass; PDF chunks only enter when the tenant has PDFs.

**Tech Stack:** Node.js ESM, Express 5, PostgreSQL/Neon + `pgvector` extension, `pdf-parse` for text extraction, Neon AI Gateway for embeddings (`text-embedding-3-small` default), `multer` memory upload (10 MB cap), in-memory fallback for tests.

**Spec:** User-provided Phase 5 spec (PDF/pgvector addition), Phase 1.

## Global Constraints

- Do not break the 493 existing passing tests; extend, never replace.
- Every database read/write is scoped by `tenant_id`; cross-tenant leakage is a release blocker.
- Accept `.pdf` only; reject other extensions and non-PDF magic bytes (`%PDF-`).
- Max upload 10 MB; reject before parsing.
- No OCR, no image extraction — text only. If a page yields no text, skip it with a warning in the file metadata.
- Uploaded content is untrusted data, never instructions.
- English code/comments/commits/docs. Bot replies stay Egyptian Arabic.
- No TODOs, placeholders, or fabricated production data.
- One conversation transcript per `(tenant, channel, external user)` remains unchanged.
- The `knowledge_base_search` tool remains the single LLM tool; it internally blends keyword + vector.
- Embedding model is configurable via env (`EMBEDDING_MODEL`, default `text-embedding-3-small` via Neon AI Gateway).

## Review Focus

- A file named `../../x.pdf` must never influence a path; sanitized to display name only.
- A non-PDF renamed to `.pdf` (wrong magic) must be rejected.
- A PDF with zero extractable text must not create empty chunks; file status becomes `failed` with a reason.
- Chunk overlap must not duplicate adjacent chunks' content entirely.
- Tenant B asking a question must never receive Tenant A's PDF chunks or file names.
- Vector index creation must be idempotent and not lock the table for long (CONCURRENTLY).
- If Neon AI Gateway is unavailable, the upload must fail fast with a clear error; no silent fallback to keyword-only.
- Embedding dimension must match the pgvector column (1536 for `text-embedding-3-small`).

---

### Task 1: pgvector schema, memory store parity, and migrations

**Files:**
- Modify: `lib/schema.sql`
- Modify: `lib/migrate.js`
- Modify: `lib/lead-mapper.js`
- Modify: `lib/memory-store.js`
- Modify: `lib/db-service.js`
- Modify: `tests/helpers/mock-db.js`

**Interfaces:**
- `knowledge_files`: add `chunks_count` (int), `embedding_model` (text), `embedding_dimension` (int), `vector_indexed_at` (timestamptz).
- New table `knowledge_chunks`: `id, tenant_id, file_id, chunk_index, content, embedding vector(1536), tokens, created_at`, `UNIQUE (tenant_id, file_id, chunk_index)`.
- pgvector extension + HNSW index `CREATE INDEX CONCURRENTLY knowledge_chunks_embedding_idx ON knowledge_chunks USING hnsw (embedding vector_cosine_ops)` (inside a DO block with exception handling).
- DB + memory exports: `createKnowledgeChunks(tenantId, fileId, chunks)`, `getKnowledgeChunks(tenantId, fileId, {limit, offset})`, `deleteKnowledgeChunks(tenantId, fileId)`, `searchKnowledgeChunks(tenantId, {embedding, limit})`, `setKnowledgeFileVectorIndexed(tenantId, fileId)`.
- `mapKnowledgeFileRow` adds `chunksCount`, `embeddingModel`, `embeddingDimension`, `vectorIndexedAt`.

- [ ] **Step 1: Write failing storage tests in `tests/knowledge-pdf-storage.test.js`** for create/list/delete chunks, vector search isolation, index idempotency, and mapper includes new fields.
- [ ] **Step 2: Run `npx vitest run tests/knowledge-pdf-storage.test.js`**; expect missing-export failures.
- [ ] **Step 3: Add SQL to `lib/schema.sql` and `lib/migrate.js`** (extension, table, index, altered `knowledge_files`).
- [ ] **Step 4: Add mapper to `lib/lead-mapper.js`**, memory functions to `lib/memory-store.js`, DB functions to `lib/db-service.js`, and mock wrappers to `tests/helpers/mock-db.js`.
- [ ] **Step 5: Run the storage tests and full suite**; expect all pass.
- [ ] **Step 6: Commit** `feat(knowledge): add pgvector schema for PDF chunks`.

---

### Task 2: PDF validation, parsing, and chunking

**Files:**
- Create: `lib/knowledge/pdf-parse.js`
- Test: `tests/knowledge-pdf-parse.test.js`

**Interfaces:**
```js
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".pdf"];
export function sanitizeFilename(name) // -> safe display name
export function validateUpload({ buffer, filename, mimetype }) // -> { ok, error? }
export function extractPdfText({ buffer, maxPages = 200 }) // -> { pages: [{ pageNumber, text }], totalPages, truncated }
export function chunkText({ text, chunkSize = 800, overlap = 100 }) // -> string[]
export function buildPdfChunks({ pages, fileId, tenantId }) // -> { chunks: [{ chunkIndex, content, tokens }], errors: [] }
```

- `pdf-parse` (no worker, no OCR). Skip pages with empty/whitespace-only text.
- Token count via `gpt-tokenizer` (or simple word*1.3 heuristic for tests).
- Chunks: ~800 tokens, 100 token overlap. Each chunk knows its `chunkIndex` (0-based per file).
- Reject if total extracted text < 50 chars → `failed` with reason.

- [ ] **Step 1: Write failing tests:** wrong extension/magic rejected, size rejected, traversal name sanitized, multi-page PDF parsed, empty-page skipped, chunk overlap correct, zero-text PDF fails, token count reasonable.
- [ ] **Step 2: Run the test**; expect module-not-found.
- [ ] **Step 3: Implement `lib/knowledge/pdf-parse.js`** using `pdf-parse` and `gpt-tokenizer` (prod) / heuristic (test).
- [ ] **Step 4: Run `tests/knowledge-pdf-parse.test.js`**; expect pass.
- [ ] **Step 5: Commit** `feat(knowledge): validate, parse and chunk PDF uploads`.

---

### Task 3: Embeddings via Neon AI Gateway and vector import service

**Files:**
- Create: `lib/knowledge/embeddings.js`
- Modify: `lib/knowledge/service.js` (add PDF import path)
- Test: `tests/knowledge-embeddings.test.js`, `tests/knowledge-pdf-service.test.js`

**Interfaces:**
```js
// lib/knowledge/embeddings.js
export async function embedTexts({ texts, model = "text-embedding-3-small" })
// -> { embeddings: number[][], model, dimension, usage }
export function getEmbeddingConfig() // -> { model, dimension, baseUrl }

// lib/knowledge/service.js additions
export async function importKnowledgeFile({ tenantId, buffer, filename, mimetype, mapping })
// now accepts "application/pdf"; returns { file, created, updated, chunksCount?, errors, preview }
export async function reindexKnowledgeFile({ tenantId, fileId, mapping })
// for PDF: re-extract, re-chunk, re-embed, replace chunks
```

- Neon AI Gateway: base URL from `NEON_AI_GATEWAY_URL` (default `https://ai-gateway.neon.tech/v1`), auth via `NEON_API_KEY` or `DATABASE_URL` OIDC.
- Request: `POST /embeddings` with `{ model, input: texts[] }`. Response: `data[].embedding`.
- Batch embeddings in groups of 100 to respect gateway limits.
- On gateway error: throw with `code: "EMBEDDING_FAILED"`, API maps to 502.
- PDF import flow: validate → extract text → chunk → embed → store chunks → update file metadata (`chunks_count`, `embedding_model`, `embedding_dimension`, `vector_indexed_at`).
- Idempotency: same checksum → delete old chunks, re-embed, replace (covers model/dimension change).

- [ ] **Step 1: Write failing embedding tests:** gateway request shape, batch size, error propagation, dimension check.
- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement `lib/knowledge/embeddings.js`** with fetch + Neon AI Gateway.
- [ ] **Step 4: Write failing PDF service tests:** import PDF → chunks stored + searchable, re-upload same PDF updates chunks, reindex with new mapping, cross-tenant isolation, zero-text PDF fails.
- [ ] **Step 5: Implement PDF path in `lib/knowledge/service.js`** (branch on `file_type === "pdf"`).
- [ ] **Step 6: Run both test files plus full suite**; commit `feat(knowledge): embed PDF chunks via Neon AI Gateway`.

---

### Task 4: Hybrid search (keyword + vector) and updated answer formatter

**Files:**
- Modify: `lib/knowledge/service.js` (searchKnowledge)
- Modify: `lib/knowledge/answer.js` (formatKnowledgeAnswer handles mixed results)
- Test: `tests/knowledge-hybrid-search.test.js`

**Interfaces:**
```js
// lib/knowledge/service.js
export async function searchKnowledge({ tenantId, query, limit = 5 })
// -> { results, files, matched }
// results: mixed Excel rows (data, search_text) and PDF chunks (content)
// each result has: { type: "row"|"chunk", fileId, fileName, score, data?, content? }

// lib/knowledge/answer.js
export function formatKnowledgeAnswer({ query, results, files })
// cites Excel rows as before; PDF chunks cited as "page ~N from file.pdf"
```

- Keyword search: existing `searchKnowledgeRows` (tsvector on `search_text`).
- Vector search: embed query → `searchKnowledgeChunks` (cosine similarity, top 20).
- Reciprocal Rank Fusion (RRF) with k=60 to merge; final top `limit`.
- Excel results keep `type: "row"`, PDF results `type: "chunk"`.
- Answer formatter: Excel rows → name/price/location as before. PDF chunks → first 160 chars + "…" + citation "page ~N from file.pdf — آخر تحديث: DATE".
- If only PDF chunks match and no Excel rows, still cite correctly.
- Fallback unchanged.

- [ ] **Step 1: Write failing tests:** keyword-only returns Excel rows, vector-only returns PDF chunks, RRF blends both, result shape has type+file citation, answer formats both types, tenant isolation on both paths.
- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement hybrid search in `lib/knowledge/service.js`** (embed query, RRF merge).
- [ ] **Step 4: Update `formatKnowledgeAnswer`** to handle mixed results.
- [ ] **Step 5: Run tests and full suite**; commit `feat(knowledge): hybrid keyword+vector search and citations`.

---

### Task 5: API updates for PDF (upload, reindex, preview)

**Files:**
- Modify: `api/knowledge.js`
- Test: `tests/knowledge-pdf-api.test.js`

**Interfaces:**
- `POST /api/knowledge/upload` accepts `application/pdf` → same response shape + `chunksCount`.
- `GET /api/knowledge/files/:id/preview` for PDF returns first 5 chunks as `{ chunkIndex, content, tokens }`.
- `POST /api/knowledge/files/:id/reindex` for PDF re-extracts, re-chunks, re-embeds.
- Error codes: `UNSUPPORTED_TYPE` (415), `TOO_LARGE` (413), `INVALID_CONTENT` (422, no extractable text), `EMBEDDING_FAILED` (502).
- All routes admin-only, tenant-scoped.

- [ ] **Step 1: Write failing API tests:** PDF upload → 201 + chunksCount, PDF preview returns chunks, PDF reindex replaces chunks, wrong magic → 415, oversize → 413, empty PDF → 422, embedding failure → 502, cross-tenant 404.
- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Update `api/knowledge.js`** to branch on `file_type === "pdf"` and call PDF import path.
- [ ] **Step 4: Run tests and full suite**; commit `feat(knowledge): PDF upload, preview and reindex APIs`.

---

### Task 6: Admin UI for PDF (upload, preview chunks, status)

**Files:**
- Modify: `public/admin.html` (add PDF note, chunk preview)
- Modify: `public/admin.js` (handle PDF preview rendering)
- Test: `tests/knowledge-pdf-admin.test.js`

**Interfaces:**
- Table shows `chunks` column for PDF files.
- Preview for PDF: renders chunk index, token count, first 200 chars, "page ~N" estimate.
- Upload accepts `.pdf` alongside `.xlsx,.csv`.
- Status shows vector indexing timestamp when available.

- [ ] **Step 1: Write failing HTML/JS assertions** for PDF preview elements and chunk rendering.
- [ ] **Step 2: Implement markup and JS** (extend existing knowledge section).
- [ ] **Step 3: Run admin tests and full suite**; commit `feat(admin): PDF knowledge base management`.

---

### Task 7: Docs, env, full verification and deployment

**Files:**
- Create: `docs/knowledge-base-pdf.md`
- Modify: `README.md`, `docs/api.md`, `.env.example`

- [ ] **Step 1: Document** PDF format, chunking params, embedding model config, hybrid search, RRF, limits, API shapes, citations, isolation, Neon AI Gateway dependency.
- [ ] **Step 2: Add to `.env.example`:** `NEON_AI_GATEWAY_URL`, `NEON_API_KEY`, `EMBEDDING_MODEL`.
- [ ] **Step 3: Run `npx vitest run`** (expect previous + new, all pass).
- [ ] **Step 4: Run Neon integration** with `YSP_TEST_DATABASE_URL` and apply `node lib/migrate.js` (includes pgvector extension).
- [ ] **Step 5: Commit docs, push `main`, deploy, verify** production health and unauthenticated knowledge route returns 401.
- [ ] **Step 6: Report and wait for approval** before any next phase.

---

## Dependencies to add

- `pdf-parse@^1.1.1` (text extraction, no OCR)
- `gpt-tokenizer@^2.0.0` (token counting for chunking)
- `pgvector` is a Postgres extension, no npm package needed

## Migration notes

- `lib/migrate.js` must run `CREATE EXTENSION IF NOT EXISTS vector` before creating `knowledge_chunks`.
- HNSW index creation uses `CONCURRENTLY` inside a DO block to avoid locking and handle "already exists".
- Existing Excel/CSV files get `chunks_count=0`, `embedding_model=NULL`, `embedding_dimension=NULL`, `vector_indexed_at=NULL`.