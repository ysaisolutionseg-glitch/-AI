// Multi-tenant foundation — tenant store + config resolution.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(projectRoot, "data");
const TENANTS_FILE = path.join(DATA_DIR, "tenants.json");

/**
 * Default tenant identifier used for the in-house demo client.
 */
export const DEFAULT_TENANT_ID = "demo";

/**
 * Default tenant — "YS AI Solutions Demo" for the internal demo.
 */
export const DEFAULT_TENANT = {
  id: DEFAULT_TENANT_ID,
  name: "YS AI Solutions Demo",
  slug: "ys-ai-solutions-demo",
  config: {
    primaryColor: "#1a2332",
    accentColor: "#d4af37",
    greeting: "",
    logo: "",
    phone: "",
    email: "",
    googleSheetId: "",
    webhookUrl: "",
    webhookSecret: "",
  },
  status: "active",
  createdAt: new Date().toISOString(),
  subscription: "trial",
};

/**
 * Read all tenants from the local JSON store.
 *
 * @returns {Array<object>}
 */
function readTenants() {
  try {
    const raw = fs.readFileSync(TENANTS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
  }
  return [DEFAULT_TENANT];
}

/**
 * Persist the tenants list to the local JSON store.
 *
 * @param {Array<object>} tenants
 */
function writeTenants(tenants) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(TENANTS_FILE, JSON.stringify(tenants, null, 2));
}

/**
 * Ensure the default demo tenant exists in the store.
 *
 * @returns {object}
 */
export function ensureDefaultTenant() {
  const tenants = readTenants();
  const existing = tenants.find((t) => t?.id === DEFAULT_TENANT_ID);
  if (existing) {
    return existing;
  }
  writeTenants([DEFAULT_TENANT]);
  return DEFAULT_TENANT;
}

/**
 * List all tenants.
 *
 * @returns {Array<object>}
 */
export function listTenants() {
  return readTenants();
}

/**
 * Get a tenant by its id.
 *
 * @param {string} id
 * @returns {object | null}
 */
export function getTenantById(id) {
  const tenantId = String(id || "");
  if (!tenantId) return null;
  return readTenants().find((t) => t?.id === tenantId) || null;
}

/**
 * Get a tenant by its slug.
 *
 * @param {string} slug
 * @returns {object | null}
 */
export function getTenantBySlug(slug) {
  const tenantSlug = String(slug || "");
  if (!tenantSlug) return null;
  return readTenants().find((t) => t?.slug === tenantSlug) || null;
}

/**
 * Get a tenant by client id (id or slug).
 *
 * @param {string} clientId
 * @returns {object | null}
 */
export function getTenantByClientId(clientId) {
  const id = String(clientId || "");
  if (!id) return null;
  const tenants = readTenants();
  return tenants.find((t) => t?.id === id) || tenants.find((t) => t?.slug === id) || null;
}

/**
 * Create a new tenant.
 *
 * @param {object} params
 * @param {string} params.name
 * @param {string} params.slug
 * @param {object} params.config
 * @param {string} params.status
 * @param {string} params.subscription
 * @returns {object}
 */
export function createTenant({ name, slug, config, status, subscription }) {
  const tenants = readTenants();
  const tenant = {
    id: `tenant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: String(name || "Untitled Agency"),
    slug: String(slug || `agency-${Date.now()}`),
    config: { ...DEFAULT_TENANT.config, ...(config || {}) },
    status: status || "active",
    createdAt: new Date().toISOString(),
    subscription: subscription || "trial",
  };
  tenants.push(tenant);
  writeTenants(tenants);
  return tenant;
}

/**
 * Update an existing tenant by id.
 *
 * @param {string} id
 * @param {object} patch
 * @returns {object | null}
 */
export function updateTenant(id, patch) {
  const tenants = readTenants();
  const index = tenants.findIndex((t) => t?.id === id);
  if (index === -1) {
    return null;
  }
  const current = tenants[index];
  const next = {
    ...current,
    ...patch,
    id: current.id,
    config: { ...current.config, ...(patch?.config || {}) },
  };
  tenants[index] = next;
  writeTenants(tenants);
  return next;
}

/**
 * Resolve the public config for a tenant client.
 *
 * @param {string} clientId
 * @returns {object | null}
 */
export function getTenantConfig(clientId) {
  const tenant = getTenantByClientId(clientId);
  if (!tenant) {
    return null;
  }
  if (tenant.status !== "active") {
    return null;
  }
  return {
    clientId: tenant.id,
    tenantId: tenant.id,
    name: tenant.name,
    primaryColor: tenant.config?.primaryColor || "#1a2332",
    accentColor: tenant.config?.accentColor || "#d4af37",
    greeting: tenant.config?.greeting || "",
    logo: tenant.config?.logo || "",
    phone: tenant.config?.phone || "",
    email: tenant.config?.email || "",
    googleSheetId: tenant.config?.googleSheetId || "",
    webhookUrl: tenant.config?.webhookUrl || "",
    webhookSecret: tenant.config?.webhookSecret || "",
    status: tenant.status,
    subscription: tenant.subscription,
  };
}
