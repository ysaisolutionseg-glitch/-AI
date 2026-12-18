// Catalog v1: Structured search for projects and units.
// Uses available indexes; Arabic text search via Postgres tsvector/trigram.

import { query, isDatabaseConfigured } from "../database.js";
import { resolveTenantId } from "../db-service.js";
import * as memory from "../memory-store.js";

/**
 * Search units with structured filters.
 *
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} [params.projectId]
 * @param {string} [params.propertyType]
 * @param {string} [params.purpose]
 * @param {number} [params.minPrice]
 * @param {number} [params.maxPrice]
 * @param {number} [params.minArea]
 * @param {number} [params.maxArea]
 * @param {number} [params.bedrooms]
 * @param {number} [params.bathrooms]
 * @param {string} [params.availability]
 * @param {string} [params.locationText]
 * @param {number} [params.limit=20]
 * @param {number} [params.offset=0]
 * @returns {Promise<{units: object[], total: number}>}
 */
export async function searchUnits({
  tenantId,
  projectId,
  propertyType,
  purpose,
  minPrice,
  maxPrice,
  minArea,
  maxArea,
  bedrooms,
  bathrooms,
  availability,
  locationText,
  limit = 20,
  offset = 0,
} = {}) {
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.searchUnits({
      tenantId: resolvedTenantId,
      projectId,
      propertyType,
      purpose,
      minPrice,
      maxPrice,
      minArea,
      maxArea,
      bedrooms,
      bathrooms,
      availability,
      locationText,
      limit,
      offset,
    });
  }

  const conditions = ["tenant_id = $1"];
  const params = [resolvedTenantId];
  let paramIndex = 1;

  if (projectId) {
    params.push(projectId);
    conditions.push(`project_id = $${++paramIndex}`);
  }

  if (propertyType) {
    params.push(propertyType);
    conditions.push(`property_type = $${++paramIndex}`);
  }

  if (purpose) {
    params.push(purpose);
    conditions.push(`purpose = $${++paramIndex}`);
  }

  if (minPrice !== undefined && minPrice !== null) {
    params.push(minPrice);
    conditions.push(`price >= $${++paramIndex}`);
  }

  if (maxPrice !== undefined && maxPrice !== null) {
    params.push(maxPrice);
    conditions.push(`price <= $${++paramIndex}`);
  }

  if (minArea !== undefined && minArea !== null) {
    params.push(minArea);
    conditions.push(`area_m2 >= $${++paramIndex}`);
  }

  if (maxArea !== undefined && maxArea !== null) {
    params.push(maxArea);
    conditions.push(`area_m2 <= $${++paramIndex}`);
  }

  if (bedrooms !== undefined && bedrooms !== null) {
    params.push(bedrooms);
    conditions.push(`bedrooms = $${++paramIndex}`);
  }

  if (bathrooms !== undefined && bathrooms !== null) {
    params.push(bathrooms);
    conditions.push(`bathrooms = $${++paramIndex}`);
  }

  if (availability) {
    params.push(availability);
    conditions.push(`availability = $${++paramIndex}`);
  }

  if (locationText) {
    // Arabic text search using tsvector with trigram fallback
    params.push(locationText);
    conditions.push(`to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '')) @@ plainto_tsquery('arabic', $${++paramIndex})`);
  }

  const whereClause = conditions.join(" AND ");
  
  // Count total
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM units WHERE ${whereClause}`,
    params
  );
  const total = Number(countResult?.rows?.[0]?.total || 0);

  // Paginated results
  params.push(Math.max(1, Math.min(Number(limit) || 20, 100)));
  params.push(Math.max(0, Number(offset) || 0));
  
  const dataResult = await query(
    `SELECT id, tenant_id, project_id, external_id, name, property_type, purpose,
            area_m2, bedrooms, bathrooms, finishing, price, down_payment_pct,
            installment_years, installment_freq, maturity_payments, availability,
            description, created_at, updated_at
     FROM units
     WHERE ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const units = (dataResult?.rows || []).map(mapUnitRow);
  return { units, total };
}

/**
 * Search projects with basic filters.
 *
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} [params.status]
 * @param {string} [params.locationText]
 * @param {number} [params.limit=20]
 * @param {number} [params.offset=0]
 * @returns {Promise<{projects: object[], total: number}>}
 */
