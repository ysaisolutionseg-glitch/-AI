// Provider health probe cron — periodically pings every provider whose health
// status is `down` or `suspect` with a 1-token request, so a provider recovers
// on its own once the upstream issue clears (no admin action required).
//
// Mounted behind `requireCron` in src/server.js (CRON_UNAUTHORIZED on failure).
// Probes run sequentially through the shared registry instance; each probe
// records its own health transition (provider_restored / provider_failure /
// provider_down events) inside the registry.

import { getSharedProviderRegistry } from "../../lib/ai/shared-registry.js";

/**
 * Cron handler: probe every unhealthy enabled provider and report counts.
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @returns {Promise<Object>} { probed, restored, stillDown }
 */
export async function providerHealthCronHandler(req, res) {
  try {
    const registry = getSharedProviderRegistry();
    const candidates = await registry.listUnhealthy();
    let restored = 0;
    for (const provider of candidates) {
      try {
        const result = await registry.probeProvider(provider.id);
        if (result?.success) restored += 1;
      } catch {
        // Probe threw (provider removed/disabled mid-run, wiring failure):
        // counted as still down — the next cron tick retries.
      }
    }
    const probed = candidates.length;
    return res.json({ probed, restored, stillDown: probed - restored });
  } catch {
    // Never leak internals; the cron scheduler retries on the next tick.
    console.error("provider-health cron failed");
    return res.status(500).json({ error: { code: "PROBE_FAILED", message: "Provider health probe failed" } });
  }
}