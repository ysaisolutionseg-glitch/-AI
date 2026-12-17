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
  // Hash both sides first so the comparison always runs in constant time,
  // regardless of the supplied password's length.
  const provided = crypto.createHash("sha256").update(String(input ?? "")).digest();
  const expected = crypto.createHash("sha256").update(String(config.admin.password ?? "")).digest();
  return crypto.timingSafeEqual(provided, expected);
}

export function setSessionCookie(res, token) {
  const isProd = config.nodeEnv === "production";
  res.cookie(getAdminCookieName(), token, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    path: "/",
    maxAge: config.admin.sessionMaxAgeMs,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(getAdminCookieName(), { httpOnly: true, path: "/" });
  res.clearCookie(LEGACY_COOKIE_NAME, { httpOnly: true, path: "/" });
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
