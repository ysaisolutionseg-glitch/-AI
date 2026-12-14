// Admin AI provider management API.
//
// Exposes CRUD for AI providers plus a sanitized connection test. All routes
// are mounted behind `requireAdmin` and `leadsRateLimit` in src/server.js.
//
// Security: responses never return the API key, the encrypted payload, raw
// upstream bodies, or sensitive error details. Internal errors are logged
// server-side and clients receive a generic message.

import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { query } from "../lib/database.js";
import { requireAdmin } from "../lib/admin.js";
import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
]);

// A masked/empty apiKey value in a PATCH body must preserve the existing
// stored key; only a real, non-mask value replaces it.
const API_KEY_MASK = "********";

function isPrivateIp(ip) {
  const value = String(ip || "").toLowerCase();
  const bare = value.replace(/^\[|\]$/g, "");
  if (net.isIP(bare) === 0) return true;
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
    return true;
  }
  return true;
}

export function validateBaseUrl(url) {
  const value = String(url || "");
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTNAMES.has(host)) return false;
  if (net.isIP(host) !== 0) {
    return !isPrivateIp(host);
  }
  // Non-IP hostnames: reject only explicit loopback/private names already
  // blocked above; accept public HTTPS hostnames.
  return true;
}

const registry = createProviderRegistry({
  query,
  validateBaseUrl,
  // Resolve fetch at call time so tests can mock globalThis.fetch.
  fetchImpl: (...args) => globalThis.fetch(...args),
});

function sanitizeError(err) {
  console.error("AI provider API error:", err);
  // Never leak stack/database/upstream details to the client.
  return { error: { code: "BAD_REQUEST", message: "الطلب فشل، حاول مرة أخرى." } };
}

function providerBody(req) {
  const body = req.body || {};
  return {
    tenantId: String(body.tenantId ?? "").trim(),
    name: String(body.name ?? "").trim(),
    baseUrl: String(body.baseUrl ?? "").trim(),
    model: String(body.model ?? "").trim(),
    apiKey: body.apiKey === undefined ? undefined : String(body.apiKey),
    enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    priority: Number(body.priority ?? 100),
    rateLimitRpm: Number(body.rateLimitRpm ?? 60),
    rateLimitTpm: Number(body.rateLimitTpm ?? 100000),
    monthlyBudgetUsd: Number(body.monthlyBudgetUsd ?? 0),
  };
}

export async function listProvidersHandler(req, res) {
  const tenantId = String(req.query?.tenantId ?? "").trim();
  const enabled = req.query.enabled !== undefined ? req.query.enabled === "true" : undefined;
  try {
    const providers = await registry.list({ tenantId, enabled });
    return res.json({ providers });
  } catch (err) {
    return res.status(500).json(sanitizeError(err));
  }
}

export async function createProviderHandler(req, res) {
  const input = providerBody(req);
  try {
    const provider = await registry.create(input);
    return res.status(201).json({ provider });
  } catch (err) {
    const status = String(err?.message || "").includes("already exists") ? 409 : 400;
    return res.status(status).json(sanitizeError(err));
  }
}

export async function updateProviderHandler(req, res) {
  const id = String(req.params.id);
  const body = req.body || {};
  const updates = {};
  if (body.enabled !== undefined) updates.enabled = Boolean(body.enabled);
  if (body.priority !== undefined) updates.priority = Number(body.priority);
  if (body.rateLimitRpm !== undefined) updates.rateLimitRpm = Number(body.rateLimitRpm);
  if (body.rateLimitTpm !== undefined) updates.rateLimitTpm = Number(body.rateLimitTpm);
  if (body.monthlyBudgetUsd !== undefined) updates.monthlyBudgetUsd = Number(body.monthlyBudgetUsd);
  if (body.baseUrl !== undefined) updates.baseUrl = String(body.baseUrl);
  if (body.model !== undefined) updates.model = String(body.model);
  const rawKey = body.apiKey;
  if (rawKey !== undefined && rawKey !== null && rawKey !== "" && String(rawKey) !== API_KEY_MASK) {
    updates.apiKey = String(rawKey);
  }
  try {
    const provider = await registry.update(id, updates);
    return res.json({ provider });
  } catch (err) {
    const status = String(err?.message || "").includes("not found") ? 404 : 400;
    return res.status(status).json(sanitizeError(err));
  }
}

export async function deleteProviderHandler(req, res) {
  const id = String(req.params.id);
  try {
    await registry.remove(id);
    return res.json({ ok: true });
  } catch (err) {
    const status = String(err?.message || "").includes("not found") ? 404 : 400;
    return res.status(status).json(sanitizeError(err));
  }
}

export async function testConnectionHandler(req, res) {
  const id = String(req.params.id);
  try {
    const result = await registry.testConnection(id);
    return res.json(result);
  } catch (err) {
    const msg = String(err?.message || "");
    const status = msg.includes("not found") ? 404 : msg.includes("disabled") ? 400 : 500;
    return res.status(status).json(sanitizeError(err));
  }
}

// Apply admin auth to every exported handler.
export const listProviders = (req, res) => requireAdmin(req, res, () => listProvidersHandler(req, res));
export const createProvider = (req, res) => requireAdmin(req, res, () => createProviderHandler(req, res));
export const updateProvider = (req, res) => requireAdmin(req, res, () => updateProviderHandler(req, res));
export const deleteProvider = (req, res) => requireAdmin(req, res, () => deleteProviderHandler(req, res));
export const testConnection = (req, res) => requireAdmin(req, res, () => testConnectionHandler(req, res));
