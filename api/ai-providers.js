// Admin AI provider management API.
//
// Exposes CRUD for AI providers, a sanitized connection test, a read-only
// recent-model-events list, and the Milestone-2 add-model flow: the preset
// list, stateless model discovery (the key is used for one outbound call and
// never persisted or echoed), and batch create (one registry.create per
// selected model). All routes are mounted behind `requireAdmin` and
// `leadsRateLimit` in src/server.js.
//
// Security: responses never return the API key, the encrypted payload, raw
// upstream bodies, or sensitive error details. Internal errors are logged
// server-side and clients receive a generic message.

import { getSharedProviderRegistry } from "../lib/ai/shared-registry.js";
import { listLLMEvents } from "../lib/db-service.js";
import { requireAdmin } from "../lib/admin.js";
import { PROVIDER_PRESETS, getPreset, buildProviderUrl } from "../lib/ai/presets.js";
import { validatePublicUrl, createSafeFetch } from "../lib/url-safety.js";

// A masked/empty apiKey value in a PATCH body must preserve the existing
// stored key; only a real, non-mask value replaces it.
const API_KEY_MASK = "********";

// Provider names are rendered in the admin dashboard (public/admin.js), so
// they must not carry HTML-special characters and must stay bounded — defense
// in depth complementary to the client-side escaping (see finding #8).
const PROVIDER_NAME_MAX_LENGTH = 80;
const PROVIDER_NAME_UNSAFE_CHARS = /[<>"'&]/;
const PROVIDER_NAME_INVALID_MESSAGE =
  "اسم المزود غير صالح — تجنب الرموز الخاصة (<, >, \", ', &) ولا تزيد عن 80 حرف.";

// Read-side sanitization (defense in depth): legacy provider rows created
// before the write validation can still carry hostile payloads. Strip
// HTML-special characters and any javascript:/data: scheme prefix
// (case-insensitive), collapse whitespace, and cap at the write bound — so
// legacy rows come back clean on every read without a data migration. The
// write-side validation (invalidProviderName) is intentionally left as-is.
function sanitizeProviderName(name) {
  let cleaned = String(name ?? "");
  // Strip HTML-special characters that could execute in admin tables.
  cleaned = cleaned.replace(/[<>"'&]/g, "");
  // Strip a javascript:/data: URL-scheme prefix (case-insensitive), repeated
  // until stable so layered prefixes cannot survive a single pass.
  let previous;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/^(?:javascript|data):\s*/i, "");
  } while (cleaned !== previous);
  // Collapse runs of whitespace and trim edges.
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  // Cap at the same bound enforced on writes.
  if (cleaned.length > PROVIDER_NAME_MAX_LENGTH) {
    cleaned = cleaned.slice(0, PROVIDER_NAME_MAX_LENGTH);
  }
  return cleaned;
}

function invalidProviderName(name) {
  return !name || name.length > PROVIDER_NAME_MAX_LENGTH || PROVIDER_NAME_UNSAFE_CHARS.test(name);
}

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
    // Defense in depth: sanitize the name on every read so legacy rows that
    // predate the write validation come back clean (hostile characters and
    // javascript:/data: prefixes stripped, whitespace collapsed, 80-char cap).
    return res.json({
      providers: providers.map((provider) => ({ ...provider, name: sanitizeProviderName(provider.name) })),
    });
  } catch (err) {
    return res.status(500).json(sanitizeError(err));
  }
}

export async function createProviderHandler(req, res) {
  const input = providerBody(req);
  if (invalidProviderName(input.name)) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", message: PROVIDER_NAME_INVALID_MESSAGE } });
  }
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

/**
 * Lists the provider presets for the add-model flow: id, canonical base URL,
 * versioned apiPrefix, creation defaults, and whether a base URL is required
 * (true only for `custom`). Pure read of the preset map — no I/O.
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @returns {Object} { presets: [{ id, baseUrl, apiPrefix, defaults, requiresBaseUrl }] }
 */
export async function listPresetsHandler(req, res) {
  const presets = Object.entries(PROVIDER_PRESETS).map(([id, preset]) => ({
    id,
    baseUrl: preset.baseUrl,
    apiPrefix: preset.apiPrefix,
    defaults: { ...preset.defaults },
    requiresBaseUrl: id === "custom",
  }));
  return res.json({ presets });
}

/**
 * Extracts model ids from an OpenAI-compatible /models payload. Accepts
 * `{ data: [...] }`, `{ models: [...] }`, or a bare array; entries are
 * strings or `{ id }` objects. Returns deduped, sorted ids, or null when the
 * payload is not a model list at all (→ DISCOVERY_FAILED at the call site).
 * @param {*} payload - Parsed upstream JSON
 * @returns {string[]|null}
 */
