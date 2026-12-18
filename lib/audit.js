// Admin audit log — records administrative write operations.
//
// Each entry captures:
// - actor: who performed the action (from ADMIN_ACTOR env, default "admin")
// - action: a namespaced action string (e.g., "tenant.create", "lead.delete")
// - tenantId: the tenant affected (from route params)
// - target: optional resource identifier (e.g., lead ID, provider ID)
// - details: JSON-serializable object with request details
// - requestId: unique request identifier for tracing
// - ip: client IP address
// - createdAt: timestamp
//
// Persistence is delegated to storage backends (PostgreSQL + in-memory fallback).
// The `auditAdmin(action)` middleware wraps admin write routes and records
// an entry on successful (2xx) responses.

import crypto from "node:crypto";
import { insertAdminAudit, listAdminAudit } from "./db-service.js";

const DEFAULT_ACTOR = "admin";

function getActor() {
  return String(process.env.ADMIN_ACTOR || DEFAULT_ACTOR).trim() || DEFAULT_ACTOR;
}

function generateRequestId() {
  return crypto.randomBytes(8).toString("hex");
}

/**
 * Record an admin audit entry.
 * @param {Object} entry
 * @param {string} entry.actor
 * @param {string} entry.action
 * @param {string} [entry.tenantId]
 * @param {string} [entry.target]
 * @param {Record<string, unknown>} [entry.details]
 * @param {string} [entry.requestId]
 * @param {string} [entry.ip]
 */
export async function recordAdminAudit({
  actor = getActor(),
  action,
  tenantId,
  target,
  details,
  requestId,
  ip,
}) {
  try {
    await insertAdminAudit({
      actor,
      action,
      tenantId: tenantId || null,
      target: target || null,
      details: details ? JSON.stringify(details) : null,
      requestId: requestId || generateRequestId(),
      ip: ip || null,
    });
  } catch (err) {
    // Never let audit failures break the main request
    console.error("[AUDIT] Failed to record audit entry:", err?.message || err);
  }
}

/**
 * Express middleware to audit an admin write action.
 * Records after the response finishes, only for 2xx responses.
 * Extracts tenantId from route params if present.
 * @param {string} action - Namespaced action string
 * @returns {Function} Express middleware
 */
export function auditAdmin(action) {
  return async (req, res, next) => {
    const requestId = generateRequestId();
    const originalSend = res.send;
    let responseBody;
    let statusCode;

    res.send = function (body) {
      responseBody = body;
      statusCode = this.statusCode;
      return originalSend.call(this, body);
    };

    res.on("finish", async () => {
      if (statusCode >= 200 && statusCode < 300) {
        const tenantId = req.params?.id || req.params?.tenantId || req.body?.tenantId || null;
        const target = req.params?.id || req.params?.row || req.params?.channel || null;
        const ip = req.ip || req.headers?.["x-forwarded-for"] || null;

        await recordAdminAudit({
          action,
          tenantId,
          target,
          details: {
            method: req.method,
            path: req.path,
            query: req.query,
            // Omit sensitive fields
            body: sanitizeBody(req.body),
          },
          requestId,
          ip,
        });
      }
    });

    next();
  };
}

/**
 * Get audit entries for the admin audit log viewer.
 * @param {Object} [options]
 * @param {number} [options.limit=100]
 * @param {number} [options.offset=0]
 * @param {string} [options.actor]
 * @param {string} [options.action]
 * @param {string} [options.tenantId]
 * @returns {Promise<{entries: Array, total: number}>}
 */
export async function getAdminAudit({ limit = 100, offset = 0, actor, action, tenantId } = {}) {
  return listAdminAudit({ limit, offset, actor, action, tenantId });
}

function sanitizeBody(body) {
  if (!body || typeof body !== "object") return body;
  const sanitized = { ...body };
  const sensitive = ["password", "secret", "token", "apiKey", "api_key", "webhookSecret", "webhook_secret"];
  for (const key of sensitive) {
    if (key in sanitized) {
      sanitized[key] = "[REDACTED]";
    }
  }
  return sanitized;
}