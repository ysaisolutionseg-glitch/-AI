// Tenant-scoped analytics overview for the client portal.
//
// tenantId comes from the portal session only (req.portalUser, attached by
// requireTenantUser) — a tenantId supplied through the query string is
// ignored by design. The response mirrors the admin /api/analytics/overview
// shape exactly, built from the same report helpers, so the portal UI can
// render the tenant's own numbers with the admin components' contracts.

import { getLeadsForAnalytics } from "../../lib/db-service.js";
import { buildAnalyticsOverview } from "../../lib/analytics-report.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * GET /api/portal/analytics?days=&from=&to=
 *
 * The session tenant's analytics overview: `{ ...overview, range }` with the
 * same keys the admin overview returns (totals, byStatus, byClassification,
 * bySource, byDay, funnel, topLocations). `days` clamps 1..365 (default 30)
 * and `from`/`to` behave identically to the admin analyticsRange.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalAnalyticsHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const query = req.query || {};

  // Identical clamping to the admin analyticsRange (src/server.js).
  const days = Math.min(Math.max(Number(query.days) || 30, 1), 365);
  const from =
    query.from ||
    new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  const to = query.to ? String(query.to) : undefined;

  const rows = await getLeadsForAnalytics({ tenantId, from, to });
  const overview = buildAnalyticsOverview(rows, { days });
  return res.json({ ...overview, range: { days, from: String(from), to: to || null } });
}
