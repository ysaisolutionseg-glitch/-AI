// Channel management API.
//
// Exposes the registered channels, lets an admin add/patch/delete the channel
// configs of one tenant, and sends a test message through a configured channel.
// Secrets never leave the server in clear text: they are masked on read and a
// masked value written back keeps the previously stored secret.

import {
  deleteChannelConfig,
  getChannelConfig,
  getChannelStats,
  getTenantById,
  listChannelConfigs,
  upsertChannelConfig,
} from "../lib/db-service.js";
import { getAllChannels, getChannel } from "../lib/channels/registry.js";

export const SECRET_FIELDS = ["botToken", "webhookSecret", "accessToken", "verifyToken", "appSecret"];
export const MASK = "********";

/**
 * Required secret fields per channel for webhook verification.
 * Enabling a channel requires these secrets to be present and non-empty.
 */
export const REQUIRED_WEBHOOK_SECRETS = {
  whatsapp: ["appSecret"],
  telegram: ["webhookSecret"],
};

/**
 * Validate that required webhook secrets are present when enabling a channel.
 *
 * @param {string} channel
 * @param {object} config
 * @param {boolean} enabled
 * @returns {{ok: boolean, error?: {code: string, message: string}}}
 */
export function validateChannelSecrets(channel, config, enabled) {
  if (!enabled) return { ok: true };
  const required = REQUIRED_WEBHOOK_SECRETS[channel];
  if (!required) return { ok: true };
  for (const field of required) {
    const value = config?.[field];
    if (value === undefined || value === null || String(value).trim() === "") {
      return {
        ok: false,
        error: {
          code: "VALIDATION_FAILED",
          message: `Channel "${channel}" requires ${field} to be enabled`,
        },
      };
    }
  }
  return { ok: true };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Replace every secret value with the mask. Non-object configs become `{}`.
 *
 * @param {object} config
 * @returns {object}
 */
export function maskConfig(config) {
  const source = isPlainObject(config) ? config : {};
  const masked = { ...source };
  for (const field of SECRET_FIELDS) {
    if (masked[field] !== undefined && masked[field] !== null && String(masked[field]) !== "") {
      masked[field] = MASK;
    }
  }
  return masked;
}

/**
 * Merge an incoming config over the stored one, dropping masked values so the
 * real secret is preserved.
 *
 * @param {object} stored
 * @param {object} incoming
 * @returns {object}
 */
export function mergeChannelConfig(stored, incoming) {
  const base = isPlainObject(stored) ? { ...stored } : {};
  if (!isPlainObject(incoming)) return base;
  for (const [key, value] of Object.entries(incoming)) {
    if (SECRET_FIELDS.includes(key) && value === MASK) continue;
    base[key] = value;
  }
  return base;
}

function serializeChannel(row) {
  return {
    id: row.id,
    tenantId: row.tenantId ?? row.tenant_id,
    channel: row.channel,
    config: maskConfig(row.config),
    enabled: Boolean(row.enabled),
    createdAt: row.createdAt ?? row.created_at ?? null,
    updatedAt: row.updatedAt ?? row.updated_at ?? null,
  };
}

async function resolveTenant(req, res) {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
    return null;
  }
  return tenant;
}

function resolvedChannelName(req) {
  return String(req.params.channel || "").trim().toLowerCase();
}

// ---- Public registry ------------------------------------------------------

