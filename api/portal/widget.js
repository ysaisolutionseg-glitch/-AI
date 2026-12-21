// Tenant-scoped widget config + allowed origins for the client portal.
//
// tenantId comes from the portal session only (req.portalUser, attached by
// requireTenantUser) — never from the body or query. Origins follow the same
// storage path as the admin origins API (tenants.allowed_origins + the origin
// cache in lib/security.js), but validation is stricter: public https URLs
// only, via the existing validatePublicUrl guard (the same one webhook URLs
// and AI provider endpoints use).

import { config } from "../../lib/config.js";
import { getTenantById, updateTenant } from "../../lib/db-service.js";
import { clearOriginCache } from "../../lib/security.js";
import { buildEmbedCode } from "../../lib/tenant-onboarding.js";
import { validatePublicUrl } from "../../lib/url-safety.js";

const TENANT_NOT_FOUND_MESSAGE = "عميل غير موجود";

// Origins are stored as-is (scheme + host, optionally a path); the length cap
// matches the admin origins endpoint.
const MAX_ORIGIN_LENGTH = 255;

/**
 * GET /api/portal/widget
 *
 * The session tenant's widget identity. Response:
 * `{ clientId, origins, snippet }` where snippet is the exact embed string
 * `<script src=".../widget/embed.js" data-bot-id="...">` — consumed verbatim
 * by the portal UI (Task 7). The snippet carries the tenant's clientId (its
 * id): the widget resolves its tenant by clientId with the slug as fallback
 * (getTenantByClientId), so the id is the canonical value.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalWidgetHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: TENANT_NOT_FOUND_MESSAGE } });
  }
  const origins = Array.isArray(tenant.allowedOrigins) ? tenant.allowedOrigins : [];
  const snippet = buildEmbedCode({ slug: tenant.id, baseUrl: config.appUrl });
  return res.json({ clientId: tenant.id, origins, snippet });
}

/**
 * PUT /api/portal/origins  { origins: string[] }
 *
 * Replaces the session tenant's allowed widget origins. Every entry must be
 * a public https URL (validatePublicUrl: https only, no credentials, no
 * private/reserved addresses); the first offending entry is reported. Failed
 * saves change nothing. The origin cache is cleared so new origins take
 * effect immediately, exactly like the admin origins endpoint.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalOriginsUpdateHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: TENANT_NOT_FOUND_MESSAGE } });
  }
  const origins = Array.isArray(req.body?.origins)
    ? req.body.origins.map((origin) => String(origin).trim()).filter(Boolean)
    : [];
  const invalid = [];
  for (const origin of origins) {
    if (origin.length > MAX_ORIGIN_LENGTH) {
      invalid.push(origin);
      continue;
    }
    try {
      await validatePublicUrl(origin);
    } catch {
      invalid.push(origin);
    }
  }
  if (invalid.length > 0) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing: ["origins"], invalid },
    });
  }
  const updated = await updateTenant(tenant.id, { allowedOrigins: origins });
  clearOriginCache();
  return res.json({ allowedOrigins: updated?.allowedOrigins || [] });
}