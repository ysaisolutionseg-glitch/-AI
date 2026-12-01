// Webhook support — lead notifications to client URLs with retries, backoff, timeout, signature, error log.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { config } from "./config.js";

const WEBHOOK_ERRORS_FILE = path.join(config.dataDir, "webhook-errors.json");

export const WEBHOOK_TIMEOUT_MS = 5000;
export const WEBHOOK_MAX_RETRIES = 3;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
]);

function isPrivateIp(ip) {
  const value = String(ip || "").toLowerCase();
  if (net.isIP(value) === 0) return true;
  const bare = value.replace(/^\[|\]$/g, "");
  if (net.isIPv4(bare)) {
    const parts = bare.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    return false;
  }
  if (net.isIPv6(bare)) {
    const lowered = bare.toLowerCase();
    if (lowered === "::" || lowered === "::1") return true;
    if (lowered.startsWith("::1")) return true;
    if (lowered.startsWith("fc") || lowered.startsWith("fd")) return true;
    if (lowered.startsWith("fe80")) return true;
    if (lowered.includes("::1")) return true;
    return false;
  }
  return true;
}

async function resolveIsBlocked(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host === "0.0.0.0" || host === "::") return true;
  const hostIsIp = net.isIP(host) !== 0;
  if (hostIsIp) {
    return isPrivateIp(host);
  }
  const addresses = await dns.promises
    .lookup(host, { all: true })
    .then((records) => records.map((record) => record.address))
    .catch(() => []);
  // Fail closed: a hostname we cannot resolve is not a safe webhook target.
  if (addresses.length === 0) {
    return true;
  }
  return addresses.some((address) => isPrivateIp(address));
}

/**
 * SSRF guard: only allow public https:// webhook targets. Private, loopback,
 * and non-https URLs are rejected before any connection is attempted.
 *
 * @param {string} url
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function isWebhookUrlSafe(url) {
  const value = String(url || "");
  if (!value) {
    return { ok: false, error: "Webhook URL is required" };
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, error: "Webhook URL is invalid" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use https" };
  }
  const blocked = await resolveIsBlocked(parsed.hostname);
  if (blocked) {
    return { ok: false, error: "Webhook URL points to a private or reserved address" };
  }
  return { ok: true };
}

function getWebhookSignature(payload, secret) {
  return crypto.createHmac("sha256", secret).update(String(payload)).digest("hex");
}

async function sendOnce({ url, payload, secret }) {
  const signature = getWebhookSignature(payload, secret);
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
    errors.push({ timestamp: new Date().toISOString(), tenantId: tenant?.id || null, url, error: safety.error });
    writeWebhookErrors(errors);
    return { success: false, error: safety.error, skipped: true };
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
