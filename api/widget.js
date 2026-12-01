// Phase 6 widget API — client config + widget lead capture.

import { getTenantConfig } from "../lib/tenant.js";
import { validatePhone } from "../lib/phones.js";
import { computeLeadScore } from "../lib/scoring.js";
import { saveLead } from "../lib/db-service.js";
import { sendLeadWebhook } from "../lib/webhook.js";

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
  return res.json({
    clientId: tenantConfig.clientId,
    tenantId: tenantConfig.tenantId,
    name: tenantConfig.name,
    primaryColor: tenantConfig.primaryColor,
    accentColor: tenantConfig.accentColor,
    greeting: tenantConfig.greeting,
    logo: tenantConfig.logo,
    phone: tenantConfig.phone,
    email: tenantConfig.email,
    status: tenantConfig.status,
    subscription: tenantConfig.subscription,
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
  const missing = [];
  if (!lead.name) missing.push("name");
  if (!lead.propertyType) missing.push("propertyType");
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
    propertyType: lead.propertyType,
    phone: phone.normalized,
    isComplete: true,
  });

  const savedLead = {
    name: lead.name,
    propertyType: lead.propertyType,
    purpose: lead.purpose,
    budget: lead.budget,
    location: lead.location,
    phone: phone.normalized,
    score: scoreResult.score,
    classification: scoreResult.classification,
    status: "New Lead",
    source: "widget",
    clientId,
    tenantId: tenantConfig.tenantId,
  };

  const saved = await saveLead({ ...savedLead, Timestamp: new Date().toISOString() });

  const tenant = tenantConfig;
  const webhookResult = tenant?.webhookUrl
    ? await sendLeadWebhook({ webhookUrl: tenant.webhookUrl, webhookSecret: tenant.webhookSecret, event: "lead.created", lead: savedLead, tenant })
    : { success: true, skipped: true };

  return res.status(201).json({
    lead: savedLead,
    score: scoreResult.score,
    classification: scoreResult.classification,
    saved: saved.success,
    clientId,
    webhook: webhookResult,
  });
}