export async function searchProjects({
  tenantId,
  status,
  locationText,
  limit = 20,
  offset = 0,
} = {}) {
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.searchProjects({
      tenantId: resolvedTenantId,
      status,
      locationText,
      limit,
      offset,
    });
  }

  const conditions = ["tenant_id = $1"];
  const params = [resolvedTenantId];
  let paramIndex = 1;

  if (status) {
    params.push(status);
    conditions.push(`status = $${++paramIndex}`);
  }

  if (locationText) {
    params.push(locationText);
    conditions.push(`to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce(location, '')) @@ plainto_tsquery('arabic', $${++paramIndex})`);
  }

  const whereClause = conditions.join(" AND ");
  
  const countResult = await query(
    `SELECT COUNT(*)::int AS total FROM projects WHERE ${whereClause}`,
    params
  );
  const total = Number(countResult?.rows?.[0]?.total || 0);

  params.push(Math.max(1, Math.min(Number(limit) || 20, 100)));
  params.push(Math.max(0, Number(offset) || 0));
  
  const dataResult = await query(
    `SELECT id, tenant_id, name, slug, description, location, developer, status, created_at, updated_at
     FROM projects
     WHERE ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const projects = (dataResult?.rows || []).map(mapProjectRow);
  return { projects, total };
}

/**
 * Get a single unit by external_id.
 *
 * @param {string} tenantId
 * @param {string} externalId
 * @returns {Promise<object|null>}
 */
export async function getUnitByExternalId(tenantId, externalId) {
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.getUnitByExternalId(resolvedTenantId, externalId);
  }

  const result = await query(
    `SELECT id, tenant_id, project_id, external_id, name, property_type, purpose,
            area_m2, bedrooms, bathrooms, finishing, price, down_payment_pct,
            installment_years, installment_freq, maturity_payments, availability,
            description, created_at, updated_at
     FROM units
     WHERE tenant_id = $1 AND external_id = $2
     LIMIT 1`,
    [resolvedTenantId, externalId]
  );

  return mapUnitRow(result?.rows?.[0] || null);
}

/**
 * Get multiple units by external_ids.
 *
 * @param {string} tenantId
 * @param {string[]} externalIds
 * @returns {Promise<object[]>}
 */
export async function getUnitsByExternalIds(tenantId, externalIds) {
  if (!externalIds?.length) return [];
  
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.getUnitsByExternalIds(resolvedTenantId, externalIds);
  }

  const placeholders = externalIds.map((_, i) => `$${i + 2}`).join(",");
  const result = await query(
    `SELECT id, tenant_id, project_id, external_id, name, property_type, purpose,
            area_m2, bedrooms, bathrooms, finishing, price, down_payment_pct,
            installment_years, installment_freq, maturity_payments, availability,
            description, created_at, updated_at
     FROM units
     WHERE tenant_id = $1 AND external_id IN (${placeholders})`,
    [resolvedTenantId, ...externalIds]
  );

  return (result?.rows || []).map(mapUnitRow);
}

/**
 * Get a single project by id.
 *
 * @param {string} tenantId
 * @param {string} projectId
 * @returns {Promise<object|null>}
 */
export async function getProjectById(tenantId, projectId) {
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.getProjectById(resolvedTenantId, projectId);
  }

  const result = await query(
    `SELECT id, tenant_id, name, slug, description, location, developer, status, created_at, updated_at
     FROM projects
     WHERE tenant_id = $1 AND id = $2
     LIMIT 1`,
    [resolvedTenantId, projectId]
  );

  return mapProjectRow(result?.rows?.[0] || null);
}

/**
 * Get a project by slug.
 *
 * @param {string} tenantId
 * @param {string} slug
 * @returns {Promise<object|null>}
 */
export async function getProjectBySlug(tenantId, slug) {
  const resolvedTenantId = resolveTenantId(tenantId);
  
  if (!isDatabaseConfigured()) {
    return memory.getProjectBySlug(resolvedTenantId, slug);
  }

  const result = await query(
    `SELECT id, tenant_id, name, slug, description, location, developer, status, created_at, updated_at
     FROM projects
     WHERE tenant_id = $1 AND slug = $2
     LIMIT 1`,
    [resolvedTenantId, slug]
  );

  return mapProjectRow(result?.rows?.[0] || null);
}

// Row mappers

function mapUnitRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    projectId: row.project_id,
    externalId: row.external_id,
    name: row.name,
    propertyType: row.property_type,
    purpose: row.purpose,
    areaM2: row.area_m2 ? Number(row.area_m2) : null,
    bedrooms: row.bedrooms ? Number(row.bedrooms) : null,
    bathrooms: row.bathrooms ? Number(row.bathrooms) : null,
    finishing: row.finishing,
    price: row.price ? Number(row.price) : null,
    downPaymentPct: row.down_payment_pct ? Number(row.down_payment_pct) : null,
    installmentYears: row.installment_years ? Number(row.installment_years) : null,
    installmentFreq: row.installment_freq,
    maturityPayments: row.maturity_payments || [],
    availability: row.availability,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    location: row.location,
    developer: row.developer,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}