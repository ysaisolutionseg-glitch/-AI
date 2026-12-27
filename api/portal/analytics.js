// Tenant-scoped analytics overview + learning-loop value snapshot for the
// client portal (Task 11, spec §5.7).
//
// tenantId comes from the portal session only (req.portalUser, attached by
// requireTenantUser) — a tenantId supplied through the query string is
// ignored by design. The analytics response mirrors the admin
// /api/analytics/overview shape exactly, built from the same report helpers,
// so the portal UI can render the tenant's own numbers with the admin
// components' contracts. The value snapshot (gaps + hot leads + instantly
// answered share) is the portal's honest learning-loop scoreboard.

import {
  getLeads,
  getLeadsForAnalytics,
  listLLMUsageInRange,
  summarizeKnowledgeGaps,
} from "../../lib/db-service.js";
import { buildAnalyticsOverview } from "../../lib/analytics-report.js";
import { classifyScore } from "../../lib/scoring.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const INTERNAL_ERROR = {
  error: { code: "INTERNAL_ERROR", message: "تعذّر تنفيذ الطلب — حاول مرة أخرى" },
};

function currentMonthKey() {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Inclusive [from, to] date strings of a `YYYY-MM` month — identical to the
 * admin usage handler (api/admin-usage.js): the last day comes from Date.UTC
 * day-0 arithmetic (monthNumber is 1-based, so day 0 of the following month
 * is the last day of this one), never from local Date parsing.
 *
 * @param {string} monthKey validated `YYYY-MM`
 * @returns {{from: string, to: string}}
 */
function monthBounds(monthKey) {
  const [yearRaw, monthRaw] = monthKey.split("-");
  const year = Number(yearRaw);
  const monthNumber = Number(monthRaw);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from: `${monthKey}-01`, to: `${monthKey}-${String(lastDay).padStart(2, "0")}` };
}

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

/**
 * GET /api/portal/value-snapshot?month=YYYY-MM
 *
 * The session tenant's learning-loop value snapshot for one UTC month:
 * `{ month, answeredInstantlyPct, gapsOpened, gapsClosed, hotLeads }`.
 *
 * - gapsOpened/gapsClosed come from summarizeKnowledgeGaps over the month
 *   bounds (the same monthBounds arithmetic as the admin usage handler);
 * - hotLeads counts the tenant's leads whose stored timestamp's first 10
 *   characters fall inside the month and whose score classifies as Hot;
 * - answeredInstantlyPct is the honest share of the tenant's in-month LLM
 *   messages that did not become a knowledge gap: 100 when the tenant sent
 *   no messages that month, else
 *   max(0, round(100 * (1 - gapsOpened / messages))).
 *
 * tenantId comes from the portal session only (req.portalUser) — a tenantId
 * supplied through the query string is ignored by design, exactly like the
 * analytics handler above. Month validation is identical to the admin usage
 * handler: default = current month, anything else answering
 * 400 VALIDATION_FAILED invalid: ["month"].
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalValueSnapshotHandler(req, res) {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const rawMonth = req.query?.month;
    let monthKey = currentMonthKey();
    if (rawMonth !== undefined && rawMonth !== null) {
      const candidate = Array.isArray(rawMonth) ? String(rawMonth[0] ?? "") : String(rawMonth);
      if (!MONTH_PATTERN.test(candidate)) {
        return res.status(400).json({ error: { code: "VALIDATION_FAILED", invalid: ["month"] } });
      }
      monthKey = candidate;
    }
    const { from, to } = monthBounds(monthKey);
    const [summary, usageRows, leadsResult] = await Promise.all([
      summarizeKnowledgeGaps({
        tenantId,
        from: `${from}T00:00:00.000Z`,
        to: `${to}T23:59:59.999Z`,
      }),
      listLLMUsageInRange({ from, to }),
      getLeads({ tenantId }),
    ]);

    // getLeads answers { leads, count } on both backends; a plain array is
    // tolerated defensively (same as the admin overview handler). The month
    // filter reads the stored timestamp's first 10 characters — never Date
    // parsing — mirroring the admin leads date filtering.
    const leads = Array.isArray(leadsResult) ? leadsResult : leadsResult?.leads || [];
    const hotLeads = leads.filter((lead) => {
      const day = String(lead?.Timestamp || lead?.timestamp || "").slice(0, 10);
      if (day < from || day > to) return false;
      return classifyScore(Number(lead?.Score ?? lead?.score ?? 0)) === "Hot";
    }).length;

    // Only the session tenant's in-month usage rows count — another tenant's
    // rows from the same range never leak into the percentage.
    let messages = 0;
    for (const row of usageRows) {
      if (String(row?.tenantId || "") !== tenantId) continue;
      messages += Number(row?.messages) || 0;
    }

    const gapsOpened = Number(summary?.opened) || 0;
    const answeredInstantlyPct =
      messages === 0
        ? 100
        : Math.max(0, Math.round(100 * (1 - gapsOpened / messages)));

    return res.json({
      month: monthKey,
      answeredInstantlyPct,
      gapsOpened,
      gapsClosed: Number(summary?.closed) || 0,
      hotLeads,
    });
  } catch {
    return res.status(500).json(INTERNAL_ERROR);
  }
}
