import "dotenv/config";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { config, validateEnv } from "../lib/config.js";
import { chatHandler } from "../api/chat.js";
import { leadHandler } from "../api/lead.js";
import { widgetConfigHandler, widgetLeadHandler } from "../api/widget.js";
import { templatesHandler } from "../api/templates.js";
import { requireAdmin, createSessionToken, setSessionCookie, clearSessionCookie, verifyAdminPassword } from "../lib/admin.js";
import {
  requireTenantUser,
  createSessionToken as createPortalSessionToken,
  setSessionCookie as setPortalSessionCookie,
  clearSessionCookie as clearPortalSessionCookie,
  verifyPassword as verifyPortalPassword,
  hashPassword as hashPortalPassword,
} from "../lib/portal-auth.js";
import { auditAdmin } from "../lib/audit.js";
import { securityMiddleware, isOriginAllowedAsync, isPlatformOrigin, clearOriginCache } from "../lib/security.js";
import { isWebhookUrlSafe } from "../lib/webhook.js";
import { sanitizeRequest } from "../lib/sanitize.js";
import { getPing, logError, logSlowRequest } from "../lib/monitoring.js";
import { testConnection } from "../lib/database.js";
import { createBackup, restoreBackup, resolveBackupFilePath } from "../lib/backup.js";
import { getFunnelStatsFromRows } from "../lib/analytics.js";
import { verifySchemaVersion } from "../lib/migrate.js";
import { safeEqual } from "../lib/secure-compare.js";
import { getLeads, getLead, getLeadsForAnalytics, updateLead, listTenants, getTenantById, getTenantBySlug, updateTenant, createTenant, getTenantUserByEmail, getTenantUserById, updateTenantUserPassword, touchTenantUserLogin } from "../lib/db-service.js";
import { getLandingCopy } from "../lib/landing/copy.js";
import { renderLandingPage } from "../lib/landing/render.js";
import { getTemplate, TEMPLATES } from "../lib/templates/index.js";
import { DEFAULT_TENANT_CONFIG } from "../lib/tenant-defaults.js";
import {
  buildEmbedCode,
  deriveSlug,
  findAvailableSlug,
  mergeBrandingConfig,
  normalizeCreateTenantInput,
  normalizeUpdateTenantInput,
} from "../lib/tenant-onboarding.js";
import { normalizeStatus, statusVariants, validateStatusTransition } from "../lib/lead-status.js";
import { runLeadHandoff } from "../lib/lead-automation.js";
import {
  buildAnalyticsOverview,
  buildConversionFunnel,
  buildDailySeries,
  buildSourceBreakdown,
  buildStatusTotals,
  buildTopLocations,
} from "../lib/analytics-report.js";
import { buildLeadsCSV } from "../public/csv.js";
import { processDueFollowups } from "../lib/followup-runner.js";
import { telegramWebhookHandler } from "../api/telegram/webhook.js";
import { whatsappVerifyHandler, whatsappWebhookHandler } from "../api/whatsapp/webhook.js";
import {
  createTenantChannelHandler,
  deleteTenantChannelHandler,
  listChannelsHandler,
  tenantChannelsHandler,
  testChannelHandler,
  updateTenantChannelHandler,
} from "../api/channels.js";
import { knowledgeRouter } from "../api/knowledge.js";
import { pauseTenantSessionHandler, resumeTenantSessionHandler } from "../api/admin/sessions.js";
import {
  createTenantAccountHandler,
  listTenantAccountsHandler,
  resetTenantAccountPasswordHandler,
  setTenantAccountStatusHandler,
} from "../api/admin/accounts.js";
import { adminMonthlyUsageHandler, adminOverviewHandler } from "../api/admin-usage.js";
import {
  adminKnowledgeGapsListHandler,
  adminKnowledgeGapCloseHandler,
} from "../api/admin-knowledge-gaps.js";
import { llmUsageHandler } from "../api/llm-usage.js";
import {
  listProviders,
  listEvents as listProviderEvents,
  createProvider,
  updateProvider,
  deleteProvider,
  testConnection as testProviderConnection,
  listPresets,
  discoverModels,
  batchCreateProviders,
} from "../api/ai-providers.js";
import { providerHealthCronHandler } from "../api/cron/provider-health.js";
import { portalLeadDetailHandler, portalLeadsListHandler } from "../api/portal/leads.js";
import { portalKnowledgeRouter } from "../api/portal/knowledge.js";
import { portalGapsRouter } from "../api/portal/gaps.js";
import { portalNotificationsRouter } from "../api/portal/notifications.js";
import { portalWidgetHandler, portalOriginsUpdateHandler } from "../api/portal/widget.js";
import { portalBrandingHandler } from "../api/portal/branding.js";
import { portalAnalyticsHandler, portalValueSnapshotHandler } from "../api/portal/analytics.js";
import {
  MAX_FOLLOWUP_SEQUENCE,
  serializeFollowup,
  validateFollowupSequence,
  validateQuietHours,
} from "../lib/followup.js";
import { createRateLimitStore, assertSharedRedisReady } from "../lib/rate-limit-store.js";

import { ipKeyGenerator } from "express-rate-limit";
import { metric } from "@vercel/functions";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

export const app = express();
app.set("trust proxy", 1);

// Bootstrap middleware - runs validation + schema verification exactly once
// before any route. A failed bootstrap is never cached: the next request
// retries, so a transient DB or Redis failure cannot poison the instance.
let bootstrapPromise = null;
async function ensureBootstrap() {
  if (bootstrapPromise) {
    return bootstrapPromise;
  }
  const attempt = (async () => {
    validateEnv();
    // Migrations are a deploy step (`npm run migrate`); the runtime only
    // checks that the database schema matches this build.
    const schema = await verifySchemaVersion();
    if (!schema.ok) {
      const message = `Schema version mismatch: database is at ${schema.applied}, application requires ${schema.expected}. Run "npm run migrate".`;
      if (process.env.NODE_ENV === "production") {
        throw new Error(message);
      }
      console.warn(message);
    }
    // In production, verify DB reachability
    if (process.env.NODE_ENV === "production") {
      const { testConnection } = await import("../lib/database.js");
      const dbHealth = await testConnection();
      if (!dbHealth.connected) {
        throw new Error(`Database unreachable: ${dbHealth.reason || "unknown"}`);
      }
      // Verify Redis connectivity for the rate limit stores. Every store
      // shares ONE Redis client, so one config validation + ping covers all
      // of them (previously 7 sequential pings, one per store).
      await assertSharedRedisReady();
    }
  })();

  bootstrapPromise = attempt;
  attempt.catch(() => {
    // Clear the cached rejection so the next request retries the bootstrap.
    bootstrapPromise = null;
  });
  return attempt;
}

