// Tenant-scoped knowledge manager for the client portal.
//
// Every handler derives tenantId from the portal session (req.portalUser,
// attached by requireTenantUser) — a tenantId supplied through the query
// string or body is ignored by design. Uploads reuse the admin import
// pipeline (the parsing/mapping helpers exported by api/knowledge.js and the
// service functions in lib/knowledge/service.js); reads and deletes that
// cross the tenant line answer exactly like missing rows, so the API never
// reveals that a file exists somewhere else.
//
// Manually added Q&A entries live in the tenant's synthetic manual file
// (ensureManualKnowledgeFile), which is protected from deletion here and in
// the admin delete path.

import express from "express";
import { KnowledgeError, sanitizeFilename } from "../../lib/knowledge/parse.js";
import { parseMapping, parseUpload, sendError } from "../knowledge.js";
import {
  deleteKnowledgeFileForTenant,
  getKnowledgeFileForTenant,
  importKnowledgeFile,
  isManualKnowledgeFile,
  listKnowledgeFilesForTenant,
  listKnowledgeRowsForTenant,
  updateKnowledgeRowAnswer,
  upsertManualKnowledgeRow,
} from "../../lib/knowledge/service.js";

// Manual Q&A input limits — the portal editor, not the catalogue upload.
const MAX_QUESTION_LENGTH = 1000;
const MAX_ANSWER_LENGTH = 10000;

const MANUAL_FILE_PROTECTED_MESSAGE = "ملف الأسئلة اليدوية محمي ومينفعش يتحذف.";
const ROW_NOT_FOUND_MESSAGE = "السطر ده مش موجود.";

export const portalKnowledgeRouter = express.Router();

/**
 * GET /api/portal/knowledge
 *
 * The session tenant's knowledge files and their rows. Response:
 * `{ files, rows }` — consumed verbatim by the portal UI (Task 7).
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalKnowledgeRouter.get("/", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const files = await listKnowledgeFilesForTenant(tenantId);
    const rows = await listKnowledgeRowsForTenant(tenantId);
    return res.json({ files, rows });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

/**
 * POST /api/portal/knowledge/upload
 *
 * Multipart CSV/Excel upload for the session tenant — the same pipeline as
 * the admin import: `dryRun=true` first (returns the per-row
 * `{accepted, rejected}` contract without persisting), then confirm without
 * the flag to store the file and its rows.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalKnowledgeRouter.post("/upload", parseUpload, async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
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

/**
 * DELETE /api/portal/knowledge/files/:fileId
 *
 * Deletes one of the session tenant's knowledge files. The synthetic manual
 * Q&A file is never deletable: 409 MANUAL_FILE_PROTECTED. Another tenant's
 * file answers 404 like a missing one.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalKnowledgeRouter.delete("/files/:fileId", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const fileId = String(req.params?.fileId ?? "").trim();
    // Reading through the tenant-scoped getter first keeps another tenant's
    // file indistinguishable from a missing one, and gives the manual-file
    // check a row to inspect.
    const file = await getKnowledgeFileForTenant(tenantId, fileId);
    if (isManualKnowledgeFile(file)) {
      return res.status(409).json({
        error: { code: "MANUAL_FILE_PROTECTED", message: MANUAL_FILE_PROTECTED_MESSAGE },
      });
    }
    const result = await deleteKnowledgeFileForTenant(tenantId, fileId);
    return res.json(result);
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

/**
 * POST /api/portal/knowledge/qa  { question, answer }
 *
 * Creates or updates a Q&A row inside the tenant's manual file (a repeated
 * question updates the existing row's answer). Answers 201 when the row was
 * created, 200 when it was updated.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalKnowledgeRouter.post("/qa", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    const answer = typeof req.body?.answer === "string" ? req.body.answer.trim() : "";
    const missing = [];
    if (!question) missing.push("question");
    if (!answer) missing.push("answer");
    if (missing.length > 0) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing } });
    }
    const invalid = [];
    if (question.length > MAX_QUESTION_LENGTH) invalid.push("question");
    if (answer.length > MAX_ANSWER_LENGTH) invalid.push("answer");
    if (invalid.length > 0) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", invalid } });
    }
    const { row, created } = await upsertManualKnowledgeRow({ tenantId, question, answer });
    return res.status(created ? 201 : 200).json({ row, created });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});

/**
 * PATCH /api/portal/knowledge/rows/:rowId  { answer }
 *
 * Edits the answer of one of the session tenant's knowledge rows (normally a
 * manual Q&A row). Another tenant's row — or a missing id — answers 404
 * ROW_NOT_FOUND with no distinction between the two cases.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalKnowledgeRouter.patch("/rows/:rowId", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const rowId = String(req.params?.rowId ?? "").trim();
    const answer = typeof req.body?.answer === "string" ? req.body.answer.trim() : "";
    if (!answer) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["answer"] } });
    }
    if (answer.length > MAX_ANSWER_LENGTH) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", invalid: ["answer"] } });
    }
    const row = await updateKnowledgeRowAnswer({ tenantId, rowId, answer });
    if (!row) {
      return res.status(404).json({ error: { code: "ROW_NOT_FOUND", message: ROW_NOT_FOUND_MESSAGE } });
    }
    return res.json({ row });
  } catch (error) {
    if (sendError(res, error)) return undefined;
    return next(error);
  }
});