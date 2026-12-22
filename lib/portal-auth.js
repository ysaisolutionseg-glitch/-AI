// Client portal session: HMAC-signed token cookie + scrypt password hashing.
//
// This is an independent session namespace — it shares no cookie, no secret
// derivation and no token format with the platform-admin session in
// lib/admin.js, so a portal session can never be mistaken for an admin one.
//
// Session token format: `base64url(payload).signature` where payload is
// `{ tenantUserId, tenantId, v, iat }`. The version comes from the
// PORTAL_SESSION_VERSION env var; bumping it invalidates every portal
// session without requiring DB/Redis.
//
// Cookie is `__Host-ys_portal` in production (requires Secure, Path=/,
// domain-less), `ys_portal` otherwise.
//
// Password hashes use node's crypto.scrypt with the parameters embedded in
// the stored string: `scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>`.

import crypto from "node:crypto";

const PORTAL_COOKIE_NAME = "ys_portal";
const PROD_PORTAL_COOKIE_NAME = "__Host-ys_portal";

// Sessions last 7 days, matching the admin session lifetime.
const PORTAL_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// scrypt cost parameters (OWASP-recommended baseline). Embedded in every
// hash so future parameter bumps still verify old hashes.
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_SALT_LENGTH = 32;

// Promise wrapper around the scrypt callback API (crypto.promises was
// removed in newer Node lines, and this keeps the module self-contained).
function scryptAsync(password, salt, keylen, options) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export function getPortalCookieName() {
  return process.env.NODE_ENV === "production" ? PROD_PORTAL_COOKIE_NAME : PORTAL_COOKIE_NAME;
}

/**
 * Portal session signing secret. PORTAL_SESSION_SECRET wins when set;
 * otherwise a key is derived from ADMIN_SESSION_SECRET so deployments that
 * never set the portal variable still get a portal-specific secret (the
 * derivation binds the ":portal" label, making it useless for admin tokens).
 *
 * @returns {string}
 */
export function getPortalSessionSecret() {
  const explicit = process.env.PORTAL_SESSION_SECRET;
  if (explicit) return explicit;
  const adminSecret = process.env.ADMIN_SESSION_SECRET || "";
  return `derived:${crypto.createHash("sha256").update(`${adminSecret}:portal`).digest("hex")}`;
}

function portalSessionVersion() {
  return String(process.env.PORTAL_SESSION_VERSION || "1");
}

function sign(value) {
  return crypto
    .createHmac("sha256", getPortalSessionSecret())
    .update(value)
    .digest("base64url");
}

/**
 * Mint a portal session token for a tenant user.
 *
 * @param {{ id: string, tenantId: string }} tenantUser
 * @returns {string} `base64url(payload).signature`
 */
