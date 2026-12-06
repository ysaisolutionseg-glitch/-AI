// Knowledge base import/read service.
//
// Every function takes a tenant id and only ever touches that tenant's rows.
// Parsing happens in-process; the original bytes are stored so a mapping can be
// re-applied later without asking the admin to upload the file again.

import {
  countKnowledgeFiles,
  createKnowledgeFile,
  deleteKnowledgeFile,
  getKnowledgeFile,
  getKnowledgeFileByChecksum,
  getKnowledgeFileData,
  getKnowledgeRows,
  listKnowledgeFiles,
  replaceKnowledgeRows,
  searchKnowledgeRows,
  updateKnowledgeFile,
} from "../db-service.js";
import { DEFAULT_TENANT_ID } from "../tenant-defaults.js";
import {
  KNOWLEDGE_FIELDS,
  KnowledgeError,
  MAX_ROWS,
  REQUIRED_FIELDS,
  autoMapColumns,
  buildKnowledgeRows,
  computeChecksum,
  parseSpreadsheet,
  sanitizeFilename,
  validateUpload,
} from "./parse.js";
import { extractSearchTerms } from "./search-terms.js";

function resolveTenant(tenantId) {
  return String(tenantId ?? "").trim() || DEFAULT_TENANT_ID;
}

/**
 * Merge an explicitly requested column mapping over the auto-detected one.
 * Unknown headers are dropped, and an explicit empty value removes a field.
 *
 * @param {Record<string,string>} autoMapping
 * @param {unknown} requested
 * @param {string[]} headers
 * @returns {Record<string,string>}
 */
function applyMapping(autoMapping, requested, headers) {
  const result = { ...autoMapping };
  if (!requested || typeof requested !== "object" || Array.isArray(requested)) return result;
  const known = new Set(headers);
  for (const field of KNOWLEDGE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(requested, field)) continue;
    const value = requested[field];
    if (typeof value === "string" && known.has(value)) {
      result[field] = value;
    } else {
      delete result[field];
    }
  }
  return result;
}

function previewRows(rows, limit = 5) {
  return rows.slice(0, limit).map((row) => row.data);
}

function normalizeLimit(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.floor(number), max);
}

/**
 * Import a validated upload: parse, map, store the file metadata and replace
 * its rows. Re-uploading identical bytes updates the same file.
 *
 * @param {{tenantId?: string, buffer: Buffer, filename: string, mimetype?: string, mapping?: Record<string,string>}} input
 * @returns {Promise<object>}
 */
export async function importKnowledgeFile({ tenantId, buffer, filename, mimetype, mapping } = {}) {
  const validation = validateUpload({ buffer, filename, mimetype });
  if (!validation.ok) {
    throw new KnowledgeError(validation.error.code, validation.error.message);
  }
  const resolvedTenant = resolveTenant(tenantId);
  const checksum = computeChecksum(buffer);
  const existing = await getKnowledgeFileByChecksum(resolvedTenant, checksum);
  const parsed = await parseSpreadsheet({ buffer, kind: validation.kind, maxRows: MAX_ROWS });
  const auto = autoMapColumns(parsed.headers);
  const selected = applyMapping(auto.mapping, mapping, parsed.headers);
  const missing = REQUIRED_FIELDS.filter((field) => !selected[field]);

  if (missing.length > 0) {
    const built = buildKnowledgeRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping: selected,
    });
    return {
      file: null,
      created: false,
      updated: false,
      mappingRequired: true,
      columns: parsed.headers,
      mapping: selected,
      missing,
      errors: built.errors,
      preview: [],
    };
  }

  const built = buildKnowledgeRows({
    headers: parsed.headers,
    rows: parsed.rows,
    mapping: selected,
  });
  const displayName = sanitizeFilename(filename);
  const status =
    built.rows.length === 0 ? "failed" : built.errors.length > 0 ? "partial" : "ready";

  const file = await createKnowledgeFile({
    tenantId: resolvedTenant,
    name: displayName,
    originalName: displayName,
    fileType: validation.kind,
    mimeType: mimetype || null,
    sizeBytes: buffer.length,
    buffer,
    columns: parsed.headers,
    mapping: selected,
    metadata: { sheetName: parsed.sheetName, truncated: parsed.truncated },
    errors: built.errors,
    checksum,
    rowCount: built.rows.length,
    errorCount: built.errors.length,
    status,
  });

  await replaceKnowledgeRows(resolvedTenant, file.id, built.rows);

  return {
    file,
    created: !existing,
    updated: Boolean(existing),
    mappingRequired: false,
    columns: parsed.headers,
    mapping: selected,
    errors: built.errors,
    preview: previewRows(built.rows),
  };
}

/**
 * List a tenant's knowledge files.
 *
 * @param {string} tenantId
 * @returns {Promise<object[]>}
 */
export async function listKnowledgeFilesForTenant(tenantId) {
  return listKnowledgeFiles(resolveTenant(tenantId));
}

/**
 * Read one file inside its tenant or throw `not_found`.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {Promise<object>}
 */
