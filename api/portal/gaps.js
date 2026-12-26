// Tenant-scoped knowledge-gap manager for the client portal (Task 10).
//
// Every handler derives tenantId from the portal session (req.portalUser,
// attached by requireTenantUser) — a tenantId supplied through the query
// string or body is ignored by design. Another tenant's gap id answers 404
// exactly like a missing one (Review Focus #5): the close flows through
// closeKnowledgeGapWithAnswer, which loads the gap tenant-bound first, so a
// crafted id never reads or answers across the tenant line.

import express from "express";
import { listKnowledgeGaps, summarizeKnowledgeGaps } from "../../lib/db-service.js";
import { closeKnowledgeGapWithAnswer } from "../../lib/knowledge/gaps.js";

const GAP_NOT_FOUND_MESSAGE = "السؤال ده مش موجود.";

export const portalGapsRouter = express.Router();

/**
 * GET /api/portal/knowledge/gaps
 *
 * The session tenant's gaps (newest first) plus its dashboard summary.
 * Response: `{ gaps, summary }` — consumed by the portal UI (Task 11).
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalGapsRouter.get("/", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const [gaps, summary] = await Promise.all([
      listKnowledgeGaps({ tenantId }),
      summarizeKnowledgeGaps({ tenantId }),
    ]);
    return res.json({ gaps, summary });
  } catch (error) {
    return next(error);
  }
});

/**
 * POST /api/portal/knowledge/gaps/:id/close  { answer }
 *
 * Answers the session tenant's gap: the answer is written into the tenant's
 * manual Q&A file first, then the gap is closed. Another tenant's gap id —
 * or a missing one — answers 404 GAP_NOT_FOUND with no distinction between
 * the two cases. A non-empty answer is required.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalGapsRouter.post("/:id/close", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const gapId = String(req.params?.id ?? "").trim();
    const answer = typeof req.body?.answer === "string" ? req.body.answer.trim() : "";
    if (!answer) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["answer"] } });
    }
    const closed = await closeKnowledgeGapWithAnswer({
      tenantId,
      gapId,
      answer,
      answeredBy: req.portalUser?.email ?? null,
    });
    if (!closed) {
      return res.status(404).json({ error: { code: "GAP_NOT_FOUND", message: GAP_NOT_FOUND_MESSAGE } });
    }
    return res.json({ gap: closed });
  } catch (error) {
    return next(error);
  }
});