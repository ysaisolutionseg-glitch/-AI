// Webhook support — lead notifications to client URLs with retries, backoff, timeout, signature, error log.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEBHOOK_ERRORS_FILE = path.join(projectRoot, "data", "webhook-errors.json");

export const WEBHOOK_TIMEOUT_MS = 10000;
export const WEBHOOK_MAX_RETRIES = 3;

function getWebhookSignature(payload, secret) {
  return crypto.createHmac("sha256", secret).update(String(payload)).digest("hex");
}

async function sendOnce({ url, payload, secret }) {
  const signature = getWebhookSignature(payload, secret || "");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Signature": `sha256=${signature}`,
      "X-Event-Id": `lead-${Date.now()}`,
    },
    body: payload,
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Webhook responded with status ${res.status}`);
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
export async function sendLeadWebhook({ webhookUrl, webhookSecret, event, lead, tenant, retryDelayMs } = { webhookUrl: "", webhookSecret: "", event: "", lead: {}, tenant: {} }) {
  const url = String(webhookUrl || "");
  if (!url) {
    return { success: true, skipped: true };
  }
  const payload = JSON.stringify({ event: event || "lead.created", lead: lead || {}, tenant: tenant || {} });
  let lastError;
  for (let attempt = 1; attempt <= WEBHOOK_MAX_RETRIES; attempt += 1) {
    try {
      await sendOnce({ url, payload, secret: webhookSecret });
      return { success: true, attempt };
    } catch (err) {
      lastError = err;
      if (attempt < WEBHOOK_MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs ?? 1000 * Math.pow(2, attempt - 1)));
      }
    }
  }
  const errors = readWebhookErrors();
  errors.push({ timestamp: new Date().toISOString(), tenantId: tenant?.id || null, url, error: String(lastError) });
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
  fs.mkdirSync(WEBHOOK_ERRORS_FILE.replace(/[^/]*$/, ""), { recursive: true });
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