export function createSessionToken(tenantUser) {
  const tenantUserId = tenantUser?.id;
  const tenantId = tenantUser?.tenantId;
  if (typeof tenantUserId !== "string" || !tenantUserId) {
    throw new TypeError("createSessionToken requires tenantUser.id");
  }
  if (typeof tenantId !== "string" || !tenantId) {
    throw new TypeError("createSessionToken requires tenantUser.tenantId");
  }
  const payload = {
    tenantUserId,
    tenantId,
    v: portalSessionVersion(),
    iat: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

/**
 * Verify a portal session token. Returns the tenant-bound identity on
 * success and null on any tamper, expiry, version mismatch or malformed
 * input — never throws.
 *
 * @param {string} token
 * @returns {{ tenantUserId: string, tenantId: string } | null}
 */
export function verifySessionToken(token) {
  try {
    if (typeof token !== "string") return null;
    const lastDot = token.lastIndexOf(".");
    if (lastDot === -1) return null;
    const encoded = token.slice(0, lastDot);
    const sig = token.slice(lastDot + 1);
    if (!encoded || !sig) return null;
    const expectedSig = sign(encoded);
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object") return null;
    if (payload.v !== portalSessionVersion()) return null;
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) return null;
    if (Date.now() - payload.iat > PORTAL_SESSION_MAX_AGE_MS) return null;
    if (typeof payload.tenantUserId !== "string" || !payload.tenantUserId) return null;
    if (typeof payload.tenantId !== "string" || !payload.tenantId) return null;
    return { tenantUserId: payload.tenantUserId, tenantId: payload.tenantId };
  } catch {
    return null;
  }
}

/**
 * Hash a password with scrypt. The parameters and salt are embedded in the
 * stored string so verification never depends on hidden constants.
 *
 * @param {string} password
 * @returns {Promise<string>} `scrypt$<N>$<r>$<p>$<saltB64>$<hashB64>`
 */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(SCRYPT_SALT_LENGTH);
  const hash = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/**
 * Verify a password against a stored scrypt hash. Constant-time compare;
 * resolves false for any malformed stored value instead of throwing.
 *
 * @param {string} password
 * @param {string} stored
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, stored) {
  try {
    if (typeof password !== "string" || typeof stored !== "string") return false;
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    if (N < 1 || r < 1 || p < 1) return false;
    const salt = Buffer.from(parts[4], "base64");
    const expected = Buffer.from(parts[5], "base64");
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await scryptAsync(password, salt, expected.length, { N, r, p });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    // Malformed parameters (including costs above node's scrypt memory cap)
    // make scrypt throw; that is a verification failure, not a crash.
    return false;
  }
}

/**
 * Attach the portal session cookie to an Express response.
 *
 * @param {import("express").Response} res
 * @param {string} token
 */
export function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie(getPortalCookieName(), token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: PORTAL_SESSION_MAX_AGE_MS,
  });
}

/**
 * Clear the portal session cookie from an Express response. The delete
 * Set-Cookie mirrors setSessionCookie's attributes: browsers reject a
 * Set-Cookie without Secure for `__Host-` prefixed names, so a mismatched
 * clear would silently fail in production.
 *
 * @param {import("express").Response} res
 */
export function clearSessionCookie(res) {
  const isProd = process.env.NODE_ENV === "production";
  res.clearCookie(getPortalCookieName(), {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  });
}

// Mirrors lib/admin.js's requireAdmin, but for the portal session namespace:
// it reads only the portal cookie, so an admin session (or any other cookie)
// never satisfies it.
const PORTAL_AUTH_MESSAGE = "محتاج تسجيل دخول";

function parsePortalCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

function portalAuthRequired(res) {
  return res.status(401).json({ error: { code: "PORTAL_AUTH_REQUIRED", message: PORTAL_AUTH_MESSAGE } });
}

/**
 * Express middleware guarding the tenant-scoped portal APIs. Verifies the
 * portal session cookie, loads the tenant user, and rejects with
 * `401 PORTAL_AUTH_REQUIRED` when the session is missing, tampered with, or
 * the user no longer exists / is disabled. On success attaches
 * `req.portalUser = { id, tenantId, email }` — every portal API derives the
 * tenant from this session-bound identity, never from request input.
 *
 * The data layer is imported lazily so this module stays dependency-free for
 * callers that only need the session primitives.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
export async function requireTenantUser(req, res, next) {
  const cookies = parsePortalCookies(req.headers?.cookie);
  const token = cookies[getPortalCookieName()];
  const session = token ? verifySessionToken(token) : null;
  if (!session) {
    // A token was carried but failed verification (tampered or expired):
    // clear the dead cookie so the client does not keep resending it and get
    // stuck in a 401 loop. Requests with no cookie at all are not cleared.
    if (token) {
      clearSessionCookie(res);
    }
    return portalAuthRequired(res);
  }
  try {
    const { getTenantUserById } = await import("./db-service.js");
    const user = await getTenantUserById(session.tenantUserId);
    if (!user || user.status !== "active") {
      return portalAuthRequired(res);
    }
    req.portalUser = { id: user.id, tenantId: user.tenantId, email: user.email };
    return next();
  } catch (err) {
    return next(err);
  }
}
