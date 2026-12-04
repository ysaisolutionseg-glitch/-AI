// Shared post-capture automation: resolve the tenant and deliver a handoff when
// the new or updated lead has reached the configured trigger.

import { getTenantById, scheduleFollowupsForLead, updateLead } from "./db-service.js";
import { handoffLeadPatch, triggerLeadHandoff } from "./handoff.js";
import { serializeFollowup } from "./followup.js";

function tenantSettings(tenant) {
  return {
    enabled: Boolean(tenant?.handoffEnabled),
    method: tenant?.handoffMethod || "email",
    email: tenant?.handoffEmail || "",
    webhookUrl: tenant?.handoffWebhookUrl || "",
    onStatus: tenant?.handoffOnStatus || "Hot",
  };
}

/**
 * Trigger a handoff for a lead and persist the delivery result.
 *
 * @param {object} params
 * @param {object} params.lead
 * @param {string} params.tenantId
 * @returns {Promise<object>}
 */
export async function runLeadHandoff({ lead, tenantId } = {}) {
  if (!lead || !tenantId) return { triggered: false, skipped: true, reason: "missing-lead" };
  const tenant = await getTenantById(tenantId);
  if (!tenant) return { triggered: false, skipped: true, reason: "unknown-tenant" };
  const result = await triggerLeadHandoff({
    lead,
    tenant,
    settings: tenantSettings(tenant),
  });
  if (!result.triggered) return result;
  const patch = handoffLeadPatch(result);
  if (lead.id && Object.keys(patch).length > 0) {
    const updated = await updateLead(lead.id, patch);
    return { ...result, lead: updated?.lead || lead };
  }
  return result;
}

/**
 * Schedule the tenant's follow-up sequence after a lead is created.
 *
 * @param {object} params
 * @param {object} params.lead
 * @param {string} params.tenantId
 * @param {Date} [params.now]
 * @returns {Promise<{scheduled: number, jobs: object[]}>}
 */
export async function scheduleLeadFollowups({ lead, tenantId, now } = {}) {
  if (!lead?.id || !tenantId) return { scheduled: 0, jobs: [] };
  const tenant = await getTenantById(tenantId);
  if (!tenant) return { scheduled: 0, jobs: [] };
  const settings = serializeFollowup(tenant);
  if (!settings.enabled) return { scheduled: 0, jobs: [] };
  return scheduleFollowupsForLead({
    leadId: lead.id,
    tenantId: tenant.id,
    settings,
    now: now || new Date(),
    startAt: now || new Date(),
  });
}
