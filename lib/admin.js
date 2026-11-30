// Simple admin session: HMAC-signed token cookie + password check.

import crypto from "node:crypto";
import { config } from "./config.js";

const COOKIE_NAME = "ys_ai_admin";

function sign(value) {
  return crypto.createHmac("sha256", config.admin.sessionSecret).update(value).digest("base64url");
}

export function createSessionToken() {
  const exp = Date.now() + config.admin.sessionMaxAgeMs;
  const payload = `exp_${exp}`;
  const sig = sign(payload);
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (typeof token !== "string") return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const expectedSig = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const expValue = Number(payload.replace(/^exp_/, ""));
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
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: config.nodeEnv === "production",
    sameSite: "lax",
    path: "/",
    maxAge: config.admin.sessionMaxAgeMs,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, path: "/" });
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
  const token = cookies[COOKIE_NAME];
  if (!token || !verifySessionToken(token)) {
    return res.status(401).json({ error: { code: "ADMIN_AUTH_REQUIRED", message: "محتاج تسجيل دخول" } });
  }
  return next();
}

export { COOKIE_NAME };
