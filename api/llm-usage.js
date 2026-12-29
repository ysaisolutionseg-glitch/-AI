// LLM Usage API — returns token usage, cost, and rate limit info per tenant.

import { requireAdmin } from "../lib/admin.js";
import { getUsageStats, checkRateLimit, COST_PER_1K_TOKENS } from "../lib/llm/cost-tracking.js";
import { getTenantById } from "../lib/db-service.js";

/**
 * GET /api/llm/usage?tenantId=...
 * Returns usage statistics for the specified tenant.
 */
export async function llmUsageHandler(req, res) {
  const tenantId = String(req.query?.tenantId || "").trim();
  if (!tenantId) {
    return res.status(400).json({ error: { code: "TENANT_REQUIRED", message: "tenantId is required" } });
  }

  // Verify tenant exists
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "Tenant not found" } });
  }

  try {
    const [stats, rateLimit] = await Promise.all([
      getUsageStats(tenantId, 7),
      checkRateLimit(tenantId),
    ]);

    return res.json({
      ...stats,
      rateLimited: rateLimit.limited,
      rateLimitReason: rateLimit.reason,
      costRates: COST_PER_1K_TOKENS,
    });
  } catch (error) {
    console.error("LLM usage error:", error);
    return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Failed to fetch usage stats" } });
  }
}

// Apply admin auth middleware
export default async function handler(req, res) {
  await requireAdmin(req, res, () => llmUsageHandler(req, res));
}