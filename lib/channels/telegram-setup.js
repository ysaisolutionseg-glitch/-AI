// Telegram webhook lifecycle helpers. They wrap the Bot API setup methods with
// the same "skip when the tenant has no bot token" behaviour as the adapter.

import { callTelegram, resolveToken } from "./telegram-adapter.js";

async function setupCall({ method, payload, config, fetchImpl } = {}) {
  const token = resolveToken(config);
  if (!token) {
    return { success: false, skipped: true, error: "TELEGRAM_NOT_CONFIGURED" };
  }
  const { response, body } = await callTelegram(token, method, payload, fetchImpl);
  if (!response.ok || !body?.ok) {
    return {
      success: false,
      error: "TELEGRAM_SETUP_FAILED",
      details: body?.description || `HTTP ${response.status}`,
    };
  }
  return { success: true, result: body.result };
}

/**
 * Register a Telegram webhook URL.
 *
 * @param {object} input
 * @returns {Promise<object>}
 */
export async function setWebhook({ url, secretToken, dropPendingUpdates, config, fetchImpl } = {}) {
  const payload = {
    url: String(url || ""),
    drop_pending_updates: Boolean(dropPendingUpdates),
  };
  const secret = String(secretToken || "").trim();
  if (secret) payload.secret_token = secret;
  return setupCall({ method: "setWebhook", payload, config, fetchImpl });
}

/**
 * Read the current webhook status.
 *
 * @param {object} input
 * @returns {Promise<object>}
 */
export async function getWebhookInfo({ config, fetchImpl } = {}) {
  const result = await setupCall({ method: "getWebhookInfo", payload: {}, config, fetchImpl });
  if (!result.success) return result;
  return { success: true, info: result.result };
}

/**
 * Remove the registered webhook.
 *
 * @param {object} input
 * @returns {Promise<object>}
 */
export async function deleteWebhook({ config, fetchImpl } = {}) {
  const result = await setupCall({
    method: "deleteWebhook",
    payload: { drop_pending_updates: false },
    config,
    fetchImpl,
  });
  if (!result.success) return result;
  return { success: true, result: result.result };
}
