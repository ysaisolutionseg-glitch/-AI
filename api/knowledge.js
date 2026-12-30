// Knowledge base management API.
//
// Upload and file CRUD for tenant Excel/CSV catalogues. Every route is admin
// only and resolves the tenant from the query or body, defaulting to the demo
// tenant. The uploaded buffer stays in memory until it is parsed and stored.

import express from "express";
import multer from "multer";
import { getTenantById } from "../lib/db-service.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
// MAX_UPLOAD_BYTES is imported from lib/knowledge/parse.js — the single
// source of truth (4 MiB default, env-overridable via MAX_UPLOAD_BYTES with a
// safe fallback). Multer enforces it before the handler runs (Vercel's body
// limit is ~4.5 MiB); parse.js validateUpload enforces the same cap for the
// portal path with the matching Arabic message. The two enforcement points
// cannot drift because they share one constant.
import { KnowledgeError, sanitizeFilename, MAX_UPLOAD_BYTES } from "../lib/knowledge/parse.js";
import {
  deleteKnowledgeFileForTenant,
  getKnowledgeFileForTenant,
  importKnowledgeFile,
  isManualKnowledgeFile,
  listKnowledgeFilesForTenant,
  previewKnowledgeFile,
  reindexKnowledgeFile,
} from "../lib/knowledge/service.js";

// STATUS_BY_CODE and sendError are shared with the portal knowledge router
// (api/portal/knowledge.js) so both surfaces answer knowledge errors with the
// same codes and statuses.
export const STATUS_BY_CODE = {
  empty_file: 400,
  file_required: 400,
  invalid_mapping: 400,
  too_large: 413,
  unsupported_type: 415,
  invalid_content: 422,
  macro_not_allowed: 422,
  mapping_required: 422,
  not_found: 404,
  missing_source: 409,
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 },
});

export function sendError(res, error) {
  const status = STATUS_BY_CODE[error?.code];
  if (!status) return false;
  const body = {
    error: { code: error.code.toUpperCase(), message: error.message },
  };
  if (error.details && typeof error.details === "object") {
    Object.assign(body, error.details);
  }
  res.status(status).json(body);
  return true;
}

export function parseMapping(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed;
  } catch {
    throw new KnowledgeError("invalid_mapping", "صيغة ربط الأعمدة غير صحيحة.");
  }
}

async function resolveTenantId(req, res) {
  const raw = req.query?.tenantId ?? req.body?.tenantId;
  const tenantId = String(raw ?? "").trim() || DEFAULT_TENANT_ID;
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    res.status(404).json({
      error: { code: "TENANT_NOT_FOUND", message: "العميل مش موجود." },
    });
    return null;
  }
  return tenantId;
}

function fileIdFrom(req) {
  return String(req.params?.id ?? "").trim();
}

export function parseUpload(req, res, next) {
  upload.single("file")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        const maxMb = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
        return res.status(413).json({
          error: {
            code: "TOO_LARGE",
            message: `الملف أكبر من الحد المسموح (${maxMb} ميجا) — قسّمه أو ارفعه لاحقًا من نظام التخزين`,
          },
        });
      }
      return res.status(400).json({
        error: { code: "INVALID_UPLOAD", message: "تعذر استقبال الملف." },
      });
    }
    return next(error);
  });
}

export const knowledgeRouter = express.Router();

knowledgeRouter.post("/upload", parseUpload, async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
      throw new KnowledgeError("file_required", "لازم ترفع ملف .xlsx أو .csv.");
    }
    const mapping = parseMapping(req.body?.mapping);
    const dryRun = req.body?.dryRun === "true" || req.body?.dryRun === true || req.query?.dryRun === "true";
    const result = await importKnowledgeFile({
      tenantId,
      buffer: req.file.buffer,
      filename: sanitizeFilename(req.file.originalname || "upload"),
      mimetype: req.file.mimetype,
      mapping,
      dryRun,
    });

    if (result.dryRun) {
      return res.json({
        dryRun: true,
        accepted: result.accepted,
        rejected: result.rejected,
        columns: result.columns,
        mapping: result.mapping,
      });
    }

    if (result.mappingRequired) {
      return res.status(422).json({
        error: {
          code: "MAPPING_REQUIRED",
          message: "مش قادرين نحدد عمود الاسم تلقائياً. حدد الأعمدة يدوياً.",
        },
        mappingRequired: true,
        columns: result.columns,
        mapping: result.mapping,
        missing: result.missing,
        errors: result.errors,
      });
    }

    return res.status(result.created ? 201 : 200).json({
      file: result.file,
      created: result.created,
      updated: result.updated,
      columns: result.columns,
      mapping: result.mapping,
      errors: result.errors,
      preview: result.preview,
    });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

knowledgeRouter.get("/files", async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    const files = await listKnowledgeFilesForTenant(tenantId);
    return res.json({ files });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

knowledgeRouter.get("/files/:id", async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    const file = await getKnowledgeFileForTenant(tenantId, fileIdFrom(req));
    return res.json({ file });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

knowledgeRouter.get("/files/:id/preview", async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    const result = await previewKnowledgeFile({
      tenantId,
      fileId: fileIdFrom(req),
      limit: req.query?.limit,
    });
    return res.json(result);
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

knowledgeRouter.delete("/files/:id", async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    const fileId = fileIdFrom(req);
    // The synthetic manual Q&A file is protected from deletion in every path
    // (milestone-1 plan ruling): the admin surface refuses it just like the
    // portal route does. Reading through the tenant-scoped getter first keeps
    // a missing/foreign file answering 404 exactly as before.
    const file = await getKnowledgeFileForTenant(tenantId, fileId);
    if (isManualKnowledgeFile(file)) {
      return res.status(409).json({
        error: {
          code: "MANUAL_FILE_PROTECTED",
          message: "ملف الأسئلة اليدوية محمي ومينفعش يتحذف.",
        },
      });
    }
    const result = await deleteKnowledgeFileForTenant(tenantId, fileId);
    return res.json(result);
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

knowledgeRouter.post("/files/:id/reindex", async (req, res, next) => {
  try {
    const tenantId = await resolveTenantId(req, res);
    if (!tenantId) return undefined;
    const mapping = parseMapping(req.body?.mapping);
    const result = await reindexKnowledgeFile({
      tenantId,
      fileId: fileIdFrom(req),
      mapping,
    });
    return res.json(result);
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});
