// LLM Cost Tracking — token usage, rate limiting, and cost estimation per tenant.

import { config } from "../config.js";
import { getTenantById } from "../db-service.js";
import { memoryStoreState } from "../memory-store.js";

// In-memory cache for rate limiting (synced with DB periodically)
export const usageCache = new Map();

// Bound the cache so a long-lived process cannot leak an entry per
// tenant-day without end. ~5,000 tenant-day entries, oldest-evicted.
export const USAGE_CACHE_MAX_ENTRIES = 5_000;

function cacheSet(key, value) {
  if (usageCache.size >= USAGE_CACHE_MAX_ENTRIES) {
    const oldest = usageCache.keys().next().value;
    if (oldest !== undefined) {
      usageCache.delete(oldest);
    }
  }
  usageCache.set(key, value);
}

// Negative cache: tenant-days confirmed (this process) to have no DB row, so
// repeated cache misses for an empty tenant-day don't hammer the database.
const noRowTenants = new Set();

// Centralized per-provider cost rates (USD per 1,000 tokens). The admin
// dashboard consumes these via /api/llm/usage so the server and the UI share
// a single source of truth instead of duplicating hardcoded rates.
export const COST_PER_1K_TOKENS = {
  groq: 0, // Free
  gemini: 0, // Free tier
  // gpt-4o-mini ≈ $0.15/1M input + $0.60/1M output ≈ $0.0003/1K blended.
  openai: 0.0003,
};

/**
 * Record LLM usage for a tenant.
 * @param {Object} params
 * @param {string} params.tenantId
 * @param {number} params.tokens - Total tokens used
 * @param {string} params.provider - Provider name
 * @param {number} [params.cost] - Actual cost if known
 * @returns {Promise<Object>} - Updated usage stats
 */
export async function recordLLMUsage({ tenantId, tokens, provider, cost }) {
  const today = new Date().toISOString().slice(0, 10);
  const key = `${tenantId}:${today}`;

  // Update memory cache (cumulative — the cache stays the source of truth
  // for today).
  let cached = usageCache.get(key);
  if (!cached) {
    cached = { tenantId, date: today, tokens: 0, messages: 0, cost: 0, byProvider: {} };
    cacheSet(key, cached);
  }

  const deltaCost = cost || estimateCost(tokens, provider);
  cached.tokens += tokens;
  cached.messages += 1;
  cached.cost += deltaCost;
  cached.byProvider[provider] = (cached.byProvider[provider] || 0) + tokens;

  // Persist ONLY this call's delta (async, fire-and-forget): the upsert adds
  // EXCLUDED to the stored row, so passing the cumulative cache entry would
  // double-count every persisted row after the first.
  persistUsageToDB(
    tenantId,
    today,
    { tokens, messages: 1, cost: deltaCost, byProvider: { [provider]: tokens } },
    cached,
  ).catch(console.error);

  return getUsageStats(tenantId);
}

/**
 * Estimate cost based on tokens and provider.
 * @param {number} tokens
 * @param {string} provider
 * @returns {number}
 */
export function estimateCost(tokens, provider) {
  const rate = COST_PER_1K_TOKENS[provider] ?? 0;
  return (tokens / 1000) * rate;
}

// Safe accumulative by_provider merge for the upsert below. The shallow
// JSONB `||` merge it replaces dropped the stored value's token count on key
// collision (a second 500-token call for the same provider overwrote the
// first instead of accumulating to 1000). Instead:
// - both operands are guarded with jsonb_typeof(...) = 'object' and fall back
//   to '{}'::jsonb, so NULL / non-object / malformed stored values cannot
//   throw;
// - the keys of BOTH operands are unioned (UNION ALL of jsonb_each_text), so
//   unrelated stored keys survive and new EXCLUDED keys are added;
// - every value passes a numeric regex guard before the ::numeric cast
//   (malformed values contribute 0 rather than erroring);
// - the per-key sums are re-aggregated with jsonb_object_agg, coalescing the
//   empty case to '{}'::jsonb.
const BY_PROVIDER_MERGE_SQL = `
         by_provider = (
           SELECT COALESCE(jsonb_object_agg(merged.key, merged.total), '{}'::jsonb)
           FROM (
             SELECT pairs.key AS key,
                    SUM(
                      CASE
                        WHEN pairs.value ~ '^[0-9]+([.][0-9]+)?$' THEN pairs.value::numeric
                        ELSE 0
                      END
                    ) AS total
             FROM (
               SELECT e.key, e.value
                 FROM jsonb_each_text(
                        CASE WHEN jsonb_typeof(llm_usage.by_provider) = 'object'
                             THEN llm_usage.by_provider ELSE '{}'::jsonb END
                      ) AS e(key, value)
               UNION ALL
               SELECT e.key, e.value
                 FROM jsonb_each_text(
                        CASE WHEN jsonb_typeof(EXCLUDED.by_provider) = 'object'
                             THEN EXCLUDED.by_provider ELSE '{}'::jsonb END
                      ) AS e(key, value)
             ) AS pairs
             GROUP BY pairs.key
           ) AS merged
         )`;

