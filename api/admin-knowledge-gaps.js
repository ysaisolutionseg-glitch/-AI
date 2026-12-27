// Admin knowledge-gap APIs (Task 10, design §5.7).
//
// GET /api/admin/knowledge-gaps lists gaps — across tenants by default, one
// tenant via ?tenantId= — together with the dashboard summary
// (summarizeKnowledgeGaps: tenant-scoped when tenantId is given, cross-tenant
// when omitted — Task 10 controller ruling). POST /api/admin/knowledge-gaps/:id/close
// answers ANY tenant's gap: admin is not tenant-bound, the tenantId comes
// from the gap row itself, and the close writes the answer into that tenant's
// manual Q&A file (closeKnowledgeGapWithAnswer). Both routes mount behind
// leadsRateLimit + requireAdmin (+ auditAdmin("knowledge-gap.close") on the
// close) in src/server.js. All data access goes through lib/db-service.js —
// never through query()/SQL directly.

import { listKnowledgeGaps, summarizeKnowledgeGaps } from "../lib/db-service.js";
import { closeKnowledgeGapWithAnswer } from "../lib/knowledge/gaps.js";

const GAP_NOT_FOUND_MESSAGE = "السؤال ده مش موجود.";
const INTERNAL_ERROR = {
  error: { code: "INTERNAL_ERROR", message: "تعذّر تنفيذ الطلب — حاول مرة أخرى" },
};

/**
 * Resolve one gap by id across all tenants. Admin is not tenant-bound and the
 * data layer's only cross-tenant reader is listKnowledgeGaps, so the lookup
 * pages through it (the 500-row clamp per page) until the id is found or the
 * listing is exhausted.
 *
 * @param {string} gapId
 * @returns {Promise<object|null>}
 */
async function findGapById(gapId) {
  if (!gapId) return null;
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await listKnowledgeGaps({ limit: pageSize, offset });
    if (page.length === 0) return null;
    const found = page.find((gap) => gap.id === gapId);
    if (found) return found;
    if (page.length < pageSize) return null;
  }
}

/**
 * GET /api/admin/knowledge-gaps?tenantId=&status=&from=&to=&limit=
 * → { gaps, summary }
 *
 * `summary` is summarizeKnowledgeGaps with the given tenantId — or computed
 * across all tenants when tenantId is omitted. Filters pass through to the
 * data layer (status exact match, from/to inclusive on created_at, limit
 * clamped 1..500 there).
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function adminKnowledgeGapsListHandler(req, res) {
  try {
    const tenantId = String(req.query?.tenantId ?? "").trim() || undefined;
    const status = String(req.query?.status ?? "").trim() || undefined;
    const from = String(req.query?.from ?? "").trim() || undefined;
    const to = String(req.query?.to ?? "").trim() || undefined;
    const limit = req.query?.limit;
    const [gaps, summary] = await Promise.all([
      listKnowledgeGaps({ tenantId, status, from, to, limit }),
      summarizeKnowledgeGaps({ tenantId, from, to }),
    ]);
    return res.json({ gaps, summary });
  } catch {
    return res.status(500).json(INTERNAL_ERROR);
  }
}

/**
 * POST /api/admin/knowledge-gaps/:id/close  { answer }
 * → 200 { gap } (the closed gap), audited "knowledge-gap.close".
 *
 * The tenantId comes from the gap row — admin closes across tenants. An
 * unknown id answers 404 GAP_NOT_FOUND; a non-empty answer is required.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function adminKnowledgeGapCloseHandler(req, res) {
  try {
    const gapId = String(req.params?.id ?? "").trim();
    const answer = typeof req.body?.answer === "string" ? req.body.answer.trim() : "";
    if (!answer) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["answer"] } });
    }
    const gap = await findGapById(gapId);
    if (!gap) {
      return res.status(404).json({ error: { code: "GAP_NOT_FOUND", message: GAP_NOT_FOUND_MESSAGE } });
    }
    const closed = await closeKnowledgeGapWithAnswer({
      tenantId: gap.tenantId,
      gapId: gap.id,
      answer,
      answeredBy: "admin",
    });
    if (!closed) {
      // Lost a race with a concurrent delete between lookup and close.
      return res.status(404).json({ error: { code: "GAP_NOT_FOUND", message: GAP_NOT_FOUND_MESSAGE } });
    }
    return res.json({ gap: closed });
  } catch {
    return res.status(500).json(INTERNAL_ERROR);
  }
}