function extractModelIds(payload) {
  const list = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload)
        ? payload
        : null;
  if (!list) return null;
  const ids = [];
  const seen = new Set();
  for (const entry of list) {
    const raw = typeof entry === "string" ? entry : entry?.id;
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.sort();
}

// Generic, sanitized discovery failure — never carries upstream bodies,
// status text, host details, or key material.
function discoveryFailed(res) {
  return res.status(400).json({
    error: { code: "DISCOVERY_FAILED", message: "تعذّر اكتشاف الموديلات — تأكد من المفتاح وحاول مرة أخرى." },
  });
}

/**
 * Discovers the models a provider exposes: resolves the effective base URL
 * (the preset's own, or the validated custom one), calls GET
 * <base><apiPrefix>/models with `Authorization: Bearer <key>` through the
 * safe fetch, and returns `{ models: [{ id }] }` — ids only, deduped,
 * sorted. The key is used for this one outbound call: it is never persisted,
 * never echoed, and never logged. Any upstream/network failure is a generic
 * 400 DISCOVERY_FAILED.
 * @param {Object} req - Express request (body: { preset, baseUrl?, apiKey })
 * @param {Object} res - Express response
 */
export async function discoverModelsHandler(req, res) {
  const body = req.body || {};
  const presetId = String(body.preset ?? "").trim();
  const apiKey = body.apiKey === undefined || body.apiKey === null ? "" : String(body.apiKey);
  const rawBaseUrl = String(body.baseUrl ?? "").trim();

  const validationFailed = (message) =>
    res.status(400).json({ error: { code: "VALIDATION_FAILED", message } });

  if (!presetId || !Object.prototype.hasOwnProperty.call(PROVIDER_PRESETS, presetId)) {
    return validationFailed("مزود غير صالح");
  }
  if (!apiKey) {
    return validationFailed("مفتاح API مطلوب");
  }
  const preset = getPreset(presetId);
  const effectiveBaseUrl = presetId === "custom" ? rawBaseUrl : preset.baseUrl;
  if (!effectiveBaseUrl) {
    return validationFailed("الرابط الأساسي مطلوب للمزود المخصص");
  }
  // SSRF guard: the user-supplied (custom) base URL must be public HTTPS
  // before any outbound call. Preset URLs are constants; the safe fetch
  // re-validates every URL it is given regardless.
  if (presetId === "custom") {
    try {
      await validatePublicUrl(effectiveBaseUrl);
    } catch {
      return validationFailed("الرابط الأساسي غير صالح");
    }
  }

  const modelsUrl = buildProviderUrl({ baseUrl: effectiveBaseUrl, preset: presetId }, "/models");
  let response;
  try {
    const safeFetch = createSafeFetch();
    response = await safeFetch(modelsUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch {
    return discoveryFailed(res);
  }
  if (!response.ok) {
    return discoveryFailed(res);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    return discoveryFailed(res);
  }
  const ids = extractModelIds(payload);
  if (!ids) {
    return discoveryFailed(res);
  }
  return res.json({ models: ids.map((id) => ({ id })) });
}

// Purpose values accepted as per-model overrides in a batch selection.
const BATCH_VALID_PURPOSES = ["chat-fast", "chat-strong"];

/**
 * Batch-creates one provider per selected model, in selection order:
 * name "<name> - <modelId>", priority 100 + index, the preset's rate-limit/
 * budget defaults, normalized+SSRF-validated base URL (via the registry),
 * and purpose = defaultPurposeForModel(modelId, preset) unless the request
 * overrides it per model. Accepts `models` as string[] or { id, purpose? }[].
 * Per-model failures land in `failed` (PROVIDER_NAME_TAKEN /
 * INVALID_BASE_URL); the response is 201 when anything was created, 409 when
 * name collisions blocked everything, 400 otherwise. The key is never
 * echoed; unexpected (server-side) errors fail the whole request as 500.
 * @param {Object} req - Express request (body: { tenantId, preset, baseUrl?, apiKey, name, models })
 * @param {Object} res - Express response
 * @returns {Promise<Object>} 201 { providers, failed } | 409 | 400
 */
export async function batchCreateProvidersHandler(req, res) {
  const body = req.body || {};
  const tenantId = String(body.tenantId ?? "").trim();
  const presetId = String(body.preset ?? "").trim();
  const apiKey = body.apiKey === undefined || body.apiKey === null ? "" : String(body.apiKey);
  const rawBaseUrl = String(body.baseUrl ?? "").trim();
  const name = String(body.name ?? "").trim();

  const validationFailed = (message) =>
    res.status(400).json({ error: { code: "VALIDATION_FAILED", message } });

  if (!presetId || !Object.prototype.hasOwnProperty.call(PROVIDER_PRESETS, presetId)) {
    return validationFailed("مزود غير صالح");
  }
  if (!apiKey) {
    return validationFailed("مفتاح API مطلوب");
  }
  if (!name) {
    return validationFailed("اسم المجموعة مطلوب");
  }
  if (invalidProviderName(name)) {
    return validationFailed(PROVIDER_NAME_INVALID_MESSAGE);
  }
  if (!Array.isArray(body.models) || body.models.length === 0) {
    return validationFailed("اختار موديل واحد على الأقل");
  }

  // Normalize the selection: accept both string[] and { id, purpose? }[].
  const selections = [];
  for (const item of body.models) {
    let id;
    let purpose;
    if (typeof item === "string") {
      id = item.trim();
    } else if (item && typeof item === "object" && typeof item.id === "string") {
      id = item.id.trim();
      if (item.purpose !== undefined && item.purpose !== null && item.purpose !== "") {
        purpose = String(item.purpose).trim();
        if (!BATCH_VALID_PURPOSES.includes(purpose)) {
          return validationFailed("نوع استخدام غير صالح");
        }
      }
    } else {
      return validationFailed("قائمة الموديلات غير صالحة");
    }
    if (!id) {
      return validationFailed("قائمة الموديلات غير صالحة");
    }
    selections.push({ id, purpose });
  }

  const preset = getPreset(presetId);
  const baseUrl = presetId === "custom" ? rawBaseUrl : preset.baseUrl;
  if (!baseUrl) {
    return validationFailed("الرابط الأساسي مطلوب للمزود المخصص");
  }

  const providers = [];
  const failed = [];
  try {
    for (let index = 0; index < selections.length; index++) {
      const { id: modelId, purpose } = selections[index];
      try {
        const provider = await getRegistry().create({
          tenantId,
          name: `${name} - ${modelId}`,
          baseUrl,
          model: modelId,
          apiKey,
          preset: presetId,
          // undefined → the registry applies defaultPurposeForModel(modelId, preset).
          purpose,
          priority: 100 + index,
          rateLimitRpm: preset.defaults.rateLimitRpm,
          rateLimitTpm: preset.defaults.rateLimitTpm,
          monthlyBudgetUsd: preset.defaults.monthlyBudgetUsd,
        });
        providers.push(provider);
      } catch (err) {
        const message = String(err?.message || "");
        const code = message.includes("already exists")
          ? "PROVIDER_NAME_TAKEN"
          : message.includes("Invalid baseUrl")
            ? "INVALID_BASE_URL"
            : null;
        if (!code) throw err; // Unexpected (DB/encryption) — fail the whole request.
        failed.push({ model: modelId, error: code });
      }
    }
  } catch (err) {
    return res.status(500).json(sanitizeError(err));
  }

  if (providers.length > 0) {
    return res.status(201).json({ providers, failed });
  }
  // Nothing was created: 409 when name collisions blocked everything, else 400.
  const nameTaken = failed.some((entry) => entry.error === "PROVIDER_NAME_TAKEN");
  return res.status(nameTaken ? 409 : 400).json({
    error: {
      code: failed[0]?.error || "BATCH_FAILED",
      message: nameTaken
        ? "الأسماء المطلوبة موجودة بالفعل — جرّب اسمًا آخر."
        : "تعذّرت إضافة الموديلات — حاول مرة أخرى.",
    },
    providers: [],
    failed,
  });
}

// Apply admin auth to every exported handler.
export const listProviders = (req, res) => requireAdmin(req, res, () => listProvidersHandler(req, res));
export const listEvents = (req, res) => requireAdmin(req, res, () => listEventsHandler(req, res));
export const createProvider = (req, res) => requireAdmin(req, res, () => createProviderHandler(req, res));
export const updateProvider = (req, res) => requireAdmin(req, res, () => updateProviderHandler(req, res));
export const deleteProvider = (req, res) => requireAdmin(req, res, () => deleteProviderHandler(req, res));
export const testConnection = (req, res) => requireAdmin(req, res, () => testConnectionHandler(req, res));
export const listPresets = (req, res) => requireAdmin(req, res, () => listPresetsHandler(req, res));
export const discoverModels = (req, res) => requireAdmin(req, res, () => discoverModelsHandler(req, res));
export const batchCreateProviders = (req, res) => requireAdmin(req, res, () => batchCreateProvidersHandler(req, res));