/**
 * Persist one call's usage DELTA to the database. The upsert adds EXCLUDED to
 * the stored row (and merges by_provider per provider via the accumulative
 * expression above), so callers must pass only the per-call delta — never the
 * cumulative cache entry, which would double-count every row after the first.
 *
 * @param {string} tenantId
 * @param {string} date
 * @param {{tokens: number, messages: number, cost: number, byProvider: Object}} delta
 * @param {Object} cumulative - the cache's cumulative entry, stored by the
 *   memory fallback when the DB is unavailable (the cache stays the source of
 *   truth for today)
 */
async function persistUsageToDB(tenantId, date, delta, cumulative) {
  try {
    const { query } = await import("../database.js");
    await query(
      `INSERT INTO llm_usage (tenant_id, date, tokens, messages, cost, by_provider)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, date) DO UPDATE SET
         tokens = llm_usage.tokens + EXCLUDED.tokens,
         messages = llm_usage.messages + EXCLUDED.messages,
         cost = llm_usage.cost + EXCLUDED.cost,${BY_PROVIDER_MERGE_SQL}`,
      [tenantId, date, delta.tokens, delta.messages, delta.cost, JSON.stringify(delta.byProvider)]
    );
  } catch (error) {
    // Table might not exist yet, fall back to memory store
    if (memoryStoreState.llmUsage) {
      const key = `${tenantId}:${date}`;
      memoryStoreState.llmUsage.set(key, cumulative);
    }
  }
}

/**
 * Lazily hydrate today's llm_usage row into usageCache. A cache hit short
 * circuits (the in-process cache is the source of truth for today). On a cache
 * miss the row is always re-read from the DB — even if this tenant was already
 * hydrated earlier in the process — so an evicted today-entry comes back.
 * When the DB has no row for the tenant-day the key is remembered in
 * `noRowTenants` so the DB is not hammered on every later miss (one re-check
 * per process per tenant-day).
 *
 * @param {string} tenantId
 */
async function hydrateTodayFromDB(tenantId) {
  const today = new Date().toISOString().slice(0, 10);
  const key = `${tenantId}:${today}`;

  // Cache HIT: the in-process cache is the source of truth for today, no DB.
  if (usageCache.has(key)) return;

  // Negative-cache guard: already confirmed this tenant-day has no DB row
  // this process; skip the DB to avoid hammering it on repeated misses.
  if (noRowTenants.has(key)) return;

  try {
    const { query } = await import("../database.js");
    const result = await query(
      `SELECT tokens, messages, cost, by_provider
       FROM llm_usage
       WHERE tenant_id = $1 AND date = $2`,
      [tenantId, today]
    );
    const row = result?.rows?.[0];
    if (!row) {
      noRowTenants.add(key);
      return;
    }
    cacheSet(key, {
      tenantId,
      date: today,
      tokens: Number(row.tokens) || 0,
      messages: Number(row.messages) || 0,
      cost: Number(row.cost) || 0,
      byProvider: typeof row.by_provider === "string"
        ? JSON.parse(row.by_provider)
        : row.by_provider || {},
    });
  } catch {
    // Best effort — the table might not exist yet, or there is no database.
  }
}

/**
 * Get current usage stats for a tenant.
 * @param {string} tenantId
 * @param {number} [days=30] - Days of history (clamped to integer 1..365)
 * @returns {Promise<Object>}
 */
