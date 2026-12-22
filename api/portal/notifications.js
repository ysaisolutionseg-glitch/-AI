// Tenant-scoped notifications for the client portal.
//
// Every handler derives tenantId from the portal session (req.portalUser,
// attached by requireTenantUser) — a tenantId supplied through the query
// string is ignored by design. Marking another tenant's notification (or a
// missing one) read answers 404 NOTIFICATION_NOT_FOUND with no distinction,
// so the API never reveals that a notification exists somewhere else.

import express from "express";
import {
  countUnreadNotifications,
  listNotifications,
  markNotificationRead,
} from "../../lib/db-service.js";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const NOTIFICATION_NOT_FOUND_MESSAGE = "الإشعار ده مش موجود.";

export const portalNotificationsRouter = express.Router();

function parsePageSize(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_PAGE_SIZE;
  }
  const size = Math.floor(Number(raw));
  if (!Number.isFinite(size)) return DEFAULT_PAGE_SIZE;
  return Math.min(Math.max(size, 1), MAX_PAGE_SIZE);
}

function parseOffset(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return 0;
  }
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value)) return 0;
  return Math.max(value, 0);
}

/**
 * GET /api/portal/notifications?unreadOnly=&limit=&offset=
 *
 * The session tenant's notifications, newest first. Response:
 * `{ notifications }` — each row `{ id, type, title, body, leadId, channel,
 * readAt, createdAt }`, consumed verbatim by the portal UI (Task 7).
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalNotificationsRouter.get("/", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const unreadOnly = req.query?.unreadOnly === "1" || req.query?.unreadOnly === "true";
    const notifications = await listNotifications(tenantId, {
      unreadOnly,
      limit: parsePageSize(req.query?.limit),
      offset: parseOffset(req.query?.offset),
    });
    return res.json({ notifications });
  } catch (error) {
    return next(error);
  }
});

/**
 * GET /api/portal/notifications/unread-count
 *
 * The number of the session tenant's notifications with `read_at IS NULL`.
 * Response: `{ count }`.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalNotificationsRouter.get("/unread-count", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const count = await countUnreadNotifications(tenantId);
    return res.json({ count });
  } catch (error) {
    return next(error);
  }
});

/**
 * PATCH /api/portal/notifications/:id/read
 *
 * Marks one of the session tenant's notifications read. Idempotent: an
 * already-read notification stays read and still answers 200. Another
 * tenant's id — or a missing one — answers 404 NOTIFICATION_NOT_FOUND with
 * no distinction between the two cases.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
portalNotificationsRouter.patch("/:id/read", async (req, res, next) => {
  try {
    const tenantId = String(req.portalUser?.tenantId || "");
    const id = String(req.params?.id ?? "").trim();
    const notification = id ? await markNotificationRead(tenantId, id) : null;
    if (!notification) {
      return res.status(404).json({
        error: { code: "NOTIFICATION_NOT_FOUND", message: NOTIFICATION_NOT_FOUND_MESSAGE },
      });
    }
    return res.json({ notification });
  } catch (error) {
    return next(error);
  }
});
