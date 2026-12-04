// Phase 6 widget API — client config + widget lead capture.

import { getTenantConfig } from "../lib/tenant.js";
import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { saveLead } from "../lib/db-service.js";
import { sendLeadWebhook } from "../lib/webhook.js";
import { normalizeLead } from "../lib/lead-fields.js";
import { getTemplate } from "../lib/templates/index.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lib/lead-automation.js";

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
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
  }
  const template = getTemplate(tenantConfig.templateId) || getTemplate("realestate");
  return res.json({
    clientId: tenantConfig.clientId,
    tenantId: tenantConfig.tenantId,
    name: tenantConfig.name,
    primaryColor: tenantConfig.primaryColor,
    accentColor: tenantConfig.accentColor,
    greeting: tenantConfig.greeting || template.greeting,
    logo: tenantConfig.logo,
    phone: tenantConfig.phone,
    email: tenantConfig.email,
    status: tenantConfig.status,
    subscription: tenantConfig.subscription,
    templateId: template.id,
    industry: template.industry,
    requiredLeadFields: template.requiredLeadFields,
    quickReplies: template.quickReplies,
  });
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

  const tenantConfig = await getTenantConfig(clientId);
  if (!tenantConfig) {
    return res.status(404).json({ error: { code: "TENANT_NOT_FOUND", message: "عميل غير موجود" } });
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
    source: "widget",
    clientId,
    tenantId: tenantConfig.tenantId,
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });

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
