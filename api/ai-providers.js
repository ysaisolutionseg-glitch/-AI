// Admin AI provider management API.
//
// Exposes CRUD for AI providers, a sanitized connection test, and a read-only
// recent-model-events list. All routes are mounted behind `requireAdmin` and
// `leadsRateLimit` in src/server.js.
//
// Security: responses never return the API key, the encrypted payload, raw
// upstream bodies, or sensitive error details. Internal errors are logged
// server-side and clients receive a generic message.

import { getSharedProviderRegistry } from "../lib/ai/shared-registry.js";
import { listLLMEvents } from "../lib/db-service.js";
import { requireAdmin } from "../lib/admin.js";

// A masked/empty apiKey value in a PATCH body must preserve the existing
// stored key; only a real, non-mask value replaces it.
const API_KEY_MASK = "********";

// The one shared provider registry instance process-wide (see
// lib/ai/shared-registry.js); the SSRF guard and safe fetch are wired there.
function getRegistry() {
  return getSharedProviderRegistry();
}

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
    // Milestone-2 columns: preset (registry validates + defaults to custom)
    // and purpose (registry defaults to the model heuristic when omitted).
    preset: String(body.preset ?? "custom").trim(),
    purpose: body.purpose === undefined || body.purpose === null ? undefined : String(body.purpose).trim(),
  };
}

export async function listProvidersHandler(req, res) {
  const tenantId = String(req.query?.tenantId ?? "").trim();
  const enabled = req.query.enabled !== undefined ? req.query.enabled === "true" : undefined;
  try {
    const providers = await getRegistry().list({ tenantId, enabled });
    return res.json({ providers });
  } catch (err) {
    return res.status(500).json(sanitizeError(err));
  }
}

export async function createProviderHandler(req, res) {
  const input = providerBody(req);
  try {
    const provider = await getRegistry().create(input);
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
  if (body.preset !== undefined && body.preset !== null) updates.preset = String(body.preset);
  if (body.purpose !== undefined && body.purpose !== null) updates.purpose = String(body.purpose);
  const rawKey = body.apiKey;
  if (rawKey !== undefined && rawKey !== null && rawKey !== "" && String(rawKey) !== API_KEY_MASK) {
    updates.apiKey = String(rawKey);
  }
  try {
    const provider = await getRegistry().update(id, updates);
    return res.json({ provider });
  } catch (err) {
    const status = String(err?.message || "").includes("not found") ? 404 : 400;
    return res.status(status).json(sanitizeError(err));
  }
}

export async function deleteProviderHandler(req, res) {
  const id = String(req.params.id);
  try {
    await getRegistry().remove(id);
    return res.json({ ok: true });
  } catch (err) {
    const status = String(err?.message || "").includes("not found") ? 404 : 400;
    return res.status(status).json(sanitizeError(err));
  }
}

export async function testConnectionHandler(req, res) {
  const id = String(req.params.id);
  try {
    const result = await getRegistry().testConnection(id);
    return res.json(result);
  } catch (err) {
    const msg = String(err?.message || "");
    const status = msg.includes("not found") ? 404 : msg.includes("disabled") ? 400 : 500;
    return res.status(status).json(sanitizeError(err));
  }
}

/**
 * Lists recent model events (llm_events) for the admin health panel. Read-only
 * and admin-only; filters are optional exact matches, `limit` clamped 1..500
 * by the data layer. An absent `tenantId` lists every tenant's events; an
 * explicitly empty `?tenantId=` selects the global bucket (rows whose
 * tenant_id is NULL or '') — it must not collapse into "no filter".
 * @param {Object} req - Express request (query: limit, tenantId, type)
 * @param {Object} res - Express response
 * @returns {Promise<Object>} { events: [...] }
 */
export async function listEventsHandler(req, res) {
  // Distinguish "parameter absent" (undefined → no tenant filter) from
  // "parameter present but empty" (?tenantId= → the global bucket, rows
  // whose tenant_id is NULL or '').
  const tenantIdRaw = req.query?.tenantId;
  const tenantId = tenantIdRaw === undefined ? undefined : String(tenantIdRaw).trim();
  const type = String(req.query?.type ?? "").trim();
  const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 500);
  try {
    const events = await listLLMEvents({
      tenantId,
      eventType: type || undefined,
      limit,
    });
    return res.json({ events });
  } catch (err) {
    return res.status(500).json(sanitizeError(err));
  }
}

// Apply admin auth to every exported handler.
export const listProviders = (req, res) => requireAdmin(req, res, () => listProvidersHandler(req, res));
export const listEvents = (req, res) => requireAdmin(req, res, () => listEventsHandler(req, res));
export const createProvider = (req, res) => requireAdmin(req, res, () => createProviderHandler(req, res));
export const updateProvider = (req, res) => requireAdmin(req, res, () => updateProviderHandler(req, res));
export const deleteProvider = (req, res) => requireAdmin(req, res, () => deleteProviderHandler(req, res));
export const testConnection = (req, res) => requireAdmin(req, res, () => testConnectionHandler(req, res));