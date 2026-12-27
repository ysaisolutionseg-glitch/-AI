// Provider rate-limit helpers — moved verbatim from api/chat.js so the channel
// path (lib/llm/hybrid-engine.js) can consume them without importing from
// api/ (which would invert the layering). api/chat.js re-exports both for
// backward compatibility with its existing consumers.

import { createProviderRateLimitStore } from "../rate-limit-store.js";

// Shared provider rate limit store (uses Redis in production, memory in dev/test)
let providerRateLimitStore = null;

export function getProviderRateLimitStore() {
  if (!providerRateLimitStore) {
    providerRateLimitStore = createProviderRateLimitStore();
  }
  return providerRateLimitStore;
}

/**
 * Checks if a provider is rate limited based on its RPM limit.
 * Uses shared atomic store (Redis in production, memory in dev/test).
 * Key format: `provider:<tenantId>:<providerId>` - ensures tenant/provider isolation.
 *
 * @param {Object} provider - Provider with id and rateLimitRpm
 * @param {string} tenantId - Tenant ID for isolation
 * @returns {Promise<{allowed: boolean, totalHits: number, resetTime: number, reason?: string}>}
 */
export async function checkProviderRateLimit(provider, tenantId) {
  const store = getProviderRateLimitStore();
  const limit = provider.rateLimitRpm || 60;
  return store.checkLimit(tenantId, provider.id, limit);
}