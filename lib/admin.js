// Simple admin session: HMAC-signed token cookie + password check.
//
// Session token format: `v<version>.exp<ms>.<signature>`
// The version is taken from ADMIN_SESSION_VERSION env var. Bumping it
// invalidates all existing sessions without requiring DB/Redis.
//
// Cookie is `__Host-ys_ai_admin` in production (requires Secure, Path=/,
// domain-less), `ys_ai_admin` in development. `requireAdmin` accepts both
// for test compatibility.

import crypto from "node:crypto";
import { config } from "./config.js";
import { safeEqual } from "./secure-compare.js";

const LEGACY_COOKIE_NAME = "ys_ai_admin";
const PROD_COOKIE_NAME = "__Host-ys_ai_admin";

function cookieName() {
  return process.env.NODE_ENV === "production" ? PROD_COOKIE_NAME : LEGACY_COOKIE_NAME;
}

export function getAdminCookieName() {
  return cookieName();
}

export const LEGACY_ADMIN_COOKIE_NAME = LEGACY_COOKIE_NAME;

function sign(value) {
  return crypto.createHmac("sha256", config.admin.sessionSecret).update(value).digest("base64url");
}

function sessionVersion() {
  return String(process.env.ADMIN_SESSION_VERSION || "1");
}

export function createSessionToken() {
  const exp = Date.now() + config.admin.sessionMaxAgeMs;
  const version = sessionVersion();
  const payload = `v${version}:exp_${exp}`;
  const sig = sign(payload);
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (typeof token !== "string") return false;
  // Handle URL-encoded tokens from cookies
  let decodedToken = token;
  try {
    decodedToken = decodeURIComponent(token);
  } catch {
    // If decode fails, use original token
  }
  const lastDot = decodedToken.lastIndexOf(".");
  if (lastDot === -1) return false;
  const payload = decodedToken.slice(0, lastDot);
  const sig = decodedToken.slice(lastDot + 1);
  if (!payload || !sig) return false;
  const expectedSig = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const colonIndex = payload.indexOf(":");
  if (colonIndex === -1) return false;
  const versionPart = payload.slice(0, colonIndex);
  const expPart = payload.slice(colonIndex + 1);
  if (!versionPart || !expPart) return false;
  const version = versionPart.replace(/^v/, "");
  if (version !== sessionVersion()) return false;
  const expValue = Number(expPart.replace(/^exp_/, ""));
  if (!Number.isFinite(expValue)) return false;
  if (expValue < Date.now()) return false;
  return true;
}

export function verifyAdminPassword(input) {
  // Use the shared timing-safe comparison helper
  return safeEqual(input ?? "", config.admin.password ?? "");
}

export function setSessionCookie(res, token) {
  const isProd = config.nodeEnv === "production";
  // SameSite=lax in ALL environments: the __Host- prefixed cookie is only ever
  // sent same-site, so cross-site (tenant-origin) requests never carry it.
  // SameSite=None would allow cross-site submission and is the CSRF vector.
  res.cookie(getAdminCookieName(), token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: config.admin.sessionMaxAgeMs,
  });
}

export function clearSessionCookie(res) {
  // The delete Set-Cookie mirrors setSessionCookie's attributes: browsers
  // reject a Set-Cookie without Secure for `__Host-` prefixed names, so a
  // mismatched clear would silently fail in production.
  const isProd = config.nodeEnv === "production";
  const options = {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  };
  res.clearCookie(getAdminCookieName(), options);
  res.clearCookie(LEGACY_COOKIE_NAME, options);
}

function parseCookie(header) {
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

export function requireAdmin(req, res, next) {
  const cookies = parseCookie(req.headers?.cookie);
  const token = cookies[getAdminCookieName()] || cookies[LEGACY_COOKIE_NAME];
  if (!token || !verifySessionToken(token)) {
    return res.status(401).json({ error: { code: "ADMIN_AUTH_REQUIRED", message: "محتاج تسجيل دخول" } });
  }
  return next();
}
