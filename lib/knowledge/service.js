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
  searchKnowledgeChunks,
  updateKnowledgeFile,
  createKnowledgeChunks,
  deleteKnowledgeChunks,
  setKnowledgeFileVectorIndexed,
  getProjectBySlug,
  upsertProject,
  upsertUnit,
  markUnitsNotInListAsReserved,
  updateKnowledgeFileSyncInfo,
} from "../db-service.js";
import { DEFAULT_TENANT_ID } from "../tenant-defaults.js";
import {
  KNOWLEDGE_FIELDS,
  CATALOG_UNIT_FIELDS,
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
import {
  validateUpload as validatePdfUpload,
  extractPdfText,
  buildPdfChunks,
  computeChecksum as computePdfChecksum,
} from "./pdf-parse.js";
import { embedTexts, embedText } from "./embeddings.js";
import { extractSearchTerms, normalizeArabicText } from "./search-terms.js";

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
 * Canonicalize availability value to standard English enum.
 * Maps Arabic and English variants to: available, reserved, sold.
 * Unknown values default to 'available'.
 */
function canonicalizeAvailability(value) {
  if (!value) return "available";
  const v = String(value).trim().toLowerCase();
  // Arabic
  if (["متاح", "متاحة", "متوفر", "متاحة", "available", "avail", "في السوق", "للايجار", "للبيع"].includes(v)) return "available";
  if (["محجوز", "محجوزة", "محفوظ", "reserved", "reserve", "pending", "قيد الحجز"].includes(v)) return "reserved";
  if (["مباع", "مبيعة", "منتهي", "sold", "sale", "closed", "تم البيع"].includes(v)) return "sold";
  // English direct
  if (["available", "reserved", "sold"].includes(v)) return v;
  return "available";
}

/**
 * Generate a stable external_id from unit identifying fields when not provided in source.
 * Uses a hash of normalized name + project + property_type + area to ensure deterministic IDs
 * across re-uploads with different row ordering.
 */
function generateStableExternalId(data) {
  const name = String(data.name || "").trim();
  const project = String(data.project || "").trim();
  const propertyType = String(data.property_type || "").trim();
  const area = String(data.area || "").trim();
  const bedrooms = String(data.bedrooms || "").trim();
  const bathrooms = String(data.bathrooms || "").trim();
  
  // Create a normalized key from identifying fields
  const key = `${name}|${project}|${propertyType}|${area}|${bedrooms}|${bathrooms}`;
  const hash = computeChecksum(Buffer.from(key, "utf8")).slice(0, 12);
  return `UNIT-${hash}`;
}

/**
 * Import a validated upload: parse, map, store the file metadata and replace
 * its rows. Re-uploading identical bytes updates the same file.
 * Supports Excel/CSV and PDF.
 *
 * @param {{tenantId?: string, buffer: Buffer, filename: string, mimetype?: string, mapping?: Record<string,string>, dryRun?: boolean}} input
 * @returns {Promise<object>}
 */
export async function importKnowledgeFile({ tenantId, buffer, filename, mimetype, mapping, dryRun = false } = {}) {
  const resolvedTenant = resolveTenant(tenantId);
  const checksum = computeChecksum(buffer);

  // Determine file type and validate accordingly
  const isPdf = mimetype === "application/pdf" || filename.toLowerCase().endsWith(".pdf");
  let validation, parsed, auto, selected, missing, built, displayName, fileType, status;

  if (isPdf) {
    // PDF path
    validation = validatePdfUpload({ buffer, filename, mimetype });
    if (!validation.ok) {
      throw new KnowledgeError(validation.error.code, validation.error.message);
    }

    const existing = await getKnowledgeFileByChecksum(resolvedTenant, checksum);
    if (existing) {
      // Re-upload of identical PDF: delete old chunks, re-embed, replace
      await deleteKnowledgeChunks(resolvedTenant, existing.id);
    }

    const pdfData = await extractPdfText({ buffer, maxPages: 200 });
    const chunkResult = buildPdfChunks({ pages: pdfData.pages, fileId: "temp", tenantId: resolvedTenant });

    if (chunkResult.chunks.length === 0) {
      // No extractable text - create failed file record
      displayName = sanitizeFilename(filename);
      const file = await createKnowledgeFile({
        tenantId: resolvedTenant,
        name: displayName,
        originalName: displayName,
        fileType: "pdf",
        mimeType: mimetype || "application/pdf",
        sizeBytes: buffer.length,
        buffer,
        columns: [],
        mapping: {},
        metadata: { totalPages: pdfData.totalPages, truncated: pdfData.truncated, errors: chunkResult.errors },
        errors: chunkResult.errors,
        checksum,
        rowCount: 0,
        errorCount: 0,
        status: "failed",
      });
      return {
        file,
        created: true,
        updated: false,
        mappingRequired: false,
        columns: [],
        mapping: {},
        errors: chunkResult.errors,
        preview: [],
        chunksCount: 0,
      };
    }

    // Generate embeddings for chunks
    const texts = chunkResult.chunks.map((c) => c.content);
    let embeddingsResult;
    try {
      embeddingsResult = await embedTexts({ texts });
    } catch (error) {
      if (error.code === "EMBEDDING_FAILED") {
        throw error;
      }
      throw new KnowledgeError("embedding_failed", "فشل في توليد التمثيلات المتجهة.");
    }

    // Attach embeddings to chunks
    const chunksWithEmbeddings = chunkResult.chunks.map((chunk, i) => ({
      ...chunk,
      embedding: embeddingsResult.embeddings[i],
    }));

    // Create file record
    displayName = sanitizeFilename(filename);
    fileType = "pdf";
    status = "ready";

    const file = await createKnowledgeFile({
      tenantId: resolvedTenant,
      name: displayName,
      originalName: displayName,
      fileType,
      mimeType: mimetype || "application/pdf",
      sizeBytes: buffer.length,
      buffer,
      columns: [],
      mapping: {},
      metadata: {
        totalPages: pdfData.totalPages,
        truncated: pdfData.truncated,
        chunksCount: chunksWithEmbeddings.length,
        embeddingModel: embeddingsResult.model,
        embeddingDimension: embeddingsResult.dimension,
      },
      errors: chunkResult.errors,
      checksum,
      rowCount: 0,
      errorCount: chunkResult.errors.length,
      status,
      chunksCount: chunksWithEmbeddings.length,
      embeddingModel: embeddingsResult.model,
      embeddingDimension: embeddingsResult.dimension,
    });

    // Store chunks with embeddings
    await createKnowledgeChunks(resolvedTenant, file.id, chunksWithEmbeddings);
    await setKnowledgeFileVectorIndexed(resolvedTenant, file.id);

    return {
      file,
      created: !existing,
      updated: Boolean(existing),
      mappingRequired: false,
      columns: [],
      mapping: {},
      errors: chunkResult.errors,
      preview: previewRows(chunksWithEmbeddings.map((c) => ({ data: { content: c.content } }))),
      chunksCount: chunksWithEmbeddings.length,
    };
  } else {
    // Excel/CSV path (existing logic)
    validation = validateUpload({ buffer, filename, mimetype });
    if (!validation.ok) {
      throw new KnowledgeError(validation.error.code, validation.error.message);
    }
    const existing = await getKnowledgeFileByChecksum(resolvedTenant, checksum);
    parsed = await parseSpreadsheet({ buffer, kind: validation.kind, maxRows: MAX_ROWS });
    auto = autoMapColumns(parsed.headers);
    selected = applyMapping(auto.mapping, mapping, parsed.headers);
    missing = REQUIRED_FIELDS.filter((field) => !selected[field]);

    if (missing.length > 0) {
      built = buildKnowledgeRows({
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

    built = buildKnowledgeRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping: selected,
    });
    displayName = sanitizeFilename(filename);
    status =
      built.rows.length === 0 ? "failed" : built.errors.length > 0 ? "partial" : "ready";

    // Dry-run: return per-row accepted/rejected without persisting
    if (dryRun) {
      const accepted = [];
      const rejected = [];
      
      for (const row of built.rows) {
        if (row.data && row.data.name) {
          accepted.push({
            row: row.rowIndex,
            external_id: row.data.external_id || generateStableExternalId(row.data),
            name: row.data.name,
            project: row.data.project,
            property_type: row.data.property_type,
            availability: canonicalizeAvailability(row.data.availability),
          });
        } else {
          rejected.push({
            row: row.rowIndex,
            reason: "Missing required 'name' field",
          });
        }
      }
      
      // Also include rows rejected by buildKnowledgeRows
      for (const error of built.errors) {
        rejected.push({
          row: error.row,
          reason: error.message || `Missing required field: ${error.field}`,
        });
      }
      
      return {
        dryRun: true,
        accepted,
        rejected,
        columns: parsed.headers,
        mapping: selected,
      };
    }

    fileType = validation.kind;
    const file = await createKnowledgeFile({
      tenantId: resolvedTenant,
      name: displayName,
      originalName: displayName,
      fileType,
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

    // Catalog v1: Sync to units table if catalog fields are present
    const hasCatalogFields = CATALOG_UNIT_FIELDS.some((f) => selected[f]);
    if (hasCatalogFields && !dryRun) {
      // Get or create project for each row
      const projectCache = new Map();
      const externalIds = [];
      
      for (const row of built.rows) {
        const data = row.data;
        const projectName = data.project || "Default Project";
        let projectId = null;
        
        if (projectCache.has(projectName)) {
          projectId = projectCache.get(projectName);
        } else {
          const slug = String(projectName)
            .toLowerCase()
            .replace(/[^a-z0-9\u0600-\u06ff]+/g, "-")
            .replace(/-+/g, "-")
            .replace(/^-|-$/g, "") || "default-project";
          
          let project = await getProjectBySlug(resolvedTenant, slug);
          if (!project) {
            project = await upsertProject({
              tenantId: resolvedTenant,
              name: projectName,
              slug,
              description: `Auto-created from import: ${file.name}`,
            });
          }
          projectId = project.id;
          projectCache.set(projectName, projectId);
        }
        
        // Use stable external_id: source value or deterministic hash from identifying fields
        const externalId = data.external_id || generateStableExternalId(data);
        externalIds.push(externalId);
        
        // Parse maturity_payments if it's a JSON string
        let maturityPayments = [];
        if (data.maturity_payments) {
          try {
            maturityPayments = JSON.parse(data.maturity_payments);
            if (!Array.isArray(maturityPayments)) maturityPayments = [];
          } catch {
            maturityPayments = [];
          }
        }
        
        // Canonicalize availability (Arabic/English → standard enum)
        const availability = canonicalizeAvailability(data.availability);
        
        await upsertUnit({
          tenantId: resolvedTenant,
          projectId,
          externalId,
          name: data.name,
          propertyType: data.property_type,
          purpose: data.purpose,
          areaM2: data.area ? Number(data.area) : null,
          bedrooms: data.bedrooms ? Number(data.bedrooms) : null,
          bathrooms: data.bathrooms ? Number(data.bathrooms) : null,
          finishing: data.finishing,
          price: data.price ? Number(data.price) : null,
          downPaymentPct: data.down_payment_pct ? Number(data.down_payment_pct) : null,
          installmentYears: data.installment_years ? Number(data.installment_years) : null,
          installmentFreq: data.installment_freq,
          maturityPayments,
          availability,
          description: data.description,
        });
      }
      
      // Mark units not in this upload as reserved (flips regardless of prior value)
      if (externalIds.length > 0) {
        await markUnitsNotInListAsReserved(resolvedTenant, externalIds);
      }
      
      // Update knowledge file with sync info
      const contentHash = computeChecksum(buffer);
      await updateKnowledgeFileSyncInfo(resolvedTenant, file.id, {
        lastSyncedAt: new Date().toISOString(),
        contentHash,
      });
    }

    // Refetch file to get updated sync info
    const updatedFile = await getKnowledgeFile(resolvedTenant, file.id);

    return {
      file: updatedFile,
      created: !existing,
      updated: Boolean(existing),
      mappingRequired: false,
      columns: parsed.headers,
      mapping: selected,
      errors: built.errors,
      preview: previewRows(built.rows),
    };
  }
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
 * For PDF files: re-extract, re-chunk, re-embed, replace chunks.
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

  // PDF re-indexing: re-extract, re-chunk, re-embed
  if (file.fileType === "pdf") {
    // Delete old chunks
    await deleteKnowledgeChunks(resolvedTenant, file.id);

    const pdfData = await extractPdfText({ buffer, maxPages: 200 });
    const chunkResult = buildPdfChunks({ pages: pdfData.pages, fileId, tenantId: resolvedTenant });

    if (chunkResult.chunks.length === 0) {
      // No extractable text - update file status to failed
      const updated = await updateKnowledgeFile(resolvedTenant, file.id, {
        status: "failed",
        metadata: { ...file.metadata, totalPages: pdfData.totalPages, truncated: pdfData.truncated, errors: chunkResult.errors },
        errors: chunkResult.errors,
        rowCount: 0,
        errorCount: 0,
        chunksCount: 0,
        embeddingModel: null,
        embeddingDimension: null,
        vectorIndexedAt: null,
      });
      return {
        file: updated,
        reindexed: true,
        columns: [],
        errors: chunkResult.errors,
        preview: [],
        chunksCount: 0,
      };
    }

    // Generate new embeddings
    const texts = chunkResult.chunks.map((c) => c.content);
    let embeddingsResult;
    try {
      embeddingsResult = await embedTexts({ texts });
    } catch (error) {
      if (error.code === "EMBEDDING_FAILED") {
        throw error;
      }
      throw new KnowledgeError("embedding_failed", "فشل في توليد التمثيلات المتجهة.");
    }

    const chunksWithEmbeddings = chunkResult.chunks.map((chunk, i) => ({
      ...chunk,
      embedding: embeddingsResult.embeddings[i],
    }));

    // Store new chunks
    await createKnowledgeChunks(resolvedTenant, file.id, chunksWithEmbeddings);
    await setKnowledgeFileVectorIndexed(resolvedTenant, file.id);

    const updated = await updateKnowledgeFile(resolvedTenant, file.id, {
      metadata: {
        ...file.metadata,
        totalPages: pdfData.totalPages,
        truncated: pdfData.truncated,
        chunksCount: chunksWithEmbeddings.length,
        embeddingModel: embeddingsResult.model,
        embeddingDimension: embeddingsResult.dimension,
      },
      errors: chunkResult.errors,
      rowCount: 0,
      errorCount: chunkResult.errors.length,
      status: "ready",
      chunksCount: chunksWithEmbeddings.length,
      embeddingModel: embeddingsResult.model,
      embeddingDimension: embeddingsResult.dimension,
    });

    return {
      file: updated,
      reindexed: true,
      columns: [],
      errors: chunkResult.errors,
      preview: previewRows(chunksWithEmbeddings.map((c) => ({ data: { content: c.content } }))),
      chunksCount: chunksWithEmbeddings.length,
    };
  }

  // Excel/CSV re-indexing (existing logic)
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
 * Read a small preview of the rows/chunks of one file.
 *
 * @param {{tenantId?: string, fileId: string, limit?: number}} input
 * @returns {Promise<{file: object, rows: object[], total: number}>}
 */
export async function previewKnowledgeFile({ tenantId, fileId, limit = 10 } = {}) {
  const resolvedTenant = resolveTenant(tenantId);
  const file = await getKnowledgeFileForTenant(resolvedTenant, fileId);

  if (file.fileType === "pdf") {
    const { rows, total } = await getKnowledgeChunks(resolvedTenant, file.id, {
      limit: normalizeLimit(limit, 10, 50),
      offset: 0,
    });
    return { file, rows: rows.map((row) => ({ content: row.content, chunkIndex: row.chunkIndex, tokens: row.tokens, pageNumber: row.pageNumber })), total };
  }

  const { rows, total } = await getKnowledgeRows(resolvedTenant, file.id, {
    limit: normalizeLimit(limit, 10, 50),
    offset: 0,
  });
  return { file, rows: rows.map((row) => row.data), total };
}

const RRF_K = 60;

/**
 * Search a tenant's rows with hybrid keyword + vector search.
 * Uses Reciprocal Rank Fusion (RRF) to merge results.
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

  const searchLimit = normalizeLimit(limit, 5, 20);

  // 1. Keyword search (existing)
  const keywordRows = await searchKnowledgeRows(resolvedTenant, {
    terms,
    limit: searchLimit * 3, // Get more for RRF
  });

  // Fetch file info for keyword rows
  const keywordFileIds = [...new Set(keywordRows.map((r) => r.fileId))];
  const keywordFilesMap = new Map();
  for (const fileId of keywordFileIds) {
    const file = await getKnowledgeFile(resolvedTenant, fileId);
    if (file) keywordFilesMap.set(fileId, file);
  }

  // 2. Vector search (for PDF chunks)
  let vectorChunks = [];
  try {
    const queryEmbedding = await embedText(query);
    if (queryEmbedding && queryEmbedding.length > 0) {
      vectorChunks = await searchKnowledgeChunks(resolvedTenant, {
        embedding: queryEmbedding,
        limit: searchLimit * 3,
      });
    }
  } catch {
    // Vector search failed, continue with keyword only
  }

  // Fetch file info for vector chunks
  const vectorFileIds = [...new Set(vectorChunks.map((c) => c.fileId))];
  const vectorFilesMap = new Map();
  for (const fileId of vectorFileIds) {
    const file = await getKnowledgeFile(resolvedTenant, fileId);
    if (file) vectorFilesMap.set(fileId, file);
  }

  // 3. RRF merge
  const rrfScores = new Map();

  // Add keyword results
  keywordRows.forEach((row, rank) => {
    const key = `row:${row.id}`;
    const score = 1 / (RRF_K + rank + 1);
    rrfScores.set(key, (rrfScores.get(key) || 0) + score);
  });

  // Add vector results
  vectorChunks.forEach((chunk, rank) => {
    const key = `chunk:${chunk.id}`;
    const score = 1 / (RRF_K + rank + 1);
    rrfScores.set(key, (rrfScores.get(key) || 0) + score);
  });

  // Sort by RRF score descending
  const sortedKeys = [...rrfScores.entries()].sort((a, b) => b[1] - a[1]);

  // Build results from top keys
  const topKeys = sortedKeys.slice(0, searchLimit);
  const results = [];
  const fileIdsSet = new Set();

  for (const [key, score] of topKeys) {
    const [type, id] = key.split(":");
    if (type === "row") {
      const row = keywordRows.find((r) => r.id === id);
      if (row) {
        const file = keywordFilesMap.get(row.fileId);
        results.push({
          type: "row",
          tenantId: resolvedTenant,
          fileId: row.fileId,
          fileName: file?.name || "",
          score,
          data: row.data,
          searchText: row.searchText,
        });
        fileIdsSet.add(row.fileId);
      }
    } else if (type === "chunk") {
      const chunk = vectorChunks.find((c) => c.id === id);
      if (chunk) {
        const file = vectorFilesMap.get(chunk.fileId);
        results.push({
          type: "chunk",
          tenantId: resolvedTenant,
          fileId: chunk.fileId,
          fileName: file?.name || "",
          score,
          content: chunk.content,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber,
        });
        fileIdsSet.add(chunk.fileId);
      }
    }
  }

  // Build files array from the maps we already fetched
  const fileIds = [...fileIdsSet];
  const files = [];
  for (const fileId of fileIds) {
    const file = keywordFilesMap.get(fileId) || vectorFilesMap.get(fileId);
    if (file) {
      files.push({
        id: file.id,
        name: file.name,
        fileType: file.fileType,
        updatedAt: file.updatedAt,
      });
    }
  }

  return {
    results,
    files,
    matched: results.length > 0,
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

// ---- Manual Q&A file (client portal) ----------------------------------------
//
// Manually added Q&A entries live in one synthetic, clearly labelled file per
// tenant (knowledge_rows.file_id is NOT NULL with CASCADE delete, so manual
// rows need a file to attach to). The file is created lazily on first use,
// identified by a checksum derived from the tenant id, and protected from
// deletion in every path (portal + admin routers check isManualKnowledgeFile).

export const MANUAL_KNOWLEDGE_SOURCE = "manual";
export const MANUAL_KNOWLEDGE_FILE_NAME = "أسئلة وأجوبة يدوية";

/**
 * Whether a knowledge file is the tenant's synthetic manual Q&A file. The
 * delete paths in both the portal and the admin router refuse it.
 *
 * @param {object|null} file
 * @returns {boolean}
 */
export function isManualKnowledgeFile(file) {
  return Boolean(
    file && typeof file === "object" && file.metadata && file.metadata.source === MANUAL_KNOWLEDGE_SOURCE,
  );
}

/**
 * Deterministic checksum for a tenant's manual file. Deriving it from the
 * tenant id (sha256) keeps the UNIQUE (tenant_id, checksum) index satisfied
 * across re-runs and makes a collision with a real upload a sha256 preimage
 * event, so the manual file can never be confused with imported data.
 *
 * @param {string} tenantId
 * @returns {string}
 */
function manualKnowledgeChecksum(tenantId) {
  return computeChecksum(Buffer.from(`knowledge-manual-qa:${tenantId}`, "utf8"));
}

/**
 * Get (creating it on first use) the tenant's manual Q&A file. Idempotent:
 * repeated calls return the same row, and createKnowledgeFile's upsert on
 * (tenant_id, checksum) makes even concurrent callers converge on one file.
 *
 * @param {string} tenantId
 * @returns {Promise<object>} the stored file row
 */
export async function ensureManualKnowledgeFile(tenantId) {
  const resolved = resolveTenant(tenantId);
  const checksum = manualKnowledgeChecksum(resolved);
  const existing = await getKnowledgeFileByChecksum(resolved, checksum);
  if (existing && isManualKnowledgeFile(existing)) {
    return existing;
  }
  return createKnowledgeFile({
    tenantId: resolved,
    name: MANUAL_KNOWLEDGE_FILE_NAME,
    originalName: MANUAL_KNOWLEDGE_FILE_NAME,
    fileType: "manual",
    mimeType: null,
    sizeBytes: 0,
    rowCount: 0,
    errorCount: 0,
    columns: [],
    mapping: {},
    metadata: { name: MANUAL_KNOWLEDGE_FILE_NAME, source: MANUAL_KNOWLEDGE_SOURCE },
    errors: [],
    checksum,
    status: "ready",
  });
}

function manualQaQuestionKey(question) {
  return normalizeArabicText(question);
}

// Mirrors lib/knowledge/parse.js buildKnowledgeRows: the searchable text of a
// row is the normalized concatenation of its values.
function knowledgeRowSearchText(data) {
  return normalizeArabicText(Object.values(data).join(" "));
}

/**
 * Create or update one manual Q&A row inside the tenant's manual file. A
 * question that matches an existing row (after Arabic/whitespace
 * normalization) updates that row's answer in place; otherwise the row is
 * appended. The file's rowCount is kept in sync.
 *
 * Note: replaceKnowledgeRows regenerates row ids in both backends, so the
 * returned row carries its post-write id — callers must not cache older ids
 * across manual-file writes.
 *
 * @param {{tenantId: string, question: string, answer: string}} input
 * @returns {Promise<{file: object, row: object|null, created: boolean}>}
 */
export async function upsertManualKnowledgeRow({ tenantId, question, answer } = {}) {
  const resolved = resolveTenant(tenantId);
  const file = await ensureManualKnowledgeFile(resolved);
  const { rows } = await getKnowledgeRows(resolved, file.id, { limit: MAX_ROWS });
  const key = manualQaQuestionKey(question);
  const existingIndex = rows.findIndex((row) => manualQaQuestionKey(row.data?.question) === key);
  const entries = rows.map((row) => ({ ...row.data }));
  let created;
  if (existingIndex >= 0) {
    entries[existingIndex] = { ...entries[existingIndex], question, answer };
    created = false;
  } else {
    entries.push({ question, answer });
    created = true;
  }
  const next = entries.map((data, index) => ({
    rowIndex: index + 1,
    data,
    searchText: knowledgeRowSearchText(data),
  }));
  await replaceKnowledgeRows(resolved, file.id, next);
  await updateKnowledgeFile(resolved, file.id, { rowCount: next.length });
  const { rows: stored } = await getKnowledgeRows(resolved, file.id, { limit: MAX_ROWS });
  const rowIndex = created ? next.length : existingIndex + 1;
  const row = stored.find((candidate) => candidate.rowIndex === rowIndex) || null;
  return { file, row, created };
}

/**
 * List the session tenant's knowledge rows across all of its files, newest
 * file first, capped at `limit` rows in total.
 *
 * @param {string} tenantId
 * @param {{limit?: number}} [options]
 * @returns {Promise<object[]>}
 */
export async function listKnowledgeRowsForTenant(tenantId, { limit = 500 } = {}) {
  const resolved = resolveTenant(tenantId);
  const files = await listKnowledgeFiles(resolved);
  const rows = [];
  for (const file of files) {
    const remaining = limit - rows.length;
    if (remaining <= 0) break;
    const page = await getKnowledgeRows(resolved, file.id, { limit: remaining, offset: 0 });
    rows.push(...page.rows);
  }
  return rows;
}

/**
 * Edit the answer of one knowledge row of the tenant, addressed by its id.
 * The row is searched across the tenant's files; another tenant's row (or a
 * missing id) resolves to null so callers answer 404 without revealing
 * whether the row exists somewhere else. The searchable text is rebuilt from
 * the edited values, exactly like the import pipeline does.
 *
 * @param {{tenantId: string, rowId: string, answer: string}} input
 * @returns {Promise<object|null>} the updated row (post-write id), or null
 */
export async function updateKnowledgeRowAnswer({ tenantId, rowId, answer } = {}) {
  const resolved = resolveTenant(tenantId);
  const wanted = String(rowId ?? "");
  if (!wanted) return null;
  const files = await listKnowledgeFiles(resolved);
  for (const file of files) {
    const { rows } = await getKnowledgeRows(resolved, file.id, { limit: MAX_ROWS });
    const target = rows.find((row) => row.id === wanted);
    if (!target) continue;
    const next = rows.map((row) => {
      if (row.id !== wanted) {
        return { rowIndex: row.rowIndex, data: row.data, searchText: row.searchText };
      }
      const data = { ...row.data, answer };
      return { rowIndex: row.rowIndex, data, searchText: knowledgeRowSearchText(data) };
    });
    await replaceKnowledgeRows(resolved, file.id, next);
    const { rows: stored } = await getKnowledgeRows(resolved, file.id, { limit: MAX_ROWS });
    return stored.find((candidate) => candidate.rowIndex === target.rowIndex) || null;
  }
  return null;
}
