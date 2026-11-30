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