// Early bootstrap middleware - runs before any route handler
//
// Liveness endpoints stay responsive even when bootstrap (schema / DB / Redis)
// is degraded: the heavy bootstrap never runs for /health and /ping.
const LIVENESS_PATHS = new Set(["/health", "/ping"]);
app.use(async (req, res, next) => {
  if (LIVENESS_PATHS.has(req.path)) {
    return next();
  }
  try {
    await ensureBootstrap();
    next();
  } catch (err) {
    next(err); // Let the generic error handler respond with 500
  }
});

app.use(securityMiddleware());
// Split CORS policy:
// - Public widget/chat/lead endpoints (/api/chat, /api/widget/*, /api/lead):
//   platform origins AND tenant-registered allowed_origins, WITHOUT credentials
//   for cross-origin tenants (no auth cookie is cross-origin-sendable there).
// - Every other (admin/platform) endpoint: platform origins only, WITH
//   credentials so same-site admin/platform clients keep working.
// A single cors() middleware with a per-request options delegate keeps the
// header computation in one place (no two cors layers overwriting each other).
app.use(
  cors((req, cb) => {
    const isPublicPath =
      req.path === "/api/chat" || req.path === "/api/lead" || req.path.startsWith("/api/widget/");
    cb(null, {
      origin: (origin, originCb) => {
        const check = isPublicPath ? isOriginAllowedAsync : isPlatformOrigin;
        const done = (allowed) => originCb(null, allowed);
        if (isPublicPath) {
          check(origin).then(done).catch(() => done(false));
        } else {
          done(check(origin));
        }
      },
      methods: ["GET", "POST", "PATCH", "DELETE"],
      // Cross-origin tenants must not get Access-Control-Allow-Credentials on
      // public endpoints; admin/platform surfaces need it.
      credentials: !isPublicPath,
    });
  }),
);

/**
 * CSRF-origin verification for state-changing admin/platform routes.
 * Rejects (403) when an Origin header is present and is not a platform
 * origin. An absent Origin (curl / server-to-server integrations) is still
 * allowed so existing integrations keep working.
 */
function adminOriginCheck(req, res, next) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    return next();
  }
  const origin = req.headers.origin;
  if (!origin) return next();
  if (!isPlatformOrigin(origin)) {
    return res.status(403).json({
      error: { code: "ORIGIN_FORBIDDEN", message: "مصدر الطلب غير مسموح" },
    });
  }
  return next();
}

// Apply the origin check to every state-changing admin/platform surface.
app.use("/api/admin", adminOriginCheck);
app.use("/api/portal", adminOriginCheck);
app.use("/api/tenants", adminOriginCheck);
app.use("/api/knowledge", adminOriginCheck);
app.use("/api/ai-providers", adminOriginCheck);
app.use("/api/leads", adminOriginCheck);
app.use("/api/llm", adminOriginCheck);
app.use("/api/channels", adminOriginCheck);
app.use(
  express.json({
    limit: "16kb",
    // WhatsApp signs the raw request body; keep it before JSON parsing.
    verify: (req, res, buffer) => {
      if (String(req.originalUrl || "").startsWith("/api/whatsapp/webhook")) {
        req.rawBody = buffer.toString("utf8");
      }
    },
  }),
);
app.use(cookieParser());

const RATE_LIMITED_MESSAGE = "أرسلت طلبات كثيرة — انتظر قليلاً وحاول مرة أخرى";

// Create store wrappers with distinct prefixes sharing the same underlying Redis client
// Pass each limiter's configured windowMs to the store
const chatStore = createRateLimitStore("chat", config.rateLimit.chat.windowMs);
const leadStore = createRateLimitStore("lead", config.rateLimit.lead.windowMs);
const leadsStore = createRateLimitStore("leads", config.rateLimit.leads.windowMs);
export const adminLoginStore = createRateLimitStore("admin-login", config.rateLimit.adminLogin.windowMs);
export const portalLoginStore = createRateLimitStore("portal-login", config.rateLimit.portalLogin.windowMs);
const landingStore = createRateLimitStore("landing", config.rateLimit.landing.windowMs);

const chatRateLimit = rateLimit({
  windowMs: config.rateLimit.chat.windowMs,
  limit: config.rateLimit.chat.max,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  store: chatStore,
  handler: (req, res) => {
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE });
  },
});

const leadRateLimit = rateLimit({
  windowMs: config.rateLimit.lead.windowMs,
  limit: config.rateLimit.lead.max,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  store: leadStore,
  handler: (req, res) => {
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE });
  },
});

const leadsRateLimit = rateLimit({
  windowMs: config.rateLimit.leads.windowMs,
  limit: config.rateLimit.leads.max,
  standardHeaders: true,
  legacyHeaders: false,
  store: leadsStore,
  handler: (req, res) => {
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE });
  },
});

const adminLoginRateLimit = rateLimit({
  windowMs: config.rateLimit.adminLogin.windowMs,
  limit: config.rateLimit.adminLogin.max,
  standardHeaders: true,
  legacyHeaders: false,
  store: adminLoginStore,
  handler: (req, res) => {
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE });
  },
});

const PORTAL_LOCKED_MESSAGE = "تم تجاوز عدد محاولات الدخول — حاول مرة أخرى بعد قليل";

const portalLoginRateLimit = rateLimit({
  windowMs: config.rateLimit.portalLogin.windowMs,
  limit: config.rateLimit.portalLogin.max,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  store: portalLoginStore,
  handler: (req, res) => {
    const resetTime = req.rateLimit?.resetTime;
    const retryAfterSeconds = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(config.rateLimit.portalLogin.windowMs / 1000);
    return res
      .status(429)
      .json({ error: { code: "PORTAL_LOCKED", message: PORTAL_LOCKED_MESSAGE, retryAfterSeconds } });
  },
});

