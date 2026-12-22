// Tenant-scoped leads + conversation transcripts for the client portal.
//
// Every handler derives tenantId from the portal session (req.portalUser,
// attached by requireTenantUser) — a tenantId supplied through the query
// string is ignored by design. Reads that cross the tenant line answer
// exactly like missing rows, so the API never reveals that a lead exists
// somewhere else.

import { getLeads, getLead, getConversations } from "../../lib/db-service.js";
import { statusVariants } from "../../lib/lead-status.js";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

// The minScore/source filters are not part of the data-layer query, so the
// list fetches the session tenant's leads once — up to the stores' 500-row
// cap — and filters/paginates from that set. This mirrors the admin leads
// endpoint, which also filters in memory after a tenant-scoped fetch.
const FETCH_LIMIT = 500;

function parsePage(raw) {
  const page = Math.floor(Number(raw));
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

function parsePageSize(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_PAGE_SIZE;
  }
  const size = Math.floor(Number(raw));
  if (!Number.isFinite(size)) return DEFAULT_PAGE_SIZE;
  return Math.min(Math.max(size, 1), MAX_PAGE_SIZE);
}

/**
 * GET /api/portal/leads?status=&minScore=&source=&page=&pageSize=
 *
 * Lists the session tenant's leads, newest first, with in-memory filters and
 * pagination. Response: `{ leads, total, page, pageSize }` where `total` is
 * the number of leads matching the filters (before pagination).
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalLeadsListHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const { status, minScore, source } = req.query || {};

  const { leads } = await getLeads({ tenantId, limit: FETCH_LIMIT });

  let filtered = leads;
  // Defense in depth: the store already filters by tenantId, but the
  // response must never leak another tenant's leads (legacy rows included).
  filtered = filtered.filter((lead) => String(lead?.tenantId ?? "") === tenantId);

  if (status) {
    // Mirrors lib/handoff.js: a "status" value may name a lifecycle status
    // (contacted, qualified, ...) or a heat classification (Hot, Warm, Cold).
    const wanted = String(status).trim().toLowerCase();
    const variants = statusVariants(status).map((value) => String(value).toLowerCase());
    filtered = filtered.filter((lead) => {
      const leadStatus = String(lead?.Status || "").toLowerCase();
      const classification = String(lead?.Classification || "").toLowerCase();
      return variants.includes(leadStatus) || classification === wanted;
    });
  }

  const hasMinScore =
    minScore !== undefined && minScore !== null && String(minScore).trim() !== "";
  const min = Number(minScore);
  if (hasMinScore && Number.isFinite(min)) {
    filtered = filtered.filter((lead) => Number(lead?.Score ?? 0) >= min);
  }

  if (source) {
    const wanted = String(source).trim().toLowerCase();
    filtered = filtered.filter((lead) => String(lead?.Source || "").toLowerCase() === wanted);
  }

  const page = parsePage(req.query?.page);
  const pageSize = parsePageSize(req.query?.pageSize);
  const start = (page - 1) * pageSize;

  return res.json({
    leads: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
  });
}

/**
 * GET /api/portal/leads/:id
 *
 * One lead of the session tenant with its full conversation transcript,
 * oldest message first. Missing leads and leads of other tenants share the
 * same 404 — the response never distinguishes them.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalLeadDetailHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const leadId = String(req.params.id || "").trim();

  const { lead } = leadId ? await getLead(leadId) : { lead: null };
  if (!lead || String(lead.tenantId ?? "") !== tenantId) {
    return res.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "الطلب مش موجود" } });
  }

  const { conversations } = await getConversations(leadId);
  // Defense in depth: transcripts are keyed by lead id, but a row that ever
  // carries another tenant's id must never leave the handler.
  const scoped = conversations.filter(
    (conversation) => String(conversation?.tenantId ?? "") === tenantId,
  );

  return res.json({ lead, conversations: scoped });
}