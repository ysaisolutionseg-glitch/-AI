// Webhook support — lead notifications to client URLs with retries, backoff, timeout, signature, error log.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import {
  validatePublicUrl,
  requestWithResolvedPublicUrl,
  createSafeFetch,
  redactUrlForLog,
} from "./url-safety.js";

const WEBHOOK_ERRORS_FILE = path.join(config.dataDir, "webhook-errors.json");

export const WEBHOOK_TIMEOUT_MS = 5000;
export const WEBHOOK_MAX_RETRIES = 3;

/**
 * SSRF guard: only allow public https:// webhook targets. Private, loopback,
 * and non-https URLs are rejected before any connection is attempted.
 *
 * @param {string} url
 * @param {Object} [deps] - Optional dependencies for testing
 * @param {Function} [deps.lookupImpl] - Custom DNS lookup for validation
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function isWebhookUrlSafe(url, deps = {}) {
  const value = String(url || "");
  if (!value) {
    return { ok: false, error: "Webhook URL is required" };
  }
  try {
    await validatePublicUrl(value, { lookupImpl: deps.lookupImpl });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function getWebhookSignature(payload, secret) {
  return crypto.createHmac("sha256", secret).update(String(payload)).digest("hex");
}

/**
 * Sends a webhook using the safe request path with DNS rebinding protection
 * and redirect rejection.
 */
async function sendOnceSafe({ url, payload, secret, timeoutMs = WEBHOOK_TIMEOUT_MS }) {
  const signature = getWebhookSignature(payload, secret);
  const response = await requestWithResolvedPublicUrl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Signature": `sha256=${signature}`,
      "X-Event-Id": `lead-${Date.now()}`,
    },
    body: payload,
    timeoutMs,
  });

  if (!response.ok) {
    throw new Error(`Webhook responded with status ${response.status}`);
  }
}

/**
 * Send a lead webhook with retries and exponential backoff.
 *
 * @param {object} params
 * @param {string} params.webhookUrl
 * @param {string} params.webhookSecret
 * @param {string} params.event
 * @param {object} params.lead
 * @param {object} params.tenant
 * @param {number} params.retryDelayMs
 * @returns {Promise<{success: boolean, attempt?: number, skipped?: boolean, error?: string}>}
 */
export async function sendLeadWebhook({
  webhookUrl,
  webhookSecret,
  event,
  lead,
  tenant,
  retryDelayMs,
} = { webhookUrl: "", webhookSecret: "", event: "", lead: {}, tenant: {} }) {
  const url = String(webhookUrl || "");
  if (!url) {
    return { success: true, skipped: true };
  }
  const safety = await isWebhookUrlSafe(url);
  if (!safety.ok) {
    const errors = readWebhookErrors();
    errors.push({ timestamp: new Date().toISOString(), tenantId: tenant?.id || null, url: redactUrlForLog(url), error: safety.error });
    writeWebhookErrors(errors);
    return { success: false, error: safety.error, skipped: true };
  }
  const payload = JSON.stringify({ event: event || "lead.created", lead: lead || {}, tenant: tenant || {} });
  let lastError;
  for (let attempt = 1; attempt <= WEBHOOK_MAX_RETRIES; attempt += 1) {
    try {
      await sendOnceSafe({ url, payload, secret: webhookSecret });
      return { success: true, attempt };
    } catch (err) {
      lastError = err;
      if (attempt < WEBHOOK_MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs ?? 1000 * Math.pow(2, attempt - 1)));
      }
    }
  }
  const errors = readWebhookErrors();
  errors.push({ timestamp: new Date().toISOString(), tenantId: tenant?.id || null, url: redactUrlForLog(url), error: String(lastError) });
  writeWebhookErrors(errors);
  return { success: false, error: String(lastError) };
}

function readWebhookErrors() {
  try {
    const raw = fs.readFileSync(WEBHOOK_ERRORS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
    return [];
  }
}

function writeWebhookErrors(errors) {
  fs.mkdirSync(path.dirname(WEBHOOK_ERRORS_FILE), { recursive: true });
  fs.writeFileSync(WEBHOOK_ERRORS_FILE, JSON.stringify(errors, null, 2));
}

/**
 * Send a test webhook ping.
 *
 * @param {object} params
 * @param {string} params.webhookUrl
 * @param {string} params.webhookSecret
 * @param {object} params.tenant
 * @returns {Promise<object>}
 */
export async function sendTestWebhook({ webhookUrl, webhookSecret, tenant }) {
  const result = await sendLeadWebhook({
    webhookUrl,
    webhookSecret,
    event: "test.ping",
    lead: { event: "test.ping" },
    tenant,
  });
  return result;
}