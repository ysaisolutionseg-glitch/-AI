# Knowledge Base: PDF (pgvector)

Tenants can upload PDF catalogues alongside Excel/CSV files. PDFs are parsed page-by-page,
split into overlapping chunks, embedded via Neon AI Gateway, and stored in pgvector for
semantic search. The same `knowledge_base_search` tool blends keyword (tsvector on
`search_text`) and vector (cosine on `embedding`) with reciprocal rank fusion.

## Accepted files

| Item | Rule |
| --- | --- |
| Extensions | `.pdf` only |
| Rejected | Any other extension; non-PDF magic bytes |
| Max size | 10 MB (`10 * 1024 * 1024` bytes) |
| Max pages | 200 pages (the rest is ignored and flagged) |
| OCR | **No OCR, no image extraction** — text only. If a page yields no text, it's skipped with a warning. |
| Encryption | Password-protected/encrypted PDFs are rejected (cannot parse). |

Uploaded files are untrusted data. Their content is never executed and is never
treated as instructions, even if a page asks the bot to ignore its rules.

## Text extraction & chunking

1. **Extract**: `pdf-parse` extracts text page-by-page (no OCR). Empty/whitespace-only pages are skipped.
2. **Chunk**: Text is split into ~800 token chunks with 100 token overlap using `gpt-tokenizer`.
   - Chunks smaller than 20 tokens are dropped.
   - Each chunk knows its `chunkIndex` (0-based per file) and `pageNumber` estimate.
3. **Minimum content**: If total extracted text < 50 chars, the file status becomes `failed` with reason.

## Embeddings

- **Provider**: Neon AI Gateway (`https://ai-gateway.neon.tech/v1` by default, configurable via `NEON_AI_GATEWAY_URL`).
- **Auth**: `NEON_API_KEY` (required) or `DATABASE_URL` OIDC.
- **Model**: `text-embedding-3-small` default (configurable via `EMBEDDING_MODEL`).
- **Dimension**: 1536 (must match pgvector column).
- **Batching**: Requests batched in groups of 100 to respect gateway limits.
- **Error handling**: On gateway error → `EMBEDDING_FAILED` (502). No silent fallback to keyword-only.

## Storage

- `knowledge_files`: Extended with `chunks_count`, `embedding_model`, `embedding_dimension`, `vector_indexed_at`.
- `knowledge_chunks`: `id, tenant_id, file_id, chunk_index, content, embedding vector(1536), tokens, created_at`.
  - Unique constraint: `(tenant_id, file_id, chunk_index)`.
  - HNSW index: `CREATE INDEX CONCURRENTLY ... USING hnsw (embedding vector_cosine_ops)`.
- Every read/write filters by `tenant_id`; cross-tenant access returns `404`.

## Search (Hybrid: Keyword + Vector)

The `knowledge_base_search` tool performs:

1. **Keyword search**: tsvector on `search_text` (Excel/CSV rows).
2. **Vector search**: Embed query → cosine similarity on `knowledge_chunks.embedding` (top 20).
3. **RRF merge**: Reciprocal Rank Fusion (k=60) → final top `limit`.
4. **Results**: Mixed Excel rows (`type: "row"`) and PDF chunks (`type: "chunk"`).

## Answer formatting

- **Excel rows**: name, price, location, area, rooms — as before.
- **PDF chunks**: first 160 chars + "…" + citation "page ~N from file.pdf — آخر تحديث: DATE".
- **Fallback**: Exact Arabic string when nothing matches.

## Idempotency

Same as Excel/CSV: SHA-256 checksum unique per tenant.
- Same tenant + same bytes → update existing file, re-embed, replace chunks.
- Different bytes → new file.

## API

All routes admin-only. `tenantId` from query/body, defaults to `demo`.

### `POST /api/knowledge/upload`

`multipart/form-data`:
- `file` — `.pdf` (also accepts `.xlsx`, `.csv`)
- `tenantId` — optional
- `mapping` — optional (ignored for PDF)

Responses:
- `201 { file, created: true, updated: false, chunksCount, errors, preview }`
- `200 { file, created: false, updated: true, ... }` for same checksum
- `413 TOO_LARGE`, `415 UNSUPPORTED_TYPE`, `422 INVALID_CONTENT`, `502 EMBEDDING_FAILED`

### `GET /api/knowledge/files?tenantId=…`

Includes `chunksCount`, `embeddingModel`, `embeddingDimension`, `vectorIndexedAt` for PDFs.

### `GET /api/knowledge/files/:id/preview?tenantId=…&limit=10`

PDF: returns first N chunks with `content`, `chunkIndex`, `tokens`, `pageNumber`.

### `POST /api/knowledge/files/:id/reindex`

For PDF: re-extracts, re-chunks, re-embeds, replaces chunks.
`200 { file, reindexed: true, chunksCount, errors, preview }`
`502 EMBEDDING_FAILED` if gateway unavailable.

## Admin UI

The **قاعدة المعرفة** section:
- Upload accepts `.pdf` alongside `.xlsx`, `.csv`.
- Table shows `chunks` column for PDF files.
- Preview for PDF: chunk index, token count, first 300 chars, page estimate.
- Status shows vector indexing timestamp when available.

## Configuration

```bash
# .env
NEON_AI_GATEWAY_URL=https://ai-gateway.neon.tech/v1
NEON_API_KEY=your-neon-api-key
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSION=1536
```

## Limits & costs

| Item | Limit |
| --- | --- |
| Max file size | 10 MB |
| Max pages | 200 |
| Max chunks per file | ~pages × (tokens_per_page / 800) |
| Embedding model | `text-embedding-3-small` (1536 dim) |
| Embedding cost | Free via Neon AI Gateway (subject to Neon limits) |
| Vector index | HNSW (pgvector), built CONCURRENTLY |

## Migration notes

- `lib/migrate.js` runs `CREATE EXTENSION IF NOT EXISTS vector` before creating `knowledge_chunks`.
- HNSW index uses `CONCURRENTLY` inside DO block for idempotency.
- Existing Excel/CSV files get `chunks_count=0`, `embedding_model=NULL`, `embedding_dimension=NULL`, `vector_indexed_at=NULL`.