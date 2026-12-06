# Knowledge Base (Excel / CSV)

Tenants can upload one or more property catalogues as `.xlsx` or `.csv`. The rows
are stored in PostgreSQL and searched by the bot, which answers from real data and
cites the source file instead of inventing units.

## Accepted files

| Item | Rule |
| --- | --- |
| Extensions | `.xlsx`, `.csv` only |
| Rejected | `.xls`, `.xlsm`, `.xlsb`, PDF and any other type |
| Max size | 10 MB (`10 * 1024 * 1024` bytes) |
| Max rows | 5,000 data rows per file (the rest is ignored and flagged) |
| Macros | Any workbook containing `vbaProject.bin` is rejected |
| Formulas | Never evaluated. The cached value written by Excel is stored as text |
| Encoding | CSV is read as UTF-8; a BOM is stripped automatically |
| Delimiter | CSV comma, semicolon and tab are detected from the header line |

Uploaded files are untrusted data. Their content is never executed and is never
treated as instructions, even if a cell asks the bot to ignore its rules.

## Columns

The first non-empty row is the header. Headers are matched automatically in
Arabic and English, ignoring case, spaces, parentheses (for example
`Price (EGP)`), Arabic diacritics and letter variants (`أ/ا`, `ى/ي`, `ة/ه`).

Canonical fields:

| Field | Required | Examples |
| --- | --- | --- |
| `name` | yes | `اسم الوحدة`, `Unit Name`, `Property` |
| `price` | no | `السعر`, `Price`, `Total Price`, `Cost` |
| `location` | no | `الموقع`, `Location`, `District`, `الكمبوند` |
| `area` | no | `المساحة`, `Area (sqm)`, `Size` |
| `bedrooms` | no | `عدد الغرف`, `Bedrooms` |
| `bathrooms` | no | `عدد الحمامات`, `Bathrooms` |
| `type` | no | `نوع الوحدة`, `Property Type` |
| `purpose` | no | `الغرض`, `Purpose` |
| `description` | no | `الوصف`, `Details`, `Notes` |
| `phone` | no | `الموبايل`, `Phone`, `WhatsApp` |
| `url` | no | `الرابط`, `Link`, `URL` |
| `status` | no | `الحالة`, `Availability`, `Status` |

Rows without `name` are skipped and reported. One bad row never fails the whole
file: the response lists `errors: [{ row, field, message }]`, valid rows are
stored, and the file status becomes `partial`. A file with no valid rows is stored
with status `failed` so the admin can see and replace it.

When the name column cannot be detected, nothing is imported and the API returns
`422 MAPPING_REQUIRED` with `columns`, the guessed `mapping`, `missing` and
`errors`. Re-send the upload with an explicit mapping:

```json
{ "name": "العقار", "price": "التكلفة", "location": "المكان" }
```

The mapping keys are canonical fields and the values are exact header labels.

## Idempotency

Each upload is hashed with SHA-256. The checksum is unique per tenant:

- Same tenant + same bytes → the existing file is updated, rows are replaced,
  and the response is `200 { updated: true }`. No duplicate file is created.
- Different bytes → a new file is created (`201 { created: true }`).

## Storage

- `knowledge_files` — file metadata, detected columns, mapping, row/error counts,
  errors, checksum and the original bytes (`file_data`). The public shape never
  includes the bytes.
- `knowledge_rows` — one row per data row, with canonical `data` JSONB and a
  normalized `search_text` used for matching.

Every read and write filters by `tenant_id`; a file id from another tenant is
indistinguishable from a missing file (`404`).

## Search and answers

The bot first checks whether the message is a catalogue question (price,
availability, location, catalogue wording or a property question), then searches
only the caller tenant's rows. The query drops Arabic/English stopwords and
normalizes Arabic letter variants before matching.

When rows match, the reply lists the units with name, price, location, area and
rooms, and ends with:

```
المصدر: catalogue.xlsx — آخر تحديث: 2026-12-06
```

When nothing matches, the reply is exactly:

```
للأسف، مفيش وحدات متطابقة حالياً. ممكن تسيب بياناتك ونتواصل معاك؟
```

The OpenAI-compatible adapter also exposes the same search as the
`knowledge_base_search` tool, so the model can call it during a normal
qualification turn. The tool is declared only when the tenant has at least one
file, and it is bound to that tenant for the whole request.

## API

All routes are admin-only. `tenantId` comes from the query string or the body and
defaults to the demo tenant. Unknown tenants return `404 TENANT_NOT_FOUND`.

### `POST /api/knowledge/upload`

`multipart/form-data`:

- `file` — the `.xlsx` or `.csv` file (field name `file`).
- `tenantId` — optional.
- `mapping` — optional JSON object or JSON-encoded string.

Responses:

- `201 { file, created: true, updated: false, columns, mapping, errors, preview }`
- `200 { file, created: false, updated: true, ... }`
- `400 FILE_REQUIRED`, `400 INVALID_MAPPING`
- `404 TENANT_NOT_FOUND`
- `413 TOO_LARGE` (over 10 MB)
- `415 UNSUPPORTED_TYPE`
- `422 INVALID_CONTENT` / `422 MACRO_NOT_ALLOWED`
- `422 MAPPING_REQUIRED` with `columns`, `mapping`, `missing`, `errors`

### `GET /api/knowledge/files?tenantId=…`

`200 { files: [...] }`, newest first.

### `GET /api/knowledge/files/:id?tenantId=…`

`200 { file }` or `404 NOT_FOUND`.

### `GET /api/knowledge/files/:id/preview?tenantId=…&limit=10`

`200 { file, rows, total }`. `limit` is capped at 50; rows are canonical objects.

### `DELETE /api/knowledge/files/:id?tenantId=…`

`200 { deleted: true }` or `404 NOT_FOUND`. Rows are deleted with the file.

### `POST /api/knowledge/files/:id/reindex`

Body: `{ tenantId?, mapping? }`. Re-parses the stored original bytes with the new
mapping, replaces rows and updates the counts. `200 { file, reindexed: true,
columns, errors, preview }`. Returns `409 MISSING_SOURCE` if the original bytes
are unavailable and `422 MAPPING_REQUIRED` for an invalid mapping.

## Platform limit on Vercel

Vercel Functions cap request bodies at **4.5 MB**. The application accepts up to
10 MB, which applies to local runs and self-hosted deployments; on Vercel the
platform rejects anything above 4.5 MB before the handler runs. For larger
catalogues on Vercel, split the file into smaller ones (each upload is
independent) or move uploads to Vercel Blob direct uploads in a later phase.

## Admin UI

The admin dashboard has a **قاعدة المعرفة (Excel / CSV)** section: choose the
tenant, upload a file, preview the parsed rows, view row/error counts and delete
a file. If the name column is not detected, the UI shows a mapping form and
re-uploads with the chosen columns.
