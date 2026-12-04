// Lead handoff delivery: email or signed webhook when a lead reaches the
// tenant's configured trigger (Hot by default). Delivery is idempotent per lead.

import { buildHandoffEmail, sendEmail } from "./email.js";
import { sendLeadWebhook } from "./webhook.js";

function firstValue(lead, ...keys) {
  for (const key of keys) {
    const value = lead?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return "";
}

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Whether a lead has reached the configured handoff trigger. The trigger may
 * be a classification (`Hot`) or a lifecycle status (`qualified`).
 *
 * @param {object} lead
 * @param {object} settings
 * @returns {boolean}
 */
export function shouldTriggerHandoff(lead, settings) {
  if (!settings?.enabled) return false;
  const trigger = normalize(settings.onStatus || "Hot");
  if (!trigger) return false;
  const classification = normalize(firstValue(lead, "Classification", "classification"));
  const status = normalize(firstValue(lead, "Status", "status"));
  return classification === trigger || status === trigger;
}

/**
 * Deliver a handoff for a lead. Never throws; callers persist the result.
 *
 * @param {object} params
 * @param {object} params.lead
 * @param {object} params.tenant
 * @param {object} params.settings
 * @param {object} [params.transport] nodemailer-compatible transport
 * @param {Function} [params.webhookSender]
 * @returns {Promise<object>}
 */
export async function triggerLeadHandoff({
  lead,
  tenant,
  settings,
  transport,
  webhookSender = sendLeadWebhook,
} = {}) {
  const resolvedSettings = settings || {
    enabled: tenant?.handoffEnabled,
    method: tenant?.handoffMethod,
    email: tenant?.handoffEmail,
    webhookUrl: tenant?.handoffWebhookUrl,
    onStatus: tenant?.handoffOnStatus,
  };

  if (!resolvedSettings?.enabled) {
    return { triggered: false, skipped: true, reason: "disabled" };
  }

  const alreadySent =
    normalize(firstValue(lead, "HandoffStatus", "handoffStatus")) === "sent" ||
    Boolean(firstValue(lead, "HandoffSentAt", "handoffSentAt"));
  if (alreadySent) {
    return { triggered: false, skipped: true, reason: "already-sent" };
  }

  if (!shouldTriggerHandoff(lead, resolvedSettings)) {
    return { triggered: false, skipped: true, reason: "trigger-not-reached" };
  }

  const method = String(resolvedSettings.method || "email").trim().toLowerCase();

  if (method === "email") {
    const to = String(resolvedSettings.email || tenant?.handoffEmail || tenant?.config?.email || "").trim();
    if (!to) {
      return { triggered: true, success: false, skipped: true, method, error: "Handoff email is not configured" };
    }
    const mail = buildHandoffEmail({ lead, tenant });
    const delivery = await sendEmail({ to, ...mail, transport });
    return { triggered: true, method, ...delivery };
  }

  if (method === "webhook") {
    const webhookUrl = String(
      resolvedSettings.webhookUrl || tenant?.handoffWebhookUrl || tenant?.config?.webhookUrl || "",
    ).trim();
    if (!webhookUrl) {
      return { triggered: true, success: false, skipped: true, method, error: "Handoff webhook URL is not configured" };
    }
    const delivery = await webhookSender({
      webhookUrl,
      webhookSecret: tenant?.webhookSecret || tenant?.config?.webhookSecret || "",
      event: "lead.handoff",
      lead,
      tenant,
    });
    return { triggered: true, method, ...delivery };
  }

  return {
    triggered: true,
    success: false,
    skipped: true,
    method,
    error: `Handoff method "${method}" is not available yet`,
  };
}

/**
 * Convert a delivery result into lead update fields.
 *
 * @param {object} result
 * @param {Date} [now]
 * @returns {object}
 */
export function handoffLeadPatch(result, now = new Date()) {
  if (!result?.triggered) return {};
  const sent = Boolean(result.success);
  return {
    handoffStatus: sent ? "sent" : result.skipped ? "skipped" : "failed",
    handoffSentAt: sent ? now.toISOString() : null,
    handoffError: sent ? null : result.error || null,
    handoffMethod: result.method || null,
  };
}
