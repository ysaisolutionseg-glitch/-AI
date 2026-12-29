// Webhook support — lead notifications to client URLs with retries, backoff, timeout, signature, error log.

import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import {
  validatePublicUrl,
  requestWithResolvedPublicUrl,
  redactUrlForLog,
} from "./url-safety.js";

const WEBHOOK_ERRORS_FILE = path.join(config.dataDir, "webhook-errors.json");

export const WEBHOOK_TIMEOUT_MS = 5000;
export const WEBHOOK_MAX_RETRIES = 3;
// The local fallback error log keeps only the newest entries — a failed
// webhook must never grow an unbounded file (or rewrite a growing one).
export const WEBHOOK_ERROR_LOG_MAX_ENTRIES = 100;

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
    const redactedUrl = redactUrlForLog(url);
    logWebhookFailure({ tenant, redactedUrl, error: safety.error });
    await recordWebhookError({
      timestamp: new Date().toISOString(),
      tenantId: tenant?.id || null,
      url: redactedUrl,
      error: safety.error,
    });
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
  const redactedUrl = redactUrlForLog(url);
  const safeError = scrubSecrets(String(lastError), { url, secret: webhookSecret });
  logWebhookFailure({ tenant, redactedUrl, error: safeError });
  await recordWebhookError({
    timestamp: new Date().toISOString(),
    tenantId: tenant?.id || null,
    url: redactedUrl,
    error: safeError,
  });
  return { success: false, error: safeError };
}

/**
 * Structured stderr JSON line for every webhook failure — same pattern as the
 * pool error logging in lib/database.js. The URL is always the redacted form;
 * the raw URL, its credentials/query and the signing secret never reach the
 * log (pinned by tests/webhook-error-log.test.js).
 */
function logWebhookFailure({ tenant, redactedUrl, error }) {
  try {
    console.error(
      JSON.stringify({
        event: "webhook_error",
        tenantId: tenant?.id || null,
        url: redactedUrl,
        error: String(error ?? ""),
      }),
    );
  } catch {
    // Logging must never break the request path.
  }
}

/**
 * Replace any occurrence of the raw target URL or the signing secret inside
 * an error message with its redacted form, so a driver error that echoes the
 * request cannot leak credentials into logs or API responses.
 */
function scrubSecrets(text, { url, secret }) {
  let output = String(text ?? "");
  if (url) output = output.split(url).join(redactUrlForLog(url));
  if (secret) output = output.split(String(secret)).join("[redacted]");
  return output;
}

/**
 * Read the local fallback error log. Async (no sync fs in the request path)
 * and corruption-proof: a missing file, corrupted JSON or any non-array
 * content yields an empty list and the file is reset on the next write —
 * the widget-lead endpoint awaits sendLeadWebhook without a try/catch, so a
 * corrupted log must never crash the caller.
 */
async function readWebhookErrors() {
  try {
    const raw = await fsp.readFile(WEBHOOK_ERRORS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Append one error to the local fallback log: bounded to the newest
 * WEBHOOK_ERROR_LOG_MAX_ENTRIES entries, written asynchronously before the
 * caller resolves, and best-effort (the structured stderr line is the durable
 * record; a failing disk write must not reject the webhook call).
 */
async function recordWebhookError(entry) {
  try {
    const errors = await readWebhookErrors();
    errors.push(entry);
    const bounded =
      errors.length > WEBHOOK_ERROR_LOG_MAX_ENTRIES
        ? errors.slice(errors.length - WEBHOOK_ERROR_LOG_MAX_ENTRIES)
        : errors;
    await fsp.mkdir(path.dirname(WEBHOOK_ERRORS_FILE), { recursive: true });
    await fsp.writeFile(WEBHOOK_ERRORS_FILE, JSON.stringify(bounded, null, 2));
  } catch {
    // Best-effort fallback log — never throw from the request path.
  }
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