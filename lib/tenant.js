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
 * Create a new tenant.
 *
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function createTenant(tenant) {
  return dbCreateTenant(tenant);
}

/**
 * Update an existing tenant by id.
 *
 * @param {string} id
 * @param {object} patch
 * @returns {Promise<object | null>}
 */
export async function updateTenant(id, patch) {
  return dbUpdateTenant(id, patch);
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