export async function getKnowledgeFileForTenant(tenantId, fileId) {
  const file = await getKnowledgeFile(resolveTenant(tenantId), fileId);
  if (!file) {
    throw new KnowledgeError("not_found", "الملف مش موجود.");
  }
  return file;
}

/**
 * Delete a file and its rows inside its tenant.
 *
 * @param {string} tenantId
 * @param {string} fileId
 * @returns {Promise<{deleted: true}>}
 */
export async function deleteKnowledgeFileForTenant(tenantId, fileId) {
  const result = await deleteKnowledgeFile(resolveTenant(tenantId), fileId);
  if (!result?.deleted) {
    throw new KnowledgeError("not_found", "الملف مش موجود.");
  }
  return { deleted: true };
}

/**
 * Re-apply a column mapping to the stored original bytes of a file.
 *
 * @param {{tenantId?: string, fileId: string, mapping?: Record<string,string>}} input
 * @returns {Promise<object>}
 */
export async function reindexKnowledgeFile({ tenantId, fileId, mapping } = {}) {
  const resolvedTenant = resolveTenant(tenantId);
  const file = await getKnowledgeFileForTenant(resolvedTenant, fileId);
  const buffer = await getKnowledgeFileData(resolvedTenant, file.id);
  if (!buffer || buffer.length === 0) {
    throw new KnowledgeError(
      "missing_source",
      "الملف الأصلي مش متاح. ارفع الملف تاني لإعادة الفهرسة.",
    );
  }

  const parsed = await parseSpreadsheet({ buffer, kind: file.fileType, maxRows: MAX_ROWS });
  const auto = autoMapColumns(parsed.headers);
  const selected = applyMapping(auto.mapping, mapping ?? file.mapping, parsed.headers);
  const missing = REQUIRED_FIELDS.filter((field) => !selected[field]);
  if (missing.length > 0) {
    throw new KnowledgeError("mapping_required", "محتاجين تحديد عمود الاسم.", {
      columns: parsed.headers,
      mapping: selected,
      missing,
    });
  }

  const built = buildKnowledgeRows({
    headers: parsed.headers,
    rows: parsed.rows,
    mapping: selected,
  });
  const status =
    built.rows.length === 0 ? "failed" : built.errors.length > 0 ? "partial" : "ready";

  const updated = await updateKnowledgeFile(resolvedTenant, file.id, {
    columns: parsed.headers,
    mapping: selected,
    metadata: { sheetName: parsed.sheetName, truncated: parsed.truncated },
    errors: built.errors,
    rowCount: built.rows.length,
    errorCount: built.errors.length,
    status,
  });
  await replaceKnowledgeRows(resolvedTenant, file.id, built.rows);

  return {
    file: updated,
    reindexed: true,
    columns: parsed.headers,
    errors: built.errors,
    preview: previewRows(built.rows),
  };
}

/**
 * Read a small preview of the rows of one file.
 *
 * @param {{tenantId?: string, fileId: string, limit?: number}} input
 * @returns {Promise<{file: object, rows: object[], total: number}>}
 */
export async function previewKnowledgeFile({ tenantId, fileId, limit = 10 } = {}) {
  const resolvedTenant = resolveTenant(tenantId);
  const file = await getKnowledgeFileForTenant(resolvedTenant, fileId);
  const { rows, total } = await getKnowledgeRows(resolvedTenant, file.id, {
    limit: normalizeLimit(limit, 10, 50),
    offset: 0,
  });
  return { file, rows: rows.map((row) => row.data), total };
}

/**
 * Search a tenant's rows with the meaningful terms of a free-text query.
 *
 * @param {{tenantId?: string, query?: string, limit?: number}} input
 * @returns {Promise<{results: object[], files: object[], matched: boolean}>}
 */
export async function searchKnowledge({ tenantId, query, limit = 5 } = {}) {
  const resolvedTenant = resolveTenant(tenantId);
  const terms = extractSearchTerms(query);
  if (terms.length === 0) {
    return { results: [], files: [], matched: false };
  }
  const rows = await searchKnowledgeRows(resolvedTenant, {
    terms,
    limit: normalizeLimit(limit, 5, 20),
  });
  const fileIds = [...new Set(rows.map((row) => row.fileId))];
  const files = [];
  for (const fileId of fileIds) {
    const file = await getKnowledgeFile(resolvedTenant, fileId);
    if (file) {
      files.push({
        id: file.id,
        name: file.name,
        fileType: file.fileType,
        updatedAt: file.updatedAt,
      });
    }
  }
  const byId = new Map(files.map((file) => [file.id, file]));
  return {
    results: rows.map((row) => ({ ...row, file: byId.get(row.fileId) || null })),
    files,
    matched: rows.length > 0,
  };
}

/**
 * Count the files a tenant has.
 *
 * @param {string} tenantId
 * @returns {Promise<number>}
 */
export async function countKnowledgeFilesForTenant(tenantId) {
  return countKnowledgeFiles(resolveTenant(tenantId));
}
