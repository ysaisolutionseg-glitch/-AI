// Admin usage & overview APIs (Task 8, design §5.3).
//
// GET /api/admin/usage/monthly aggregates the llm_usage table per tenant for
// one UTC month (stored `YYYY-MM-DD` date strings — Review Focus #5);
// GET /api/admin/overview answers the admin Overview panel with platform-level
// counts. Both routes are mounted behind requireAdmin (+ the leads rate limit)
// in src/server.js. All data access goes through lib/db-service.js — never
// through query()/SQL or memoryStoreState directly.

import { isDatabaseConfigured, testConnection } from "../lib/database.js";
import { getAppliedSchemaVersion } from "../lib/migrate.js";
import { classifyScore } from "../lib/scoring.js";
import { config } from "../lib/config.js";
import {
  getLeads,
  getProviderCounts,
  listLLMEvents,
  listLLMUsageInRange,
  listTenants,
} from "../lib/db-service.js";

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const INTERNAL_ERROR = {
  error: { code: "INTERNAL_ERROR", message: "تعذّر تنفيذ الطلب — حاول مرة أخرى" },
};

function currentMonthKey() {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Inclusive [from, to] date strings of a `YYYY-MM` month. The last day comes
 * from Date.UTC day-0 arithmetic (monthNumber is 1-based, so day 0 of the
 * following month is the last day of this one), never from local Date
 * parsing — leap years and short months are exact.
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
 * GET /api/admin/usage/monthly?month=YYYY-MM
 * → { month, tenants: [{ tenantId, tenantName, tokens, messages, cost,
 *    byProvider, rateLimitedEvents, dailyCap: { tokensLimit, messagesLimit } }] }
 *
 * Groups by the stored UTC date string inside the month; every tenant with at
 * least one in-month row appears (even when its sums are zero), sorted by
 * tenantId. A usage row whose tenant row is gone still renders with the
 * em-dash placeholder name. `rateLimitedEvents` counts the tenant's
 * `rate_limit_exceeded` llm_events dated inside the month (Review Focus #4);
 * tenants without events report 0.
 */
export async function adminMonthlyUsageHandler(req, res) {
  try {
    const rawMonth = req.query.month;
    let monthKey = currentMonthKey();
    if (rawMonth !== undefined && rawMonth !== null) {
      const candidate = Array.isArray(rawMonth) ? String(rawMonth[0] ?? "") : String(rawMonth);
      if (!MONTH_PATTERN.test(candidate)) {
        return res.status(400).json({ error: { code: "VALIDATION_FAILED", invalid: ["month"] } });
      }
      monthKey = candidate;
    }
    const { from, to } = monthBounds(monthKey);
    const [rows, tenants, events] = await Promise.all([
      listLLMUsageInRange({ from, to }),
      listTenants(),
      // Review Focus #4: how often each tenant hit its daily cap this month.
      // Bounded at the 500-row listLLMEvents clamp; tenants without events
      // simply report 0 below.
      listLLMEvents({
        eventType: "rate_limit_exceeded",
        from: `${from}T00:00:00.000Z`,
        to: `${to}T23:59:59.999Z`,
        limit: 500,
      }),
    ]);
    const nameById = new Map(tenants.map((tenant) => [tenant.id, tenant.name]));
    const rateLimitedByTenant = new Map();
    for (const event of events) {
      const tenantId = event?.tenantId ?? "";
      rateLimitedByTenant.set(tenantId, (rateLimitedByTenant.get(tenantId) || 0) + 1);
    }

    const byTenant = new Map();
    for (const row of rows) {
      let entry = byTenant.get(row.tenantId);
      if (!entry) {
        entry = { tenantId: row.tenantId, tokens: 0, messages: 0, cost: 0, byProvider: {} };
        byTenant.set(row.tenantId, entry);
      }
      entry.tokens += Number(row.tokens) || 0;
      entry.messages += Number(row.messages) || 0;
      entry.cost += Number(row.cost) || 0;
      const byProvider = row.byProvider && typeof row.byProvider === "object" ? row.byProvider : {};
      for (const [provider, tokens] of Object.entries(byProvider)) {
        entry.byProvider[provider] = (entry.byProvider[provider] || 0) + (Number(tokens) || 0);
      }
    }

    // The platform daily caps, reported honestly as configured limits.
    const dailyCap = {
      tokensLimit: config.ai.maxTokensPerTenantPerDay,
      messagesLimit: config.ai.maxMessagesPerTenantPerDay,
    };
    const tenantRows = [...byTenant.values()]
      .sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0))
      .map((entry) => ({
        tenantId: entry.tenantId,
        tenantName: nameById.get(entry.tenantId) || "—",
        tokens: entry.tokens,
        messages: entry.messages,
        cost: Number(entry.cost.toFixed(4)),
        byProvider: entry.byProvider,
        rateLimitedEvents: rateLimitedByTenant.get(entry.tenantId) || 0,
        dailyCap,
      }));
    return res.json({ month: monthKey, tenants: tenantRows });
  } catch {
    return res.status(500).json(INTERNAL_ERROR);
  }
}

/**
 * GET /api/admin/overview
 * → { activeTenants, leadsToday, hotLeadsToday, providers: { total, enabled },
 *    dbConnected, schemaVersion }
 */
export async function adminOverviewHandler(req, res) {
  try {
    const tenants = await listTenants();
    const activeTenants = tenants.filter((tenant) => tenant.status === "active").length;

    // getLeads answers { leads, count } on both backends; a plain array is
    // tolerated defensively.
    const result = await getLeads();
    const leads = Array.isArray(result) ? result : result?.leads || [];
    const today = new Date().toISOString().slice(0, 10);
    // Mirrors the src/server.js leads date filtering: the stored timestamp
    // string's first 10 characters, UTC.
    const leadsToday = leads.filter(
      (lead) => String(lead?.Timestamp || lead?.timestamp || "").slice(0, 10) === today,
    );
    const hotLeadsToday = leadsToday.filter(
      (lead) => classifyScore(Number(lead?.Score ?? lead?.score ?? 0)) === "Hot",
    ).length;

    const counts = await getProviderCounts();
    let dbConnected = false;
    let schemaVersion = 0;
    if (isDatabaseConfigured()) {
      dbConnected = Boolean((await testConnection()).connected);
      schemaVersion = await getAppliedSchemaVersion();
    }

    return res.json({
      activeTenants,
      leadsToday: leadsToday.length,
      hotLeadsToday,
      providers: { total: Number(counts.total) || 0, enabled: Number(counts.enabled) || 0 },
      dbConnected,
      schemaVersion,
    });
  } catch {
    return res.status(500).json(INTERNAL_ERROR);
  }
}
