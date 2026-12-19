// Admin session pause/resume API (human takeover, design §9.2).
//
// An operator pauses the bot on one channel conversation to answer it
// personally, and resumes it to hand control back. Both routes are
// tenant-scoped: the session id is only ever resolved inside the requested
// tenant, so a session of another tenant answers 404.

import { getTenantById, setChannelSessionPause } from "../../lib/db-service.js";

const MAX_BY_LENGTH = 120;

function isValidSessionId(value) {
  const id = String(value ?? "").trim();
  return id.length > 0 && id.length <= 100 && !/\s/.test(id);
}

function parseBody(req, { includePaused = true } = {}) {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const invalid = [];
  let paused;
  if (includePaused && body.paused !== undefined) {
    if (typeof body.paused !== "boolean") {
      invalid.push("paused must be a boolean");
    } else {
      paused = body.paused;
    }
  }
  let by;
  if (body.by !== undefined) {
    const actor = typeof body.by === "string" ? body.by.trim() : "";
    if (!actor || actor.length > MAX_BY_LENGTH) {
      invalid.push(`by must be a non-empty string of at most ${MAX_BY_LENGTH} characters`);
    } else {
      by = actor;
    }
  }
  return { paused, by, invalid };
}

/**
 * Shared handler for the pause and resume routes.
 *
 * @param {"pause" | "resume"} action
 * @param {object} req
 * @param {object} res
 */
async function setSessionPauseState(action, req, res) {
  const tenantId = String(req.params.tenantId ?? "").trim();
  const sessionId = String(req.params.sessionId ?? "").trim();
  if (!isValidSessionId(sessionId)) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing: ["sessionId"] },
    });
  }
  // The resume route always hands control back to the bot (design §9.2): a
  // `paused` value in its body is ignored entirely, so a stale client payload
  // can never re-pause a session through the resume route. The pause route
  // keeps its optional-body behavior (default true).
  const { paused, by, invalid } = parseBody(req, { includePaused: action === "pause" });
  if (invalid.length > 0) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing: ["paused"], invalid },
    });
  }
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const shouldPause = action === "pause" ? (paused ?? true) : false;
  const session = await setChannelSessionPause(tenant.id, sessionId, {
    paused: shouldPause,
    by: by ?? "admin",
  });
  if (!session) {
    return res.status(404).json({ error: { code: "SESSION_NOT_FOUND", message: "جلسة غير موجودة" } });
  }
  return res.json({
    tenantId: tenant.id,
    sessionId: session.id,
    paused: Boolean(session.botPaused),
    session,
  });
}

export async function pauseTenantSessionHandler(req, res) {
  return setSessionPauseState("pause", req, res);
}

export async function resumeTenantSessionHandler(req, res) {
  return setSessionPauseState("resume", req, res);
}
