// Security middleware — helmet configuration + CORS policy.

import helmet from "helmet";
import { isDatabaseConfigured, query } from "./database.js";

/**
 * Create the helmet security middleware.
 *
 * @returns {import("helmet").HelmetOptions}
 */
export function securityMiddleware() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        // Kept in sync with vercel.json so edge-served HTML and function
        // responses enforce the same policy (see the route headers there).
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        // Remote (https) logos are allowed on per-client landing pages.
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "https://*.neon.tech"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: process.env.NODE_ENV === "production" ? { maxAge: 31536000, includeSubDomains: true } : false,
    noSniff: true,
    ieNoOpen: true,
    dnsPrefetchControl: { allow: false },
  });
}

/**
 * Check whether an origin is allowed.
 *
 * @param {string} origin
 * @returns {boolean}
 */
export function isOriginAllowed(origin) {
  if (!origin) return true;
  const allowedOrigins = [
    `http://localhost:${process.env.PORT || 3000}`,
    "http://localhost:3000",
  ];
  const extra = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (process.env.APP_URL) {
    extra.push(String(process.env.APP_URL).trim().replace(/\/+$/, ""));
  }
  const origins = [...allowedOrigins, ...extra];
  return origins.includes(origin);
}

const tenantOriginCache = new Map();
const TENANT_ORIGIN_TTL_MS = 30_000;

/**
 * Drop the cached tenant-origin decisions (called after an origin update).
 */
export function clearOriginCache() {
  tenantOriginCache.clear();
}

/**
 * Check whether an active tenant registered this origin for its widget.
 *
 * @param {string} origin
 * @returns {Promise<boolean>}
 */
export async function isTenantOriginAllowed(origin) {
  if (!origin) return true;
  const cached = tenantOriginCache.get(origin);
  if (cached && cached.expiresAt > Date.now()) return cached.allowed;
  let allowed = false;
  if (isDatabaseConfigured()) {
    try {
      const result = await query(
        `SELECT 1 FROM tenants
         WHERE status = 'active' AND allowed_origins @> $1::jsonb
         LIMIT 1`,
        [JSON.stringify([origin])],
      );
      allowed = (result?.rows?.length || 0) > 0;
    } catch {
      allowed = false;
    }
  }
  tenantOriginCache.set(origin, { allowed, expiresAt: Date.now() + TENANT_ORIGIN_TTL_MS });
  return allowed;
}

/**
 * Full CORS origin check: platform allowlist first, then tenant widget origins.
 *
 * @param {string} origin
 * @returns {Promise<boolean>}
 */
export async function isOriginAllowedAsync(origin) {
  if (!origin) return true;
  if (isOriginAllowed(origin)) return true;
  return isTenantOriginAllowed(origin);
}

export function corsOptions() {
  return {
    origin: (origin, callback) => {
      isOriginAllowedAsync(origin)
        .then((allowed) => callback(null, allowed))
        .catch(() => callback(null, false));
    },
    methods: ["GET", "POST", "PATCH", "DELETE"],
    credentials: true,
  };
}