const landingRateLimit = rateLimit({
  windowMs: config.rateLimit.landing.windowMs,
  limit: config.rateLimit.landing.max,
  standardHeaders: true,
  legacyHeaders: false,
  store: landingStore,
  handler: (req, res) => {
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE }, message: RATE_LIMITED_MESSAGE });
  },
});

app.use((req, res, next) => {
  const startAt = Date.now();
  res.on("finish", () => {
    const durationMs = Date.now() - startAt;
    if (durationMs > 1000) {
      logSlowRequest({ path: req.path, method: req.method, durationMs });
    }
  });
  next();
});

app.get("/health", (req, res) => {
  return res.json({
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || "0.0.0",
  });
});

app.get("/api/admin/health", requireAdmin, async (req, res) => {
  const { isDatabaseConfigured } = await import("../lib/database.js");
  let database = { connected: false, reason: "not configured" };
  let tenants = 0;
  let schemaVersion = 0;
  let redis = "not configured";

  if (isDatabaseConfigured()) {
    database = await testConnection();
    tenants = (await listTenants())?.length || 0;
    const { getAppliedSchemaVersion } = await import("../lib/migrate.js");
    schemaVersion = await getAppliedSchemaVersion();
  }

  // Check Redis
  try {
    const { getSharedRedisClient } = await import("../lib/rate-limit-store.js");
    const redisClient = getSharedRedisClient();
    if (redisClient) {
      await redisClient.ping();
      redis = "connected";
    }
  } catch {
    redis = "disconnected";
  }

  return res.json({
    status: "ok",
    database: database?.connected ? "connected" : "disconnected",
    tenants,
    redis,
    schemaVersion,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || "0.0.0",
  });
});

app.get("/ping", (req, res) => {
  return res.json(getPing());
});

app.post("/api/chat", chatRateLimit, sanitizeRequest, chatHandler);
app.post("/api/lead", leadRateLimit, sanitizeRequest, leadHandler);
function requireCron(req, res, next) {
  const expected = String(process.env.CRON_SECRET || "").trim();
  const authorization = String(req.get("authorization") || "");
  const bearer = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const supplied = String(req.get("x-cron-secret") || bearer).trim();
  if (!expected || !safeEqual(supplied, expected)) {
    return res.status(401).json({ error: { code: "CRON_UNAUTHORIZED", message: "Unauthorized" } });
  }
  return next();
}

async function handleFollowupCron(req, res) {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const summary = await processDueFollowups({ now: new Date(), limit });
  return res.json({ ok: true, ...summary });
}

app.get("/api/cron/followups", leadsRateLimit, requireCron, handleFollowupCron);
app.post("/api/cron/followups", leadsRateLimit, requireCron, handleFollowupCron);

// Provider health probe cron: pings down/suspect providers, records
// recovered/failed health transitions, returns { probed, restored, stillDown }.
app.get("/api/cron/provider-health", requireCron, providerHealthCronHandler);
app.post("/api/cron/provider-health", requireCron, providerHealthCronHandler);

// Channel webhooks. Telegram verifies x-telegram-bot-api-secret-token; WhatsApp
// uses the GET verify token plus an optional POST X-Hub-Signature-256. POSTs
// share the chat rate limit (30 msgs/hr per IP, design §8.4) while the
// verification GET stays unlimited so Meta can complete webhook setup.
app.post("/api/telegram/webhook", chatRateLimit, telegramWebhookHandler);
app.post("/api/telegram/webhook/:tenantId", chatRateLimit, telegramWebhookHandler);
app.get("/api/whatsapp/webhook", whatsappVerifyHandler);
app.get("/api/whatsapp/webhook/:tenantId", whatsappVerifyHandler);
app.post("/api/whatsapp/webhook", chatRateLimit, whatsappWebhookHandler);
app.post("/api/whatsapp/webhook/:tenantId", chatRateLimit, whatsappWebhookHandler);

// Channel registry and per-tenant channel configuration (admin only).
app.get("/api/channels", listChannelsHandler);
app.get("/api/tenants/:id/channels", leadsRateLimit, requireAdmin, tenantChannelsHandler);
app.post("/api/tenants/:id/channels", leadsRateLimit, requireAdmin, auditAdmin("channel.create"), createTenantChannelHandler);
app.patch("/api/tenants/:id/channels/:channel", leadsRateLimit, requireAdmin, auditAdmin("channel.update"), updateTenantChannelHandler);
app.delete("/api/tenants/:id/channels/:channel", leadsRateLimit, requireAdmin, auditAdmin("channel.delete"), deleteTenantChannelHandler);
app.post("/api/channels/:channel/test", leadsRateLimit, requireAdmin, auditAdmin("channel.test"), testChannelHandler);

// Tenant knowledge base: Excel/CSV upload and file management (admin only).
app.use("/api/knowledge", leadsRateLimit, requireAdmin, knowledgeRouter);

// LLM Usage tracking (admin only).
app.get("/api/llm/usage", leadsRateLimit, requireAdmin, llmUsageHandler);

