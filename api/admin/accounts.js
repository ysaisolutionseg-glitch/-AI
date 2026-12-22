// Admin tenant account management API (client portal accounts, migration v5).
//
// Platform admins create portal accounts for a tenant, reset their password
// and enable/disable them. The :tenantId path param is the canonical tenant
// id — an opaque TEXT id used as-is, never slug-normalized. Accounts minted
// here only ever grant portal access (lib/portal-auth.js), never
// platform-admin rights.
//
// All routes are mounted behind requireAdmin (+ auditAdmin on writes) in
// src/server.js. Responses select fields explicitly and never serialize the
// stored user row, so the password hash can never leak.

import {
  createTenantUser,
  getTenantById,
  getTenantUserById,
  listTenantUsersByTenant,
  setTenantUserStatus,
  updateTenantUserPassword,
} from "../../lib/db-service.js";
import { hashPassword } from "../../lib/portal-auth.js";

const MIN_PASSWORD_LENGTH = 8;

// Minimal shape check: one "@", a local part and a dotted domain. The data
// layer owns normalization (trim + lowercase); deliverability is not checked.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TENANT_NOT_FOUND = { error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } };
const ACCOUNT_NOT_FOUND = { error: { code: "ACCOUNT_NOT_FOUND", message: "الحساب غير موجود" } };
const WEAK_PASSWORD = {
  error: { code: "WEAK_PASSWORD", message: "كلمة السر لازم تكون 8 حروف على الأقل" },
};

function parseBody(req) {
  return req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
}

function isValidEmail(email) {
  return email.length > 0 && email.length <= 254 && EMAIL_PATTERN.test(email);
}

/**
 * The Task 8 UI contract: exactly these fields, never the password hash.
 * @param {{ id: string, email: string, status: string, createdAt: string|null, lastLoginAt: string|null }} row
 */
function publicAccount(row) {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
  };
}

/**
 * Resolve the tenant from the :tenantId path param, used as-is.
 * @returns {Promise<object|null>} null after sending a 404 response.
 */
async function resolveTenant(req, res) {
  const tenant = await getTenantById(String(req.params.tenantId ?? ""));
  if (!tenant) {
    res.status(404).json(TENANT_NOT_FOUND);
    return null;
  }
  return tenant;
}

/**
 * List a tenant's portal accounts (oldest first).
 */
export async function listTenantAccountsHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const rows = await listTenantUsersByTenant(tenant.id);
  return res.json({ accounts: rows.map(publicAccount) });
}

/**
 * Create a portal account for the tenant. Duplicate emails answer 409
 * EMAIL_TAKEN (the data layer normalizes the address, so "ALI@X.COM" and
 * "ali@x.com" are the same account).
 */
export async function createTenantAccountHandler(req, res) {
  const tenant = await resolveTenant(req, res);
  if (!tenant) return;

  const body = parseBody(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!isValidEmail(email)) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", invalid: ["email"] } });
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json(WEAK_PASSWORD);
  }

  try {
    const account = await createTenantUser({
      tenantId: tenant.id,
      email,
      passwordHash: await hashPassword(password),
    });
    return res.status(201).json({ account: publicAccount(account) });
  } catch (err) {
    if (String(err?.message || "") === "EMAIL_TAKEN") {
      return res.status(409).json({
        error: { code: "EMAIL_TAKEN", message: "البريد الإلكتروني مستخدم بالفعل" },
      });
    }
    throw err;
  }
}

/**
 * Reset a portal account's password. The old password stops working
 * immediately; the account keeps its status.
 */
export async function resetTenantAccountPasswordHandler(req, res) {
  // Existence is checked before password strength: a non-existent user can
  // never answer 400 WEAK_PASSWORD.
  const user = await getTenantUserById(String(req.params.userId ?? ""));
  if (!user) {
    return res.status(404).json(ACCOUNT_NOT_FOUND);
  }

  const body = parseBody(req);
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json(WEAK_PASSWORD);
  }

  const updated = await updateTenantUserPassword(user.id, await hashPassword(password));
  if (!updated) {
    return res.status(404).json(ACCOUNT_NOT_FOUND);
  }
  return res.json({ ok: true, account: publicAccount(updated) });
}

/**
 * Enable or disable a portal account. A disabled account fails portal login
 * with the same generic error as any other failure (no enumeration).
 */
export async function setTenantAccountStatusHandler(req, res) {
  const body = parseBody(req);
  const status = typeof body.status === "string" ? body.status.trim() : "";
  if (status !== "active" && status !== "disabled") {
    return res.status(400).json({
      error: { code: "INVALID_STATUS", message: "الحالة لازم تكون active أو disabled" },
    });
  }

  const user = await getTenantUserById(String(req.params.userId ?? ""));
  if (!user) {
    return res.status(404).json(ACCOUNT_NOT_FOUND);
  }
  const updated = await setTenantUserStatus(user.id, status);
  if (!updated) {
    return res.status(404).json(ACCOUNT_NOT_FOUND);
  }
  return res.json({ ok: true, account: publicAccount(updated) });
}
