// LLM Cost Tracking — token usage, rate limiting, and cost estimation per tenant.

import { config } from "../config.js";
import { getTenantById } from "../db-service.js";
import { memoryStoreState } from "../memory-store.js";

// In-memory cache for rate limiting (synced with DB periodically)
export const usageCache = new Map();

const DEFAULT_COST_PER_1K_TOKENS = {
  groq: 0, // Free
  gemini: 0, // Free tier
  openai: 0.03, // gpt-4o-mini: $0.15/1M input + $0.60/1M output ≈ $0.03/1K blended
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

  // Update memory cache
  let cached = usageCache.get(key);
  if (!cached) {
    cached = { tenantId, date: today, tokens: 0, messages: 0, cost: 0, byProvider: {} };
    usageCache.set(key, cached);
  }

  cached.tokens += tokens;
  cached.messages += 1;
  cached.cost += cost || estimateCost(tokens, provider);
  cached.byProvider[provider] = (cached.byProvider[provider] || 0) + tokens;

  // Persist to database (async, fire-and-forget)
  persistUsageToDB(tenantId, today, cached).catch(console.error);

  return getUsageStats(tenantId);
}

/**
 * Estimate cost based on tokens and provider.
 * @param {number} tokens
 * @param {string} provider
 * @returns {number}
 */
export function estimateCost(tokens, provider) {
  const rate = DEFAULT_COST_PER_1K_TOKENS[provider] || 0;
  return (tokens / 1000) * rate;
}

/**
 * Persist usage to database.
 * @param {string} tenantId
 * @param {string} date
 * @param {Object} stats
 */
async function persistUsageToDB(tenantId, date, stats) {
  try {
    const { query } = await import("../database.js");
    await query(
      `INSERT INTO llm_usage (tenant_id, date, tokens, messages, cost, by_provider)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, date) DO UPDATE SET
         tokens = llm_usage.tokens + EXCLUDED.tokens,
         messages = llm_usage.messages + EXCLUDED.messages,
         cost = llm_usage.cost + EXCLUDED.cost,
         by_provider = llm_usage.by_provider || '{}' || EXCLUDED.by_provider`,
      [tenantId, date, stats.tokens, stats.messages, stats.cost, JSON.stringify(stats.byProvider)]
    );
  } catch (error) {
    // Table might not exist yet, fall back to memory store
    if (memoryStoreState.llmUsage) {
      const key = `${tenantId}:${date}`;
      memoryStoreState.llmUsage.set(key, stats);
    }
  }
}

/**
 * Get current usage stats for a tenant.
 * @param {string} tenantId
 * @param {number} [days=30] - Days of history
 * @returns {Promise<Object>}
 */
export async function getUsageStats(tenantId, days = 30) {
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
       WHERE tenant_id = $1 AND date >= CURRENT_DATE - INTERVAL '${days} days'
       ORDER BY date DESC`,
      [tenantId]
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
    history: history.slice(0, days),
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
 * Reset usage cache (for testing).
 */
export function resetUsageCache() {
  usageCache.clear();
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
      usageCache.set(key, {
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