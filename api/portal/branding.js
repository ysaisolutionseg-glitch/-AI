// Tenant branding for the client portal.
//
// The tenant's config colors and logo are validated here, server-side, so
// the portal page can apply them safely: colors only to CSS custom
// properties and the logo only to an <img src>. Anything malformed falls
// back to the platform palette / no logo — a `javascript:` color or a
// non-https logo URL is ignored, never injected.

import { getTenantById } from "../../lib/db-service.js";

// Platform defaults (public/css/brand-tokens.css and the demo tenant).
const DEFAULT_PRIMARY_COLOR = "#14b8a6";
const DEFAULT_ACCENT_COLOR = "#f59e0b";
const FALLBACK_COMPANY_NAME = "YS Dalil";

// Only 6-digit hex colors are accepted; "red", "javascript:alert(1)" and
// every other shape fall back to the default.
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function safeColor(value, fallback) {
  return typeof value === "string" && HEX_COLOR_PATTERN.test(value) ? value : fallback;
}

function safeLogo(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * GET /api/portal/branding
 *
 * The session tenant's company identity for the portal shell. Response:
 * `{ companyName, logo, primaryColor, accentColor }` — consumed verbatim by
 * the portal UI (Task 7). Runs under requireTenantUser, so an unauthenticated
 * request answers 401 PORTAL_AUTH_REQUIRED before reaching this handler.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
export async function portalBrandingHandler(req, res) {
  const tenantId = String(req.portalUser?.tenantId || "");
  const tenant = await getTenantById(tenantId);
  const config = tenant && tenant.config && typeof tenant.config === "object" ? tenant.config : {};
  const name = String(tenant?.name ?? "").trim();
  return res.json({
    companyName: name || FALLBACK_COMPANY_NAME,
    logo: safeLogo(config.logo),
    primaryColor: safeColor(config.primaryColor, DEFAULT_PRIMARY_COLOR),
    accentColor: safeColor(config.accentColor, DEFAULT_ACCENT_COLOR),
  });
}
