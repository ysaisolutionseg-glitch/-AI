// Analytics report builders. Input rows are raw lead rows (snake_case from
// PostgreSQL or the in-memory store); output shapes are stable API contracts.

import { normalizeStatus } from "./lead-status.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function statusOf(row) {
  return normalizeStatus(row?.status || row?.Status) || "new";
}

function sourceOf(row) {
  return String(row?.source || row?.Source || "direct").trim() || "direct";
}

function classificationOf(row) {
  return String(row?.classification || row?.Classification || "Unqualified").trim();
}

// Rows arrive either as raw lead rows (memory backend) or as count-weighted
// SQL aggregation groups (PostgreSQL backend: one row per
// day/status/classification/source/location with a `count`). Weight 1 for
// raw rows keeps both paths byte-identical (tests/analytics-sql-aggregation).
function weightOf(row) {
  const count = Number(row?.count);
  return Number.isFinite(count) && count > 0 ? count : 1;
}

/**
 * Fill a daily series with zeroes so charts never have gaps.
 *
 * @param {object[]} rows
 * @param {number} days
 * @param {Date} [now]
 * @returns {Array<{date: string, count: number}>}
 */
export function buildDailySeries(rows, days = 30, now = new Date()) {
  const windowDays = Math.min(Math.max(Number(days) || 30, 1), 365);
  const counts = new Map();
  for (const row of rows) {
    // Soft-deleted leads never count (buildStatusTotals skips them too; the
    // SQL/memory backends already exclude them, the skip keeps the builders
    // consistent for any direct caller).
    if (statusOf(row) === "deleted") continue;
    const key = dateKey(row?.created_at ?? row?.createdAt ?? row?.Timestamp);
    if (key) counts.set(key, (counts.get(key) || 0) + weightOf(row));
  }
  const series = [];
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(base - offset * DAY_MS).toISOString().slice(0, 10);
    series.push({ date: day, count: counts.get(day) || 0 });
  }
  return series;
}

/**
 * Status and classification totals for a lead set.
 *
 * @param {object[]} rows
 * @returns {object}
 */
export function buildStatusTotals(rows) {
  const byStatus = { new: 0, contacted: 0, qualified: 0, won: 0, lost: 0 };
  const byClassification = { Hot: 0, Warm: 0, Cold: 0, Unqualified: 0 };
  const bySource = {};
  let total = 0;
  for (const row of rows) {
    const status = statusOf(row);
    if (status === "deleted") continue;
    const weight = weightOf(row);
    total += weight;
    if (byStatus[status] !== undefined) byStatus[status] += weight;
    const classification = classificationOf(row);
    if (byClassification[classification] !== undefined) byClassification[classification] += weight;
    const source = sourceOf(row);
    bySource[source] = (bySource[source] || 0) + weight;
  }
  return { total, byStatus, byClassification, bySource };
}

/**
 * Conversion funnel. Contacted/qualified stages are cumulative so a Won lead
 * also counts as contacted and qualified.
 *
 * @param {object[]} rows
 * @returns {Array<{stage: string, label: string, count: number, rate: number}>}
 */
export function buildConversionFunnel(rows) {
  const { total, byStatus } = buildStatusTotals(rows);
  const contacted = byStatus.contacted + byStatus.qualified + byStatus.won + byStatus.lost;
  const qualified = byStatus.qualified + byStatus.won;
  const stages = [
    { stage: "leads", label: "Leads", count: total },
    { stage: "contacted", label: "Contacted", count: contacted },
    { stage: "qualified", label: "Qualified", count: qualified },
    { stage: "won", label: "Won", count: byStatus.won },
  ];
  return stages.map((item, index) => ({
    ...item,
    rate: index === 0 ? (total ? 100 : 0) : total ? Math.round((item.count / total) * 100) : 0,
  }));
}

/**
 * Source breakdown sorted by volume with percentages.
 *
 * @param {object[]} rows
 * @returns {Array<{source: string, count: number, percentage: number}>}
 */
export function buildSourceBreakdown(rows) {
  const { total, bySource } = buildStatusTotals(rows);
  return Object.entries(bySource)
    .map(([source, count]) => ({
      source,
      count,
      percentage: total ? Math.round((count / total) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Top locations for a lead set.
 *
 * @param {object[]} rows
 * @param {number} limit
 * @returns {Array<{location: string, count: number}>}
 */
export function buildTopLocations(rows, limit = 5) {
  const counts = {};
  for (const row of rows) {
    // Soft-deleted leads never count (see buildDailySeries).
    if (statusOf(row) === "deleted") continue;
    const location = String(row?.location || row?.Location || "—").trim() || "—";
    counts[location] = (counts[location] || 0) + weightOf(row);
  }
  return Object.entries(counts)
    .map(([location, count]) => ({ location, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(Number(limit) || 5, 1));
}

/**
 * Full overview payload for the admin dashboard.
 *
 * @param {object[]} rows
 * @param {object} [options]
 * @returns {object}
 */
export function buildAnalyticsOverview(rows, { days = 30, now = new Date() } = {}) {
  const windowDays = Math.min(Math.max(Number(days) || 30, 1), 365);
  const totals = buildStatusTotals(rows);
  const byDay = buildDailySeries(rows, windowDays, now);
  const funnel = buildConversionFunnel(rows);
  return {
    range: { days: windowDays },
    totals: {
      leads: totals.total,
      hot: totals.byClassification.Hot,
      warm: totals.byClassification.Warm,
      cold: totals.byClassification.Cold,
      unqualified: totals.byClassification.Unqualified,
      new: totals.byStatus.new,
      contacted: totals.byStatus.contacted,
      qualified: totals.byStatus.qualified,
      won: totals.byStatus.won,
      lost: totals.byStatus.lost,
      conversionRate: totals.total ? Math.round((totals.byStatus.won / totals.total) * 100) : 0,
      hotRate: totals.total ? Math.round((totals.byClassification.Hot / totals.total) * 100) : 0,
    },
    byStatus: totals.byStatus,
    byClassification: totals.byClassification,
    bySource: totals.bySource,
    byDay,
    funnel,
    topLocations: buildTopLocations(rows, 5),
  };
}