// AI Provider management (admin only).
app.get("/api/ai-providers", leadsRateLimit, requireAdmin, listProviders);
app.get("/api/ai-providers/events", leadsRateLimit, requireAdmin, listProviderEvents);
// Add-model flow (Task 5): preset list, stateless model discovery, batch create.
app.get("/api/ai-providers/presets", leadsRateLimit, requireAdmin, listPresets);
app.post("/api/ai-providers/discover", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.discover"), discoverModels);
app.post("/api/ai-providers/batch", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.batch-create"), batchCreateProviders);
app.post("/api/ai-providers", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.create"), createProvider);
app.patch("/api/ai-providers/:id", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.update"), updateProvider);
app.delete("/api/ai-providers/:id", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.delete"), deleteProvider);
app.post("/api/ai-providers/:id/test", leadsRateLimit, requireAdmin, auditAdmin("ai-provider.test"), testProviderConnection);

async function handleLeadsList(req, res) {
  const { classification, status, from, to, search } = req.query || {};
  const tenantId = String(req.query?.tenantId || "").trim();
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const page = Math.max(Number(req.query.page) || 1, 1);

  // Push every supported filter into the data layer: SQL push-down on the
  // Postgres backend (counted totals + indexed filters, no 100-row cap) with
  // identical filter semantics on the memory fallback. The JS-side filters
  // below stay as defense in depth: the response must never leak another
  // tenant's leads.
  const filters = {};
  if (tenantId) filters.tenantId = tenantId;
  if (classification) filters.classification = classification;
  if (status) filters.status = status;
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (search) filters.search = search;
  if (req.query.limit !== undefined) filters.limit = limit;
  if (req.query.page !== undefined) filters.offset = (page - 1) * limit;

  const { leads, count } = await getLeads(filters);
  let filtered = leads;
  if (tenantId) {
    // Defense in depth: the store already filters by tenantId, but the
    // response must never leak another tenant's leads (legacy rows included).
    filtered = filtered.filter((lead) => String(lead?.tenantId ?? "") === tenantId);
  }
  if (classification) {
    filtered = filtered.filter((l) => l.Classification === classification);
  }
  if (status) {
    const variants = statusVariants(status).map((value) => value.toLowerCase());
    filtered = filtered.filter((l) => variants.includes(String(l?.Status || "").toLowerCase()));
  }
  if (from || to) {
    filtered = filtered.filter((l) => {
      const date = String(l?.Timestamp || "").slice(0, 10);
      if (from && date < String(from)) return false;
      if (to && date > String(to)) return false;
      return true;
    });
  }
  if (search) {
    const q = String(search).trim().toLowerCase();
    filtered = filtered.filter((l) => {
      const hay = [l?.Name, l?.Phone, l?.Location, l?.PropertyType, l?.Purpose]
        .filter(Boolean)
        .map((v) => String(v))
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }
  return res.json({ leads: filtered, count, filteredCount: filtered.length });
}

app.get("/api/leads", leadsRateLimit, requireAdmin, (req, res) =>
  withScopedRequestMetrics("leads.list", req, res, handleLeadsList));

async function handleAnalyticsOverview(req, res) {
  const tenantId = String(req.query?.tenantId || "").trim();
  const range = analyticsRange(req.query);
  const { leads, count } = await getLeads(tenantId ? { tenantId } : {});
  const scoped = tenantId
    ? leads.filter((lead) => String(lead?.tenantId ?? "") === tenantId)
    : leads;
  // Aggregated path: the numbers come from SQL GROUP BY rows (no 100-row cap)
  // through the same count-weighted report builders as the other analytics
  // endpoints, so stats stay correct past 100 leads (hidden bug #4). The
  // funnel is count-weighted from the SAME aggregated rows (with phone-
  // presence counts) instead of the capped getLeads page. The response schema
  // (leads / count / analytics.{bySource, byDay, funnel, topLocations}) is
  // unchanged: funnel stays { visitors, startedChat, completed, saved }.
  const rows = await getLeadsForAnalytics({ tenantId: range.tenantId, from: range.from, to: range.to });
  const totals = buildStatusTotals(rows);
  return res.json({
    leads: scoped,
    count,
    analytics: {
      bySource: totals.bySource,
      byDay: buildDailySeries(rows, range.days),
      funnel: getFunnelStatsFromRows(rows),
      topLocations: buildTopLocations(rows, 5),
    },
  });
}

app.get("/api/analytics", leadsRateLimit, requireAdmin, (req, res) =>
  withScopedRequestMetrics("analytics.view", req, res, handleAnalyticsOverview));

const DAY_MS = 24 * 60 * 60 * 1000;

function analyticsRange(query = {}) {
  const days = Math.min(Math.max(Number(query.days) || 30, 1), 365);
  const from =
    query.from ||
    new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return {
    days,
    from: String(from),
    to: query.to ? String(query.to) : undefined,
    tenantId: query.tenantId ? String(query.tenantId) : undefined,
  };
}

app.get("/api/analytics/overview", leadsRateLimit, requireAdmin, async (req, res) => {
  const range = analyticsRange(req.query);
  const rows = await getLeadsForAnalytics(range);
  const overview = buildAnalyticsOverview(rows, { days: range.days });
  return res.json({ ...overview, range: { days: range.days, from: range.from, to: range.to || null } });
});

app.get("/api/analytics/leads-by-day", leadsRateLimit, requireAdmin, async (req, res) => {
  const range = analyticsRange(req.query);
  const rows = await getLeadsForAnalytics(range);
  return res.json({ days: range.days, series: buildDailySeries(rows, range.days) });
});

app.get("/api/analytics/leads-by-source", leadsRateLimit, requireAdmin, async (req, res) => {
  const range = analyticsRange(req.query);
  const rows = await getLeadsForAnalytics(range);
  return res.json({ total: rows.reduce((sum, row) => sum + (Number(row.count) || 1), 0), sources: buildSourceBreakdown(rows) });
});

app.get("/api/analytics/conversion-funnel", leadsRateLimit, requireAdmin, async (req, res) => {
  const range = analyticsRange(req.query);
  const rows = await getLeadsForAnalytics(range);
  return res.json({ total: rows.reduce((sum, row) => sum + (Number(row.count) || 1), 0), funnel: buildConversionFunnel(rows) });
});

app.get("/api/analytics/export", leadsRateLimit, requireAdmin, async (req, res) => {
  const range = analyticsRange(req.query);
  const filters = {
    tenantId: range.tenantId,
    from: range.from,
    to: range.to,
    status: req.query.status ? String(req.query.status) : undefined,
    classification: req.query.classification ? String(req.query.classification) : undefined,
    limit: 500,
  };
  const { leads } = await getLeads(filters);
  const csv = buildLeadsCSV(leads);
  const filename = `ys-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.send(csv);
});
app.get("/api/templates", templatesHandler);
app.get("/api/widget/:clientId", landingRateLimit, (req, res) => {
  return widgetConfigHandler(req, res);
});

/**
 * Emit low-cardinality operational metrics for one tenant-scoped read
 * request (leads list / analytics overview).
 *
 * The scope tag only records whether a tenantId was requested — never the
 * tenant id itself — and metric() is fire-and-forget (never awaited). The
 * outcome is decided once, after the handler has set its response status.
 *
 * @param {string} baseName metric base name, e.g. "leads.list" / "analytics.view"
 * @param {object} req
 * @param {object} res
 * @param {(req: object, res: object) => Promise<void>} handler
 */
async function withScopedRequestMetrics(baseName, req, res, handler) {
  const startedAt = performance.now();
  const tenantId = String(req.query?.tenantId || "").trim();
  const scope = tenantId ? "tenant" : "all";
  let outcome = "error";
  try {
    await handler(req, res);
    outcome = res.statusCode < 400 ? "success" : "error";
  } finally {
    const tags = { outcome, scope };
    const durationMs = performance.now() - startedAt;
    metric(baseName, 1, tags);
    metric(`${baseName}.duration_ms`, durationMs, tags);
  }
}

/**
 * Emit low-cardinality operational metrics for one landing-page request.
 *
 * The outcome is decided once, after the handler has set its response status;
 * metric() is fire-and-forget (never awaited) and never carries tenant
 * identifiers in its tags.
 *
 * @param {object} req
 * @param {object} res
 * @param {(req: object, res: object) => Promise<void>} handler
 */
async function withLandingMetrics(req, res, handler) {
  const startedAt = performance.now();
  let outcome = "error";
  try {
    await handler(req, res);
    outcome = res.statusCode < 400 ? "success" : "error";
  } finally {
    const tags = { outcome };
    const durationMs = performance.now() - startedAt;
    metric("landing.view", 1, tags);
    metric("landing.duration_ms", durationMs, tags);
  }
}

async function handleLandingPage(req, res) {
  const tenant = await getTenantBySlug(String(req.params.slug || ""));
  if (!tenant || tenant.status !== "active") {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const copy = getLandingCopy(tenant.templateId, tenant.name);
  const html = renderLandingPage({ tenant, copy, baseUrl: config.appUrl });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(html);
}

// Public per-client landing page; must stay before express.static so
// /landing/<slug> is rendered by the app instead of hitting public/.
app.get("/landing/:slug", landingRateLimit, (req, res) => withLandingMetrics(req, res, handleLandingPage));

app.get("/api/tenants", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenants = await listTenants();
  return res.json({ tenants });
});

function validationErrorResponse(errors) {
  const error = { code: "VALIDATION_FAILED", missing: errors.missing };
  if (errors.invalid && errors.invalid.length > 0) {
    error.invalid = errors.invalid;
  }
  return { error };
}

function collectTakenSlugs(tenants) {
  const taken = new Set();
  for (const tenant of tenants || []) {
    const slug = String(tenant?.slug || "").trim();
    if (slug) taken.add(slug);
  }
  return taken;
}

/**
 * Emit low-cardinality operational metrics for one tenant mutation.
 *
 * The outcome is decided once, after the handler has set its response status;
 * the wrapper never runs inside retry loops and never attaches tenant
 * identifiers to the tags.
 *
 * @param {"create" | "update"} operation
 * @param {object} req
 * @param {object} res
 * @param {(req: object, res: object) => Promise<void>} handler
 */
async function withTenantMutationMetrics(operation, req, res, handler) {
  const startedAt = performance.now();
  let outcome = "error";
  try {
    await handler(req, res);
    outcome = res.statusCode < 400 ? "success" : "error";
  } finally {
    const tags = { operation, outcome };
    const durationMs = performance.now() - startedAt;
    metric("tenants.mutation", 1, tags);
    metric("tenants.mutation.duration_ms", durationMs, tags);
  }
}

async function handleTenantCreate(req, res) {
  const normalized = normalizeCreateTenantInput(req.body);
  if (!normalized.ok) {
    return res.status(400).json(validationErrorResponse(normalized.errors));
  }
  const input = normalized.value;

  const template = getTemplate(input.templateId);
  if (!template) {
    return res.status(400).json({
      error: { code: "INVALID_TEMPLATE", message: "القالب غير موجود", available: Object.keys(TEMPLATES) },
    });
  }

  // The store decides inserted-versus-conflict: createTenant resolves to null
  // when the slug was taken while this request was in flight. An explicitly
  // supplied slug then answers 409; an auto-derived candidate is recomputed
  // from fresh state and retried, so concurrent same-name creates never share
  // a slug.
  const MAX_SLUG_ATTEMPTS = 5;
  let tenant = null;
  let slug = input.slug || "";
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    if (!slug) {
      const tenants = await listTenants();
      slug = findAvailableSlug(deriveSlug(input.name), collectTakenSlugs(tenants));
    }
    tenant = await createTenant({
      name: input.name,
      slug,
      templateId: template.id,
      industry: template.industry,
      status: input.status,
      subscription: "trial",
      attributes: {},
      allowedOrigins: input.allowedOrigins,
      handoffEnabled: false,
      followupEnabled: false,
      config: { ...DEFAULT_TENANT_CONFIG, ...input.config },
    });
    if (tenant || input.slug) {
      break;
    }
    // Lost the auto-slug race: derive a fresh candidate next attempt.
    slug = "";
  }
  if (!tenant) {
    return res.status(409).json({
      error: { code: "SLUG_TAKEN", message: "المعرف مستخدم بالفعل", slug: input.slug || deriveSlug(input.name) },
    });
  }
  if (input.allowedOrigins.length > 0) {
    clearOriginCache();
  }
  const embedCode = buildEmbedCode({ slug: tenant.slug, baseUrl: config.appUrl });
  return res.status(201).json({ tenant, embedCode });
}

app.post("/api/tenants", leadsRateLimit, requireAdmin, auditAdmin("tenant.create"), (req, res) =>
  withTenantMutationMetrics("create", req, res, handleTenantCreate));

app.get("/api/tenants/:id", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  return res.json({ tenant });
});

app.get("/api/tenants/:id/origins", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  return res.json({ tenantId: tenant.id, allowedOrigins: tenant.allowedOrigins || [] });
});

async function handleTenantUpdate(req, res) {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const patch = {};
  if (req.body?.templateId !== undefined) {
    const template = getTemplate(String(req.body.templateId));
    if (!template) {
      return res.status(400).json({
        error: { code: "INVALID_TEMPLATE", message: "القالب غير موجود", available: Object.keys(TEMPLATES) },
      });
    }
    patch.templateId = template.id;
    patch.industry = template.industry;
  }
  if (req.body?.attributes !== undefined) {
    if (!req.body.attributes || typeof req.body.attributes !== "object" || Array.isArray(req.body.attributes)) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["attributes"] } });
    }
    patch.attributes = req.body.attributes;
  }
  const normalized = normalizeUpdateTenantInput(req.body);
  if (!normalized.ok) {
    return res.status(400).json(validationErrorResponse(normalized.errors));
  }
  if (normalized.value.name !== undefined) {
    patch.name = normalized.value.name;
  }
  if (normalized.value.status !== undefined) {
    patch.status = normalized.value.status;
  }
  if (normalized.value.config !== undefined) {
    // Merge before write: send the complete config (stored keys + branding
    // patch) so unrelated keys such as webhookUrl/webhookSecret survive.
    patch.config = mergeBrandingConfig(tenant.config, normalized.value.config);
  }
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["templateId"] } });
  }
  const updated = await updateTenant(tenant.id, patch);
  return res.json({ tenant: updated });
}

app.patch("/api/tenants/:id", leadsRateLimit, requireAdmin, auditAdmin("tenant.update"), (req, res) =>
  withTenantMutationMetrics("update", req, res, handleTenantUpdate));

app.put("/api/tenants/:id/origins", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const origins = Array.isArray(req.body?.origins)
    ? req.body.origins.map((origin) => String(origin).trim()).filter(Boolean)
    : [];
  const invalid = origins.find((origin) => origin.length > 255 || !/^https?:\/\/\S+$/i.test(origin));
  if (invalid) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing: ["origins"], invalid },
    });
  }
  const updated = await updateTenant(tenant.id, { allowedOrigins: origins });
  clearOriginCache();
  return res.json({ tenant: updated, allowedOrigins: updated?.allowedOrigins || [] });
});

function serializeHandoff(tenant) {
  return {
    enabled: Boolean(tenant?.handoffEnabled),
    method: tenant?.handoffMethod || "email",
    email: tenant?.handoffEmail || "",
    webhookUrl: tenant?.handoffWebhookUrl || "",
    onStatus: tenant?.handoffOnStatus || "Hot",
  };
}

const HANDOFF_METHODS = new Set(["email", "webhook", "whatsapp"]);

app.get("/api/tenants/:id/handoff", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  return res.json({ tenantId: tenant.id, handoff: serializeHandoff(tenant) });
});

app.patch("/api/tenants/:id/handoff", leadsRateLimit, requireAdmin, auditAdmin("tenant.handoff.update"), async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const body = req.body || {};
  const patch = {};

  if (body.method !== undefined) {
    const method = String(body.method).trim().toLowerCase();
    if (!HANDOFF_METHODS.has(method)) {
      return res.status(400).json({
        error: { code: "INVALID_HANDOFF_METHOD", message: "طريقة التسليم غير مدعومة", allowed: [...HANDOFF_METHODS] },
      });
    }
    patch.handoffMethod = method;
  }
  if (body.enabled !== undefined) patch.handoffEnabled = Boolean(body.enabled);
  if (body.onStatus !== undefined) {
    const onStatus = String(body.onStatus).trim();
    if (!onStatus || onStatus.length > 50) {
      return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["onStatus"] } });
    }
    patch.handoffOnStatus = onStatus;
  }
  if (body.email !== undefined) {
    const email = String(body.email).trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: { code: "INVALID_HANDOFF_EMAIL", message: "بريد غير صالح" } });
    }
    patch.handoffEmail = email;
  }
  if (body.webhookUrl !== undefined) {
    const webhookUrl = String(body.webhookUrl).trim();
    if (webhookUrl) {
      const safety = await isWebhookUrlSafe(webhookUrl);
      if (!safety.ok) {
        return res.status(400).json({
          error: { code: "INVALID_WEBHOOK_URL", message: "رابط الـ webhook غير آمن", reason: safety.error },
        });
      }
    }
    patch.handoffWebhookUrl = webhookUrl;
  }
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["handoff"] } });
  }
  const updated = await updateTenant(tenant.id, patch);
  return res.json({ tenantId: tenant.id, handoff: serializeHandoff(updated) });
});

app.get("/api/tenants/:id/followup", leadsRateLimit, requireAdmin, async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  return res.json({ tenantId: tenant.id, followup: serializeFollowup(tenant) });
});

app.patch("/api/tenants/:id/followup", leadsRateLimit, requireAdmin, auditAdmin("tenant.followup.update"), async (req, res) => {
  const tenant = await getTenantById(String(req.params.id));
  if (!tenant) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const body = req.body || {};
  const patch = {};

  if (body.enabled !== undefined) patch.followupEnabled = Boolean(body.enabled);
  if (body.sequence !== undefined) {
    const validation = validateFollowupSequence(body.sequence);
    if (!validation.ok) {
      return res.status(400).json({
        error: { code: "INVALID_FOLLOWUP_SEQUENCE", message: validation.error },
      });
    }
    patch.followupSequence = validation.sequence;
  }
  if (body.quietHours !== undefined) {
    const validation = validateQuietHours(body.quietHours);
    if (!validation.ok) {
      return res.status(400).json({
        error: { code: "INVALID_QUIET_HOURS", message: validation.error },
      });
    }
    patch.followupQuietHours = validation.quietHours;
  }
  if (body.maxTouches !== undefined) {
    const maxTouches = Number(body.maxTouches);
    if (!Number.isInteger(maxTouches) || maxTouches < 0 || maxTouches > MAX_FOLLOWUP_SEQUENCE) {
      return res.status(400).json({
        error: {
          code: "INVALID_MAX_TOUCHES",
          message: `maxTouches must be an integer between 0 and ${MAX_FOLLOWUP_SEQUENCE}`,
        },
      });
    }
    patch.followupMaxTouches = maxTouches;
  }
  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: { code: "VALIDATION_FAILED", missing: ["followup"] } });
  }
  const updated = await updateTenant(tenant.id, patch);
  return res.json({ tenantId: tenant.id, followup: serializeFollowup(updated) });
});

// Human takeover (design §9.2): pause the bot on one channel session so an
// operator answers personally, and resume it to hand control back. Both
// routes resolve the session inside the requested tenant only.
app.patch(
  "/api/admin/tenants/:tenantId/sessions/:sessionId/pause",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("session.pause"),
  pauseTenantSessionHandler,
);
app.patch(
  "/api/admin/tenants/:tenantId/sessions/:sessionId/resume",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("session.resume"),
  resumeTenantSessionHandler,
);

// Tenant account management (client portal accounts, migration v5): create
// portal logins for a tenant, reset their password and enable/disable them.
// The tenant path param is the canonical tenant id, used as-is; the :userId
// routes address an account by its id alone.
app.get(
  "/api/admin/tenants/:tenantId/accounts",
  leadsRateLimit,
  requireAdmin,
  listTenantAccountsHandler,
);
app.post(
  "/api/admin/tenants/:tenantId/accounts",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("account.create"),
  createTenantAccountHandler,
);
app.post(
  "/api/admin/accounts/:userId/reset-password",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("account.reset-password"),
  resetTenantAccountPasswordHandler,
);
app.post(
  "/api/admin/accounts/:userId/set-status",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("account.set-status"),
  setTenantAccountStatusHandler,
);

// Admin usage & overview (Task 8, design §5.3): monthly llm_usage aggregation
// per tenant and the platform overview counts for the admin Overview panel.
app.get("/api/admin/usage/monthly", leadsRateLimit, requireAdmin, adminMonthlyUsageHandler);
app.get("/api/admin/overview", leadsRateLimit, requireAdmin, adminOverviewHandler);

// Admin knowledge gaps (Task 10, design §5.7): cross-tenant listing with the
// dashboard summary, and closing any tenant's gap — the tenantId comes from
// the gap row, admin is not tenant-bound. The close writes the answer into
// the answering tenant's manual Q&A file and is audited.
app.get("/api/admin/knowledge-gaps", leadsRateLimit, requireAdmin, adminKnowledgeGapsListHandler);
app.post(
  "/api/admin/knowledge-gaps/:id/close",
  leadsRateLimit,
  requireAdmin,
  auditAdmin("knowledge-gap.close"),
  adminKnowledgeGapCloseHandler,
);

app.post("/api/widget/lead", leadRateLimit, sanitizeRequest, widgetLeadHandler);

app.post("/api/admin/login", adminLoginRateLimit, async (req, res) => {
  const { password } = req.body || {};
  if (!verifyAdminPassword(password)) {
    return res.status(401).json({ error: { code: "INVALID_ADMIN_PASSWORD" } });
  }
  // Clear the login failure counter on successful login
  // Use the same key generator as the rate limiter for consistency
  const clientIp = ipKeyGenerator(req.ip || req.headers?.["x-forwarded-for"] || "unknown");
  try {
    await adminLoginStore.resetKey(clientIp);
  } catch {
    // Ignore errors - don't block login if reset fails
  }
  const token = createSessionToken();
  setSessionCookie(res, token);
  return res.json({ ok: true });
});

app.post("/api/admin/logout", (req, res) => {
  clearSessionCookie(res);
  return res.json({ ok: true });
});

// ---- Client portal (tenant users) ------------------------------------------
// The portal session namespace (lib/portal-auth.js) is independent from the
// admin one: logging into the portal never grants admin, and each logout
// clears only its own cookie. tenantId always comes from the session, never
// from the request body or query.

const INVALID_CREDENTIALS_MESSAGE = "بيانات الدخول غير صحيحة";

// Anti-enumeration: an unknown email must not answer faster than a wrong
// password, so every failure runs one scrypt verification — against a
// throwaway hash (never stored) when the account does not exist.
let unknownEmailHashPromise = null;
function unknownEmailPasswordHash() {
  if (!unknownEmailHashPromise) {
    unknownEmailHashPromise = hashPortalPassword("ys-portal-unknown-account-placeholder");
  }
  return unknownEmailHashPromise;
}

app.post("/api/portal/login", portalLoginRateLimit, async (req, res) => {
  const { email, password } = req.body || {};
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const user = normalizedEmail ? await getTenantUserByEmail(normalizedEmail) : null;
  const passwordOk =
    typeof password === "string" &&
    (await verifyPortalPassword(password, user ? user.passwordHash : await unknownEmailPasswordHash()));
  // One generic failure for unknown email, wrong password and disabled
  // accounts alike — no user enumeration.
  if (!user || user.status !== "active" || !passwordOk) {
    return res
      .status(401)
      .json({ error: { code: "INVALID_CREDENTIALS", message: INVALID_CREDENTIALS_MESSAGE } });
  }
  // Clear the login failure counter on successful login (mirrors admin).
  const clientIp = ipKeyGenerator(req.ip || req.headers?.["x-forwarded-for"] || "unknown");
  try {
    await portalLoginStore.resetKey(clientIp);
  } catch {
    // Ignore errors - don't block login if reset fails
  }
  await touchTenantUserLogin(user.id);
  const token = createPortalSessionToken({ id: user.id, tenantId: user.tenantId });
  setPortalSessionCookie(res, token);
  return res.json({ ok: true, user: { email: user.email, tenantId: user.tenantId } });
});

app.post("/api/portal/logout", requireTenantUser, (req, res) => {
  clearPortalSessionCookie(res);
  return res.json({ ok: true });
});

app.post("/api/portal/change-password", requireTenantUser, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  // Passwords are opaque exact strings: validate the RAW length and hash the
  // raw string (never trimmed) — consistent with admin create/reset and
  // portal login, which also verify the raw input.
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return res.status(400).json({
      error: { code: "WEAK_PASSWORD", message: "كلمة السر الجديدة لازم تكون 8 حروف على الأقل" },
    });
  }
  const user = await getTenantUserById(req.portalUser.id);
  const currentOk =
    typeof currentPassword === "string" &&
    Boolean(user) &&
    (await verifyPortalPassword(currentPassword, user.passwordHash));
  if (!user || !currentOk) {
    return res
      .status(400)
      .json({ error: { code: "INVALID_CREDENTIALS", message: INVALID_CREDENTIALS_MESSAGE } });
  }
  await updateTenantUserPassword(user.id, await hashPortalPassword(newPassword));
  return res.json({ ok: true });
});

// Portal leads + conversation transcripts (client portal). Both routes run
// under requireTenantUser and resolve tenantId from the portal session only —
// a tenantId in the query string is ignored by design.
app.get("/api/portal/leads", requireTenantUser, portalLeadsListHandler);
app.get("/api/portal/leads/:id", requireTenantUser, portalLeadDetailHandler);

// Portal knowledge-gap manager (Task 10): the session tenant's ask-and-learn
// gaps — list + close. Mounted under requireTenantUser before the knowledge
// router; the tenantId comes from the session only (a ?tenantId= override is
// ignored) and another tenant's gap id answers 404 exactly like a missing one
// (Review Focus #5).
app.use("/api/portal/knowledge/gaps", requireTenantUser, portalGapsRouter);
// Portal knowledge manager + widget/origins (client portal). The knowledge
// router mounts under requireTenantUser so every route resolves the tenant
// from the session only; the manual Q&A file it manages is protected from
// deletion in every path (this router and the admin delete handler).
app.use("/api/portal/knowledge", requireTenantUser, portalKnowledgeRouter);
// Portal notifications (client portal). Mounted under requireTenantUser so
// every route resolves the tenant from the session only; marking another
// tenant's notification read answers 404 like a missing one.
app.use("/api/portal/notifications", requireTenantUser, portalNotificationsRouter);
app.get("/api/portal/widget", requireTenantUser, portalWidgetHandler);
app.put("/api/portal/origins", requireTenantUser, portalOriginsUpdateHandler);

// Portal branding + analytics (client portal). Branding validates the
// tenant's config colors/logo server-side (invalid values fall back to the
// platform palette); analytics re-scopes the admin overview to the session
// tenant — a tenantId in the query string is ignored by design.
app.get("/api/portal/branding", requireTenantUser, portalBrandingHandler);
app.get("/api/portal/analytics", requireTenantUser, portalAnalyticsHandler);
// Portal learning-loop value snapshot (Task 11, spec §5.7): the session
// tenant's monthly instantly-answered share, gaps opened/closed and hot
// leads. Mounted under requireTenantUser — the tenantId comes from the
// session only and a ?tenantId= override is ignored (Review Focus #5).
app.get("/api/portal/value-snapshot", requireTenantUser, portalValueSnapshotHandler);

// The portal page itself: the static SPA shell. It ships platform-branded
// and login-first; tenant identity is applied client-side from
// /api/portal/branding after the session probe (never baked into the HTML).
// Served as root + relative path: send's dotfile guard false-positives on
// every "." segment of an absolute path (e.g. a checkout under ~/.local).
app.get("/portal", (req, res) => {
  res.sendFile("index.html", { root: path.join(publicDir, "portal") });
});

app.get("/api/admin/audit", requireAdmin, async (req, res) => {
  const { limit = 100, offset = 0, actor, action, tenantId } = req.query;
  const { getAdminAudit } = await import("../lib/audit.js");
  const result = await getAdminAudit({
    limit: Math.min(Math.max(Number(limit), 1), 500),
    offset: Math.max(Number(offset), 0),
    actor: actor || undefined,
    action: action || undefined,
    tenantId: tenantId || undefined,
  });
  return res.json(result);
});

app.patch("/api/leads/:id/status", requireAdmin, auditAdmin("lead.status.update"), async (req, res) => {
  const leadId = String(req.params.id);
  const requested = String(req.body?.status ?? "").trim();
  const { lead } = await getLead(leadId);
  if (!lead) {
    return res.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "الطلب مش موجود" } });
  }
  const transition = validateStatusTransition(lead.Status, requested);
  if (!transition.ok) {
    return res.status(400).json({
      error: { code: transition.code, message: transition.message, from: lead.Status, to: requested },
    });
  }
  const result = await updateLead(leadId, { status: requested });
  const handoff = await runLeadHandoff({
    lead: result.lead,
    tenantId: result.lead?.tenantId || lead.tenantId,
  });
  return res.json({ success: true, lead: result.lead, status: normalizeStatus(requested), handoff });
});

app.patch("/api/leads/:row", requireAdmin, auditAdmin("lead.update"), async (req, res) => {
  const leadId = String(req.params.row);
  const { status, notes } = req.body || {};
  const result = await updateLead(leadId, { status, notes });
  return res.json({ success: true, lead: result.lead });
});

app.delete("/api/leads/:row", requireAdmin, auditAdmin("lead.delete"), async (req, res) => {
  const leadId = String(req.params.row);
  const result = await updateLead(leadId, { status: "Deleted" });
  return res.json({ success: true, lead: result.lead });
});

app.get("/api/leads/:row", requireAdmin, async (req, res) => {
  const leadId = String(req.params.row);
  const { lead } = await getLead(leadId);
  return res.json({ lead });
});

app.post("/api/admin/backup", requireAdmin, auditAdmin("admin.backup"), async (req, res) => {
  const result = await createBackup();
  return res.json({ ok: true, ...result });
});

app.post("/api/admin/restore", requireAdmin, auditAdmin("admin.restore"), async (req, res) => {
  try {
    const filePath = resolveBackupFilePath(req.body?.filePath);
    const result = await restoreBackup({ filePath });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({
      error: { code: err?.code || "INVALID_BACKUP_PATH", message: err?.message || "مسار النسخة غير صالح" },
    });
  }
});

app.use(express.static(publicDir));

app.use((req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "المسار مش موجود" } });
});

// Basic error handling middleware. Internal messages are logged server-side
// only; clients get a generic message so stack/database details never leak.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = err?.status || 500;
  console.error("[ERROR HANDLER]", err?.message || err, "status:", status, "path:", req.path);
  if (status >= 500) {
    logError(err);
  }
  const message =
    status >= 500 ? "حدث خطأ داخلي. حاول مرة أخرى." : err?.message || "طلب غير صالح";
  res.status(status).json({
    error: { code: status === 500 ? "INTERNAL_ERROR" : "BAD_REQUEST", message },
  });
}

app.use(errorHandler);

export async function start() {
  // Use shared bootstrap promise - runs validation + migration + DB reachability exactly once
  await ensureBootstrap();
  const server = app.listen(config.port, () => {
    console.log(`YS AI Solutions server listening on port ${config.port}`);
  });
  const shutdown = (signal) => {
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(0);
    }, 30_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  return server;
}

// Vercel imports this module and uses the default export; only bind a port
// when the file is executed directly (local dev / `node src/server.js`).
export default app;

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  start().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