/**
 * List the channels the server supports. Config is intentionally omitted.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function listChannelsHandler(req, res) {
  const channels = getAllChannels().map((adapter) => ({
    channel: adapter.name,
    capabilities: adapter.capabilities(),
  }));
  return res.json({ channels });
}

// ---- Tenant channel configuration ----------------------------------------

/**
 * List the tenant channels, always including the built-in web channel.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function tenantChannelsHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const rows = await listChannelConfigs(tenant.id);
  const byName = new Map(rows.map((row) => [row.channel, row]));
  const channels = [];

  for (const adapter of getAllChannels()) {
    const row = byName.get(adapter.name);
    const stats = await getChannelStats(tenant.id, adapter.name);
    channels.push({
      channel: adapter.name,
      exists: Boolean(row) || adapter.name === "web",
      enabled: row ? Boolean(row.enabled) : adapter.name === "web",
      config: maskConfig(row?.config || {}),
      capabilities: adapter.capabilities(),
      configured: row ? adapter.isConfigured(row.config || {}) : adapter.name === "web",
      stats,
      createdAt: row?.createdAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    });
  }

  return res.json({ tenantId: tenant.id, channels });
}

/**
 * Create a channel configuration.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function createTenantChannelHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const name = String(req.body?.channel || "").trim().toLowerCase();
  if (!name) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["channel"] } });
  }
  if (name === "web") {
    return res.status(400).json({
      error: { code: "CHANNEL_READ_ONLY", message: "القناة الأساسية للموقع لا تحتاج إعداد" },
    });
  }
  const adapter = getChannel(name);
  if (!adapter) {
    return res.status(404).json({ error: { code: "CHANNEL_NOT_FOUND", channel: name } });
  }

  const existing = await getChannelConfig(tenant.id, name);
  if (existing) {
    return res.status(409).json({ error: { code: "CHANNEL_EXISTS", channel: name } });
  }

  const config = mergeChannelConfig({}, req.body?.config);
  const enabled = req.body?.enabled === undefined ? true : Boolean(req.body.enabled);
  const validation = validateChannelSecrets(name, config, enabled);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }
  const row = await upsertChannelConfig(tenant.id, name, {
    config,
    enabled,
  });

  return res.status(201).json({ channel: serializeChannel(row) });
}

/**
 * Patch a channel configuration (config and/or enabled).
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function updateTenantChannelHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const name = resolvedChannelName(req);
  const existing = await getChannelConfig(tenant.id, name);
  if (!existing) {
    return res.status(404).json({ error: { code: "CHANNEL_NOT_CONFIGURED", channel: name } });
  }

  const patch = {};
  if (req.body?.config !== undefined) {
    patch.config = mergeChannelConfig(existing.config, req.body.config);
  }
  if (req.body?.enabled !== undefined) {
    patch.enabled = Boolean(req.body.enabled);
  }

  const configToValidate = patch.config ?? existing.config;
  const enabledToValidate = patch.enabled ?? existing.enabled;
  const validation = validateChannelSecrets(name, configToValidate, enabledToValidate);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  const row = await upsertChannelConfig(tenant.id, name, patch);
  return res.json({ channel: serializeChannel(row) });
}

/**
 * Delete a channel configuration.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function deleteTenantChannelHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const name = resolvedChannelName(req);
  const existing = await getChannelConfig(tenant.id, name);
  if (!existing) {
    return res.status(404).json({ error: { code: "CHANNEL_NOT_CONFIGURED", channel: name } });
  }

  const result = await deleteChannelConfig(tenant.id, name);
  return res.json({ deleted: Boolean(result.deleted), channel: name });
}

/**
 * Send a test message through a configured channel.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function testChannelHandler(req, res) {
  const name = resolvedChannelName(req);
  const adapter = getChannel(name);
  if (!adapter) {
    return res.status(404).json({ error: { code: "CHANNEL_NOT_FOUND", channel: name } });
  }

  const tenantId = String(req.body?.tenantId || req.query?.tenantId || "").trim();
  if (!tenantId) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["tenantId"] } });
  }
  const existing = await getChannelConfig(tenantId, name);
  if (!existing || !existing.enabled) {
    return res.json({
      success: false,
      skipped: true,
      error: `${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_NOT_CONFIGURED`,
    });
  }

  const externalUserId = String(req.body?.externalUserId || "").trim();
  if (!externalUserId) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["externalUserId"] } });
  }

  const message = String(req.body?.message || "رسالة تجريبية من YS AI Solutions").trim();
  const result = await adapter.send({
    externalUserId,
    message,
    quickReplies: null,
    config: existing.config || {},
  });
  return res.json({
    success: Boolean(result?.success),
    skipped: Boolean(result?.skipped),
    messageId: result?.messageId || null,
    error: result?.error || null,
  });
}
