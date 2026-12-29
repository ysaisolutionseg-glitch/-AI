// Phase 6 widget API — client config + widget lead capture.

import crypto from "node:crypto";
import { getTenantConfig } from "../lib/tenant.js";
import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { linkConversationsToLead, saveLead } from "../lib/db-service.js";
import { sendLeadWebhook } from "../lib/webhook.js";
import { normalizeLead } from "../lib/lead-fields.js";
import { getTemplate } from "../lib/templates/index.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lib/lead-automation.js";
import { isOriginAllowed, isTenantOriginAllowedForClient } from "../lib/security.js";
import { logError } from "../lib/monitoring.js";

// Idempotency keys are short client-generated identifiers (UUIDs in the
// widget). The cap keeps request headers from bloating lead attributes.
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

// The widget config is public branding data (name, colors, greeting, logo,
// template): every widget page load would otherwise hit the tenant store. A
// short shared-cache TTL + strong ETag absorbs the repeat traffic; 404s stay
// uncacheable so a typo'd clientId is never negatively cached.
const WIDGET_CONFIG_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

/**
 * True when an If-None-Match header contains the given strong ETag. Handles
 * weak (W/) prefixes, quoted and unquoted values, and comma-separated
 * candidate lists (pinned by tests/widget-cache.test.js).
 */
function ifNoneMatchMatches(headerValue, etag) {
  if (!headerValue) return false;
  return String(headerValue)
    .split(",")
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .some((candidate) => {
      const normalized = candidate.replace(/^W\//i, "").replace(/^"(.*)"$/, "$1");
      return normalized === etag.replace(/^"(.*)"$/, "$1");
    });
}

/**
 * Widget config handler — resolve tenant config by client id.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function widgetConfigHandler(req, res) {
  const clientId = String(req.params?.clientId || "");
  const tenantConfig = await getTenantConfig(clientId);
  if (!tenantConfig) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const template = getTemplate(tenantConfig.templateId) || getTemplate("realestate");
  const payload = {
    clientId: tenantConfig.clientId,
    tenantId: tenantConfig.tenantId,
    name: tenantConfig.name,
    primaryColor: tenantConfig.primaryColor,
    accentColor: tenantConfig.accentColor,
    greeting: tenantConfig.greeting || template.greeting,
    logo: tenantConfig.logo,
    phone: tenantConfig.phone,
    email: tenantConfig.email,
    templateId: template.id,
    industry: template.industry,
    requiredLeadFields: template.requiredLeadFields,
    quickReplies: template.quickReplies,
  };
  // Strong ETag over the exact response body: any config change flips it,
  // identical configs keep it stable across requests and processes.
  const etag = `"${crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex")}"`;
  res.setHeader("Cache-Control", WIDGET_CONFIG_CACHE_CONTROL);
  res.setHeader("ETag", etag);
  if (ifNoneMatchMatches(req.headers?.["if-none-match"], etag)) {
    return res.status(304).end();
  }
  return res.json(payload);
}

/**
 * Widget lead handler — same as lead handler with client tracking + webhook.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function widgetLeadHandler(req, res) {
  const clientId = String(req.params?.clientId || req.body?.clientId || "");
  const lead = { ...(req.body || {}), clientId, source: "widget" };

  const idempotencyKey = String(req.headers?.["idempotency-key"] || "").trim();
  if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return res.status(400).json({
      error: { code: "INVALID_IDEMPOTENCY_KEY", message: "مفتاح الطلب مش صالح." },
      message: "مفتاح الطلب مش صالح.",
    });
  }

  const tenantConfig = await getTenantConfig(clientId);
  if (!tenantConfig) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }

  // Origin check (design §7.2): a browser submission must come from the
  // platform itself or from an origin this tenant registered for its widget.
  // Non-browser clients send no Origin header; the endpoint stays public and
  // rate-limited for them, exactly as before this check existed.
  const origin = req.headers?.origin;
  if (origin) {
    const originAllowed =
      isOriginAllowed(origin) ||
      (await isTenantOriginAllowedForClient(origin, tenantConfig.tenantId));
    if (!originAllowed) {
      return res.status(403).json({
        error: { code: "ORIGIN_FORBIDDEN", message: "مصدر الطلب مش مسموح له يبعت لعميل ده." },
      });
    }
  }

  const phone = validatePhone(lead.phone);
  const { topic, propertyType, attributes } = normalizeLead(lead);
  const missing = [];
  if (!lead.name) missing.push("name");
  if (!topic) missing.push("topic");
  if (!phone.valid) missing.push("phone");

  if (missing.length > 0) {
    return res.status(400).json({
      error: { code: "VALIDATION_FAILED", missing },
      message: "بيانات ناقصة — مش تقدر تحفظ طلب لازم تكون فيه كل الحقول المطلوبة.",
    });
  }

  // Only the Idempotency-Key header counts; a body-supplied key (any type)
  // is stripped so clients cannot forge or collide with keyed leads.
  delete attributes.idempotency_key;
  if (idempotencyKey) attributes.idempotency_key = idempotencyKey;

  const scoreResult = computeLeadScore({
    budget: lead.budget,
    location: lead.location,
    propertyType,
    phone: phone.normalized,
    isComplete: true,
  });

  const savedLead = {
    name: lead.name,
    propertyType,
    topicKey: topic.key,
    topicValue: topic.value,
    purpose: lead.purpose,
    budget: lead.budget,
    location: lead.location,
    phone: phone.normalized,
    attributes,
    score: scoreResult.score,
    classification: scoreResult.classification,
    status: "new",
    source: "widget",
    clientId,
    tenantId: tenantConfig.tenantId,
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });

  // A replayed Idempotency-Key means the lead already exists: answer 409
  // with an error object and never run the side effects twice.
  if (saved?.duplicate) {
    return res.status(409).json({
      error: { code: "DUPLICATE_LEAD", message: "الطلب اتسجل قبل كده." },
    });
  }

  // When the widget identified the visitor, attach that visitor's earlier
  // lead-less web transcript rows to the lead. Rows of other visitors (and
  // rows without a visitor id) are never linked.
  const rawVisitorId = req.body?.visitorId;
  const visitorId = typeof rawVisitorId === "string" ? rawVisitorId.trim().slice(0, 128) : "";
  const savedLeadId = saved.lead?.id || saved.id || null;
  if (visitorId && savedLeadId) {
    try {
      await linkConversationsToLead({
        tenantId: tenantConfig.tenantId,
        channel: "web",
        externalUserId: visitorId,
        leadId: savedLeadId,
      });
    } catch (error) {
      logError(error);
    }
  }

  const handoff = await runLeadHandoff({
    lead: saved.lead || savedLead,
    tenantId: tenantConfig.tenantId,
  });
  const followup = await scheduleLeadFollowups({
    lead: saved.lead || savedLead,
    tenantId: tenantConfig.tenantId,
  });

  const tenant = tenantConfig;
  const webhookResult = tenant?.webhookUrl
    ? await sendLeadWebhook({ webhookUrl: tenant.webhookUrl, webhookSecret: tenant.webhookSecret, event: "lead.created", lead: savedLead, tenant })
    : { success: true, skipped: true };

  return res.status(201).json({
    lead: { ...savedLead, id: saved.lead?.id || saved.id || null },
    score: scoreResult.score,
    classification: scoreResult.classification,
    saved: saved.success,
    clientId,
    handoff,
    followup,
    webhook: webhookResult,
  });
}
