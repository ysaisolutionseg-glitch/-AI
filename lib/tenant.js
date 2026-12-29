// Multi-tenant foundation — tenant store + config resolution.
// Backed by the database service (PostgreSQL / Neon) when DATABASE_URL is set,
// with the in-memory fallback store otherwise.

import {
  getTenantByClientId as dbGetTenantByClientId,
  getTenantById as dbGetTenantById,
  getTenantBySlug as dbGetTenantBySlug,
  listTenants as dbListTenants,
  createTenant as dbCreateTenant,
  updateTenant as dbUpdateTenant,
  getTenantConfig as dbGetTenantConfig,
} from "./db-service.js";
import { DEFAULT_TENANT, DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from "./tenant-defaults.js";
import { createTtlCache } from "./cache.js";

/**
 * Default tenant identifier used for the in-house demo client.
 */
export { DEFAULT_TENANT_ID };
export { DEFAULT_TENANT, DEFAULT_TENANT_SLUG };

/**
 * List all tenants.
 *
 * @returns {Promise<Array<object>>}
 */
export async function listTenants() {
  return dbListTenants();
}

/**
 * Get a tenant by its id.
 *
 * @param {string} id
 * @returns {Promise<object | null>}
 */
export async function getTenantById(id) {
  return dbGetTenantById(id);
}

/**
 * Get a tenant by its slug.
 *
 * @param {string} slug
 * @returns {Promise<object | null>}
 */
export async function getTenantBySlug(slug) {
  return dbGetTenantBySlug(slug);
}

/**
 * Get a tenant by client id (id or slug).
 *
 * @param {string} clientId
 * @returns {Promise<object | null>}
 */
export async function getTenantByClientId(clientId) {
  return dbGetTenantByClientId(clientId);
}

/**
 * Create a new tenant. Invalidates any cached config miss for the new tenant
 * so a clientId resolved before the tenant existed stops answering null.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function createTenant(tenant) {
  const created = await dbCreateTenant(tenant);
  invalidateTenantConfigCache(created?.id);
  if (created?.slug && created.slug !== created?.id) {
    invalidateTenantConfigCache(created.slug);
  }
  return created;
}

/**
 * Update an existing tenant by id. Invalidates the cached config so the next
 * read sees the new values.
 *
 * @param {string} id
 * @param {object} patch
 * @returns {Promise<object | null>}
 */
export async function updateTenant(id, patch) {
  const updated = await dbUpdateTenant(id, patch);
  invalidateTenantConfigCache(id);
  if (updated?.slug && updated.slug !== id) {
    invalidateTenantConfigCache(updated.slug);
  }
  return updated;
}

/**
 * Resolve the public config for a tenant client.
 *
 * @param {string} clientId
 * @returns {Promise<object | null>}
 */
export async function getTenantConfig(clientId) {
  return dbGetTenantConfig(clientId);
}

// ---- Cached tenant config resolution (chat round-trip reduction) -------------

// The chat path resolves tenant config several times per message; a bounded
// short-TTL cache cuts the repeated tenant-row reads. Misses (null) are
// cached too so clientId enumeration cannot amplify into one DB query per
// request. Mutations through this module invalidate the cache. The uncached
// getTenantConfig export is untouched for existing callers.
export const TENANT_CONFIG_CACHE_TTL_MS = 45_000;

const TENANT_CONFIG_KEY_PREFIX = "tenant-config:";
const tenantConfigCache = createTtlCache({
  maxEntries: 500,
  ttlMs: TENANT_CONFIG_CACHE_TTL_MS,
});

/**
 * Drop cached tenant configs. With an id/slug only that tenant's entry is
 * dropped; without one, every entry is cleared.
 *
 * @param {string} [clientId]
 */
export function invalidateTenantConfigCache(clientId) {
  if (clientId === undefined || clientId === null || clientId === "") {
    tenantConfigCache.clear();
    return;
  }
  tenantConfigCache.delete(TENANT_CONFIG_KEY_PREFIX + String(clientId));
}

/**
 * getTenantConfig behind a bounded 45s TTL cache. Same contract (config
 * object or null); null misses are cached.
 *
 * @param {string} clientId
 * @returns {Promise<object | null>}
 */
export async function getTenantConfigCached(clientId) {
  const key = TENANT_CONFIG_KEY_PREFIX + String(clientId ?? "");
  const cached = tenantConfigCache.get(key);
  if (cached !== undefined) return cached;
  const config = await dbGetTenantConfig(clientId);
  const value = config ?? null;
  tenantConfigCache.set(key, value);
  return value;
}
