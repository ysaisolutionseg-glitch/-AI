// Lead analytics — source breakdown, daily counts, conversion funnel, top locations.

/**
 * Get leads aggregated by source.
 *
 * @param {Array<object>} leads
 * @returns {Record<string, number>}
 */
export function getLeadsBySource(leads) {
  const counts = {};
  for (const lead of leads) {
    const source = String(lead?.Source || lead?.source || "direct");
    counts[source] = (counts[source] || 0) + 1;
  }
  return counts;
}

/**
 * Get leads grouped by day for the last N days.
 *
 * @param {Array<object>} leads
 * @param {number} days
 * @returns {Array<{date: string, count: number}>}
 */
export function getLeadsByDay(leads, days = 7) {
  const result = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = day.toISOString().slice(0, 10);
    const count = leads.filter((lead) => String(lead?.Timestamp || "").slice(0, 10) === key).length;
    result.push({ date: key, count });
  }
  return result;
}

/**
 * Get conversion funnel statistics.
 *
 * Legacy raw-array shape: kept for backward compatibility. New code that has
 * aggregated analytics rows should use getFunnelStatsFromRows (count-weighted,
 * uncapped).
 *
 * @param {Array<object>} leads
 * @returns {object}
 */
export function getFunnelStats(leads) {
  const startedChat = leads.filter((lead) => Boolean(lead?.Source || lead?.source)).length;
  const completed = leads.filter((lead) => Boolean(lead?.Phone)).length;
  const saved = leads.length;
  return { visitors: startedChat, startedChat, completed, saved };
}

/**
 * Count-weighted conversion funnel from analytics rows (uncapped).
 *
 * Accepts the aggregated rows of getLeadsForAnalytics — SQL rows carry
 * { source, count, phone_count, ... } per group; memory rows are one per lead
 * with a phone-presence count — and raw lead arrays too (legacy shape).
 *
 * Each row is weighted by Number(row.count) || 1. Phone presence is read from
 * phone_count, then has_phone (boolean), then the row's own Phone/phone value
 * (raw lead rows). Legacy semantics preserved: visitors/startedChat = rows
 * with a truthy Source/source, completed = rows with a phone, saved = every
 * row.
 *
 * @param {Array<object>} rows
 * @returns {{visitors: number, startedChat: number, completed: number, saved: number}}
 */
export function getFunnelStatsFromRows(rows) {
  let startedChat = 0;
  let completed = 0;
  let saved = 0;
  for (const row of rows || []) {
    const weight = Number(row?.count) || 1;
    if (Boolean(row?.Source ?? row?.source)) startedChat += weight;
    saved += weight;
    if (row?.phone_count !== undefined && row?.phone_count !== null) {
      completed += Number(row.phone_count) || 0;
    } else if (typeof row?.has_phone === "boolean") {
      completed += row.has_phone ? weight : 0;
    } else if (Boolean(row?.Phone ?? row?.phone)) {
      completed += weight;
    }
  }
  return { visitors: startedChat, startedChat, completed, saved };
}

/**
 * Get top lead locations.
 *
 * @param {Array<object>} leads
 * @param {number} limit
 * @returns {Array<{location: string, count: number}>}
 */
export function getTopLocations(leads, limit = 5) {
  const counts = {};
  for (const lead of leads) {
    const location = String(lead?.Location || "—");
    counts[location] = (counts[location] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([location, count]) => ({ location, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
