// Shared provider registry — the single process-wide instance consumed by
// api/chat.js, api/ai-providers.js and the provider-health probe cron.
//
// This is the ONLY place that wires the real health-event sink (insertLLMEvent)
// and usage hook (recordLLMUsage) into the dependency-injected registry;
// lib/ai/provider-registry.js itself never imports db-service/cost-tracking.
//
// When the wiring fails (database not configured, etc.) the accessor returns
// the same graceful mock shape api/chat.js has always used: a registry whose
// generateReplyWithProviders yields null, so every consumer falls back to its
// no-provider path instead of crashing.

import { createProviderRegistry } from "./provider-registry.js";
import { query } from "../database.js";
import { validatePublicUrl, createSafeFetch } from "../url-safety.js";
import { insertLLMEvent } from "../db-service.js";
import { recordLLMUsage } from "../llm/cost-tracking.js";

let sharedRegistry = null;
let sharedRegistryError = null;

/**
 * Returns the shared provider registry singleton, creating it on first use.
 * @returns {Object} Registry instance (or the graceful mock when wiring failed)
 */
export function getSharedProviderRegistry() {
  if (sharedRegistry) return sharedRegistry;
  if (sharedRegistryError) {
    // Graceful mock: chat falls back to the default adapter, the cron probes
    // nothing, admin reads surface an empty list.
    return {
      generateReplyWithProviders: async () => null,
      listUnhealthy: async () => [],
      probeProvider: async (id) => ({ success: false, providerId: id, latencyMs: 0, error: "Connection failed" }),
    };
  }
  try {
    const safeFetch = createSafeFetch();
    sharedRegistry = createProviderRegistry({
      query,
      // SSRF guard, wrapped directly from lib/url-safety.js (never imported
      // from api/ai-providers.js — that would invert the layering).
      validateBaseUrl: async (url) => {
        try {
          await validatePublicUrl(url);
          return true;
        } catch {
          return false;
        }
      },
      fetchImpl: (...args) => safeFetch(...args),
      recordEvent: (event) => insertLLMEvent(event),
      onUsage: ({ tenantId, providerId, providerName, totalTokens }) =>
        recordLLMUsage({ tenantId, tokens: totalTokens, provider: providerName }),
    });
  } catch (err) {
    // Database not configured or other wiring error — serve the mock forever
    // (same shape as before this module existed) and keep the process alive.
    sharedRegistryError = err;
    sharedRegistry = {
      generateReplyWithProviders: async () => null,
      listUnhealthy: async () => [],
      probeProvider: async (id) => ({ success: false, providerId: id, latencyMs: 0, error: "Connection failed" }),
    };
  }
  return sharedRegistry;
}