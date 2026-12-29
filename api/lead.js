// Phase 3 real lead capture handler — validation + scoring + database save.
//
// Mirrors the widget lead flow (api/widget.js/widgetLeadHandler): clientId
// based tenant resolution, origin-check parity with /api/chat, Idempotency-Key
// honoring with a bounded replay cache, and validation before side effects.

import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { saveLead } from "../lib/db-service.js";
import { normalizeLead } from "../lib/lead-fields.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lib/lead-automation.js";
import { DEFAULT_TENANT_ID } from "../lib/tenant-defaults.js";
import { getTenantConfig } from "../lib/tenant.js";
import { isOriginAllowed, isTenantOriginAllowedForClient } from "../lib/security.js";
import { logError } from "../lib/monitoring.js";

// Idempotency keys are short client-generated identifiers (UUIDs in the
// widget). The cap keeps request headers from bloating lead attributes.
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

// Bounded idempotency replay cache: 24h TTL, max ~1,000 entries, oldest
// evicted. A replayed Idempotency-Key returns the original result without
// re-running the save or the handoff/follow-up side effects.
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_KEYS = 1_000;
const idempotencyCache = new Map(); // key => { result, expiresAt }

function idempotencyGet(key) {
  const entry = idempotencyCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    idempotencyCache.delete(key);
    return null;
  }
  return entry.result;
}

function idempotencySet(key, result) {
  if (idempotencyCache.size >= IDEMPOTENCY_MAX_KEYS) {
    const oldest = idempotencyCache.keys().next().value;
    if (oldest !== undefined) {
      idempotencyCache.delete(oldest);
    }
  }
  idempotencyCache.set(key, { result, expiresAt: Date.now() + IDEMPOTENCY_TTL_MS });
}

/**
 * Lead handler — validation, scoring, database save.
 *
 * @param {object} req
 * @param {object} res
 * @returns Promise<void>
 */
export async function leadHandler(req, res) {
  const lead = req.body || {};
  const clientId = String(lead.clientId || "").trim();

  // Idempotency key comes from the header only; a body-supplied key is ignored
  // so clients cannot forge or collide with keyed leads.
  const idempotencyKey = String(req.headers?.["idempotency-key"] || "").trim();
  if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return res.status(400).json({
      error: { code: "INVALID_IDEMPOTENCY_KEY", message: "مفتاح الطلب مش صالح." },
      message: "مفتاح الطلب مش صالح.",
    });
  }
  // Tenant resolution: clientId → tenant (widget parity). When no clientId is
  // provided the generic lead endpoint falls back to the default tenant.
  let tenantId = DEFAULT_TENANT_ID;
  if (clientId) {
    const tenantConfig = await getTenantConfig(clientId);
    if (!tenantConfig) {
      return res.status(404).json({
        error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" },
      });
    }
    tenantId = tenantConfig.tenantId;
  }

  // Scope the idempotency key to the resolved tenant so tenant B replaying
  // tenant A's Idempotency-Key receives its own processing, not tenant A's
  // cached result. The tenant is resolved before the idempotency lookup.
  const idempotencyCacheKey = idempotencyKey ? `${tenantId}:${idempotencyKey}` : null;

  // Origin check parity with /api/chat (design §7.2): a browser submission must
  // come from the platform itself or from an origin this tenant registered for
  // its widget. Non-browser clients send no Origin header; the endpoint stays
  // public and rate-limited for them.
  const origin = req.headers?.origin;
  if (origin) {
    const originAllowed =
      isOriginAllowed(origin) || (await isTenantOriginAllowedForClient(origin, tenantId));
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

  // Only the Idempotency-Key header counts; strip any body-supplied key.
  delete attributes.idempotency_key;
  if (idempotencyKey) attributes.idempotency_key = idempotencyKey;

  // Idempotency replay: return the original result and never re-run side effects.
  if (idempotencyCacheKey) {
    const cached = idempotencyGet(idempotencyCacheKey);
    if (cached) {
      return res.status(201).json(cached);
    }
  }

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
    source: "chat",
    tenantId,
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });

  // A replayed Idempotency-Key means the lead already exists: answer 409
  // with an error object and never run the side effects twice — and never
  // cache a fake 201 for the duplicate (widget parity: api/widget.js).
  if (saved?.duplicate) {
    return res.status(409).json({
      error: { code: "DUPLICATE_LEAD", message: "الطلب اتسجل قبل كده." },
    });
  }

  const result = {
    lead: { ...savedLead, id: saved.lead?.id || saved.id || null },
    score: scoreResult.score,
    classification: scoreResult.classification,
    saved: saved.success,
  };

  // Handoff/follow-ups run only after validation, wrapped so a throwing side
  // effect never 500s an already-saved lead (and a retry is idempotent).
  try {
    const handoff = await runLeadHandoff({ lead: saved.lead || savedLead, tenantId });
    const followup = await scheduleLeadFollowups({ lead: saved.lead || savedLead, tenantId });
    result.handoff = handoff;
    result.followup = followup;
  } catch (error) {
    logError(error);
  }

  if (idempotencyCacheKey) {
    idempotencySet(idempotencyCacheKey, result);
  }

  return res.status(201).json(result);
}