export async function getUsageStats(tenantId, days = 30) {
  // Clamp days to an integer in 1..365 so callers (or the API layer) cannot
  // drive an arbitrary interval through the query.
  const clampedDays = Number.isFinite(Number(days))
    ? Math.min(Math.max(Math.trunc(Number(days)), 1), 365)
    : 30;

  // Lazy hydration: after a cold start the caps must see the DB-persisted
  // totals for today, not zeros. At most once per tenant per process.
  await hydrateTodayFromDB(tenantId);

  const today = new Date().toISOString().slice(0, 10);
  const key = `${tenantId}:${today}`;
  const todayStats = usageCache.get(key) || { tokens: 0, messages: 0, cost: 0, byProvider: {} };

  // Try to get from database for history
  let history = [];
  try {
    const { query } = await import("../database.js");
    const result = await query(
      `SELECT date, tokens, messages, cost, by_provider
       FROM llm_usage
       WHERE tenant_id = $1 AND date >= CURRENT_DATE - make_interval(days => $2)
       ORDER BY date DESC`,
      [tenantId, clampedDays]
    );
    history = result.rows;
  } catch {
    // Fall back to memory store
    if (memoryStoreState.llmUsage) {
      for (const [k, v] of memoryStoreState.llmUsage.entries()) {
        if (k.startsWith(`${tenantId}:`)) {
          history.push({ date: k.split(":")[1], ...v });
        }
      }
      history.sort((a, b) => b.date.localeCompare(a.date));
    }
  }

  return {
    today: {
      tokens: todayStats.tokens,
      messages: todayStats.messages,
      cost: todayStats.cost,
      byProvider: todayStats.byProvider,
    },
    limits: {
      maxTokensPerDay: config.ai.maxTokensPerTenantPerDay,
      maxMessagesPerDay: config.ai.maxMessagesPerTenantPerDay,
    },
    usagePercent: {
      tokens: config.ai.maxTokensPerTenantPerDay > 0
        ? Math.round((todayStats.tokens / config.ai.maxTokensPerTenantPerDay) * 100)
        : 0,
      messages: config.ai.maxMessagesPerTenantPerDay > 0
        ? Math.round((todayStats.messages / config.ai.maxMessagesPerTenantPerDay) * 100)
        : 0,
    },
    history: history.slice(0, clampedDays),
    isLimited: todayStats.tokens >= config.ai.maxTokensPerTenantPerDay ||
      todayStats.messages >= config.ai.maxMessagesPerTenantPerDay,
  };
}

/**
 * Check if tenant has exceeded rate limits.
 * @param {string} tenantId
 * @returns {Promise<{limited: boolean, reason?: string}>}
 */
export async function checkRateLimit(tenantId) {
  const stats = await getUsageStats(tenantId);

  if (stats.today.tokens >= config.ai.maxTokensPerTenantPerDay) {
    return { limited: true, reason: "TOKEN_LIMIT_EXCEEDED" };
  }
  if (stats.today.messages >= config.ai.maxMessagesPerTenantPerDay) {
    return { limited: true, reason: "MESSAGE_LIMIT_EXCEEDED" };
  }
  return { limited: false };
}

/**
 * Get cost breakdown by provider for a tenant.
 * @param {string} tenantId
 * @param {number} [days=30]
 * @returns {Promise<Object>}
 */
export async function getCostBreakdown(tenantId, days = 30) {
  const stats = await getUsageStats(tenantId, days);
  const byProvider = {};

  // Include today's data from usageCache
  const today = new Date().toISOString().slice(0, 10);
  const todayKey = `${tenantId}:${today}`;
  const todayStats = usageCache.get(todayKey);
  if (todayStats && todayStats.byProvider) {
    for (const [provider, tokens] of Object.entries(todayStats.byProvider)) {
      byProvider[provider] = (byProvider[provider] || 0) + tokens;
    }
  }

  for (const day of stats.history) {
    if (day.by_provider) {
      const providers = typeof day.by_provider === "string"
        ? JSON.parse(day.by_provider)
        : day.by_provider;
      for (const [provider, tokens] of Object.entries(providers)) {
        byProvider[provider] = (byProvider[provider] || 0) + tokens;
      }
    }
  }

  return {
    totalCost: stats.history.reduce((sum, d) => sum + (d.cost || 0), 0),
    byProvider: Object.entries(byProvider).map(([provider, tokens]) => ({
      provider,
      tokens,
      estimatedCost: estimateCost(tokens, provider),
    })),
  };
}

/**
 * Reset usage cache (for testing). Also clears the negative-hydration guard so
 * a reset tenant re-queries the DB on its next stats read.
 */
export function resetUsageCache() {
  usageCache.clear();
  noRowTenants.clear();
}

/**
 * Load usage from DB into cache on startup.
 * @param {string} tenantId
 */
export async function loadUsageIntoCache(tenantId) {
  try {
    const { query } = await import("../database.js");
    const result = await query(
      `SELECT date, tokens, messages, cost, by_provider
       FROM llm_usage
       WHERE tenant_id = $1 AND date >= CURRENT_DATE - INTERVAL '30 days'`,
      [tenantId]
    );
    for (const row of result.rows) {
      const key = `${tenantId}:${row.date}`;
      cacheSet(key, {
        tenantId,
        date: row.date,
        tokens: row.tokens,
        messages: row.messages,
        cost: row.cost,
        byProvider: typeof row.by_provider === "string"
          ? JSON.parse(row.by_provider)
          : row.by_provider,
      });
    }
  } catch {
    // Table might not exist
  }
}