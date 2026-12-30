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

/**
 * Platform allowlist only: APP_URL, ALLOWED_ORIGINS and localhost dev.
 * Tenant-registered widget origins are intentionally NOT included here — they
 * are allowed on public widget/chat endpoints only (see the CORS split in
 * src/server.js).
 *
 * @param {string} origin
 * @returns {boolean}
 */
export function isPlatformOrigin(origin) {
  return isOriginAllowed(origin);
}

const TENANT_ORIGIN_TTL_MS = 5 * 60 * 1000; // ~5 minutes
const TENANT_ORIGIN_CACHE_MAX = 1_000;

/**
 * Bounded TTL/LRU cache for tenant-origin decisions.
 *
 * Evicts the oldest entry when full (caps memory at ~1,000 entries) and
 * lazily drops expired entries on read (~5 min TTL). Reads promote an entry
 * to most-recently-used so a hot origin stays cached.
 */
class TenantOriginCache {
  constructor() {
    this.map = new Map();
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    // LRU promotion
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.allowed;
  }

  set(key, allowed) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= TENANT_ORIGIN_CACHE_MAX) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) {
        this.map.delete(oldest);
      }
    }
    this.map.set(key, { allowed, expiresAt: Date.now() + TENANT_ORIGIN_TTL_MS });
  }

  clear() {
    this.map.clear();
  }

  size() {
    return this.map.size;
  }
}

const tenantOriginCache = new TenantOriginCache();

/**
 * Drop the cached tenant-origin decisions (called after an origin update).
 */
export function clearOriginCache() {
  tenantOriginCache.clear();
}

/**
 * Validate an Origin header value before touching the cache or the database.
 *
 * - Must parse as a URL
 * - Must be a bare origin (`new URL(input).origin === input`): no path/query/hash
 * - `https:` any host; `http:` only `localhost[:port]` (dev)
 * - length <= 200
 *
 * Invalid origins skip the DB AND the cache entirely: the callers return
 * false immediately without a cache write, so a flood of distinct malformed
 * origins can neither amplify into unbounded cache/DB growth nor evict the
 * cached verdicts of legitimate origins.
 *
 * @param {string} origin
 * @returns {boolean}
 */
function isOriginInputValid(origin) {
  if (typeof origin !== "string" || origin.length === 0 || origin.length > 200) return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  // Bare origin only: no path, query or fragment
  if (parsed.origin !== origin) return false;
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol === "http:" && parsed.hostname === "localhost") return true;
  return false;
}

/**
 * Check whether an active tenant registered this origin for its widget.
 * Legacy function - checks across all active tenants (used by CORS).
 *
 * @param {string} origin
 * @returns {Promise<boolean>}
 */
export async function isTenantOriginAllowed(origin) {
  if (!origin) return true;
  if (!isOriginInputValid(origin)) {
    // Reject immediately WITHOUT a cache write: invalid origins never hit
    // the DB, and caching them would let a flood of distinct malformed
    // origins evict legitimate cached verdicts (bounded LRU).
    return false;
  }
  const cached = tenantOriginCache.get(origin);
  if (cached !== null) return cached;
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
  tenantOriginCache.set(origin, allowed);
  return allowed;
}

/**
 * Check whether a specific active tenant allows this origin.
 * Queries ONLY the given tenant's allowed_origins; no any-tenant fallback.
 * Cache keyed by (tenantId, origin) pair to prevent cross-tenant cache bypass.
 *
 * @param {string} origin
 * @param {string} tenantId
 * @returns {Promise<boolean>}
 */
export async function isTenantOriginAllowedForClient(origin, tenantId) {
  if (!origin || !tenantId) return false;
  const cacheKey = `${tenantId}:${origin}`;
  if (!isOriginInputValid(origin)) {
    // Reject immediately WITHOUT a cache write (see isTenantOriginAllowed):
    // invalid origins must not evict valid tenant-scoped verdicts.
    return false;
  }
  const cached = tenantOriginCache.get(cacheKey);
  if (cached !== null) return cached;
  let allowed = false;
  if (isDatabaseConfigured()) {
    try {
      const result = await query(
        `SELECT 1 FROM tenants
         WHERE id = $1 AND status = 'active' AND allowed_origins @> $2::jsonb
         LIMIT 1`,
        [tenantId, JSON.stringify([origin])],
      );
      allowed = (result?.rows?.length || 0) > 0;
    } catch {
      allowed = false; // Fail closed on DB errors
    }
  }
  tenantOriginCache.set(cacheKey, allowed);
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
