// Follow-up queue processor. Claims due jobs atomically, then delivers them
// through the channel the tenant actually has (design §9.2): a WhatsApp
// approved template when one is configured, otherwise the collected lead
// email, otherwise the touch is skipped and logged. A claimed job never
// returns to `pending` after a successful send, so a repeated cron run cannot
// deliver the same touch twice.

import {
  claimDueFollowupJobs,
  getChannelConfig,
  getConversations,
  getLead,
  getTenantById,
  updateFollowupJob,
} from "./db-service.js";
import { getChannel } from "./channels/registry.js";
import { buildFollowupEmail, sendEmail } from "./email.js";
import {
  isQuietTime,
  nextAllowedTime,
  serializeFollowup,
  whatsappFollowupTemplateName,
} from "./followup.js";
import { normalizeStatus } from "./lead-status.js";

function firstValue(lead, ...keys) {
  for (const key of keys) {
    const value = lead?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return "";
}

function leadEmail(lead) {
  const direct = firstValue(lead, "Email", "email");
  if (direct) return String(direct).trim();
  const attributes = firstValue(lead, "Attributes", "attributes");
  if (attributes && typeof attributes === "object") {
    return String(attributes.email || attributes.Email || "").trim();
  }
  return "";
}

// WhatsApp Cloud API addresses recipients by international number without a
// plus sign; captured leads store the Egyptian national format (01XXXXXXXXX).
// A 00 international prefix (e.g. 00201008920677) is normalized the same way.
export function toWhatsAppRecipient(phone) {
  let digits = String(phone || "").replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("20") && digits.length >= 12) return digits;
  if (digits.startsWith("0")) return `20${digits.slice(1)}`;
  return digits;
}

async function sendWhatsAppTemplateFollowup({ job, lead, tenant, templateName, fetchImpl }) {
  const adapter = getChannel("whatsapp");
  if (!adapter) {
    return { success: false, skipped: true, error: "WHATSAPP_CHANNEL_UNAVAILABLE" };
  }
  const configRow = await getChannelConfig(tenant?.id || job.tenantId, "whatsapp");
  const config = configRow?.config || {};
  if (!adapter.isConfigured(config)) {
    return { success: false, skipped: true, error: "WHATSAPP_NOT_CONFIGURED" };
  }
  const recipient = toWhatsAppRecipient(firstValue(lead, "Phone", "phone"));
  if (!recipient) {
    return { success: false, skipped: true, error: "Lead phone is not configured" };
  }
  // An approved template is valid inside and outside the 24-hour window, so
  // follow-up touches scheduled past the window still deliver.
  return adapter.send({
    externalUserId: recipient,
    template: { name: templateName, language: { code: "ar" } },
    config,
    fetchImpl,
  });
}

function hasReplied(conversations, job) {
  if (!Array.isArray(conversations)) return false;
  const scheduled = new Date(job.createdAt || job.scheduledAt || 0).getTime();
  return conversations.some(
    (conversation) =>
      conversation?.role === "user" &&
      new Date(conversation.createdAt || 0).getTime() >= scheduled,
  );
}

/**
 * Process due follow-up jobs.
 *
 * @param {object} [params]
 * @param {Date} [params.now]
 * @param {number} [params.limit]
 * @param {object} [params.transport] nodemailer-compatible transport
 * @param {Function} [params.fetchImpl] fetch implementation for the WhatsApp adapter
 * @returns {Promise<{processed: number, sent: number, skipped: number, failed: number, rescheduled: number}>}
 */
export async function processDueFollowups({ now = new Date(), limit = 50, transport, fetchImpl } = {}) {
  const summary = { processed: 0, sent: 0, skipped: 0, failed: 0, rescheduled: 0 };
  const { jobs } = await claimDueFollowupJobs({ now, limit });
  if (!jobs.length) return summary;
  const current = now instanceof Date ? now : new Date(now);

  for (const job of jobs) {
    summary.processed += 1;
    try {
      const { lead } = await getLead(job.leadId);
      if (!lead) {
        await updateFollowupJob(job.id, { status: "failed", lastError: "Lead not found" });
        summary.failed += 1;
        continue;
      }
      if (["won", "lost", "deleted"].includes(normalizeStatus(lead.Status))) {
        await updateFollowupJob(job.id, { status: "cancelled", lastError: "lead-closed" });
        summary.skipped += 1;
        continue;
      }
      const { conversations } = await getConversations(job.leadId);
      if (hasReplied(conversations, job)) {
        await updateFollowupJob(job.id, { status: "cancelled", lastError: "replied" });
        summary.skipped += 1;
        continue;
      }

      const tenant = await getTenantById(job.tenantId);
      const settings = serializeFollowup(tenant);
      // Follow-ups are disabled unless the tenant explicitly opted in.
      if (!settings.enabled) {
        await updateFollowupJob(job.id, {
          status: "skipped",
          lastError: "Follow-ups are disabled for this tenant",
        });
        summary.skipped += 1;
        continue;
      }
      if (isQuietTime(current, settings.quietHours)) {
        await updateFollowupJob(job.id, {
          status: "pending",
          scheduledAt: nextAllowedTime(current, settings.quietHours).toISOString(),
        });
        summary.rescheduled += 1;
        continue;
      }

      const templateName = whatsappFollowupTemplateName(tenant?.config);
      let delivery = null;
      if (job.channel === "whatsapp" && templateName) {
        delivery = await sendWhatsAppTemplateFollowup({ job, lead, tenant, templateName, fetchImpl });
        // A skipped template delivery (channel unconfigured, template
        // unapproved, lead phone missing) must not lose the touch: fall back
        // to the email collected during qualification. A genuine transport
        // failure (success: false without skipped) is never retried over
        // email, to avoid double-sends.
        if (delivery?.skipped) {
          const to = leadEmail(lead);
          if (to) {
            const mail = buildFollowupEmail({ lead, tenant, message: job.messageAr });
            delivery = await sendEmail({ to, ...mail, transport });
          } else {
            delivery = {
              ...delivery,
              error: `${delivery.error || "WhatsApp template delivery was skipped"} (no lead email for fallback)`,
            };
          }
        }
      } else if (job.channel !== "email" && job.channel !== "whatsapp") {
        delivery = { success: false, skipped: true, error: `Channel "${job.channel}" is not configured` };
      } else {
        // Email channel, or a WhatsApp touch without a template falling back
        // to the email collected during qualification.
        const to = leadEmail(lead);
        if (!to) {
          delivery = {
            success: false,
            skipped: true,
            error:
              job.channel === "whatsapp"
                ? "No WhatsApp template or lead email is configured"
                : "Lead email is not configured",
          };
        } else {
          const mail = buildFollowupEmail({ lead, tenant, message: job.messageAr });
          delivery = await sendEmail({ to, ...mail, transport });
        }
      }

      if (delivery.success) {
        await updateFollowupJob(job.id, {
          status: "sent",
          sentAt: current.toISOString(),
          lastError: null,
        });
        summary.sent += 1;
      } else if (delivery.skipped) {
        await updateFollowupJob(job.id, {
          status: "skipped",
          lastError: delivery.error || "Follow-up was skipped",
        });
        summary.skipped += 1;
      } else {
        await updateFollowupJob(job.id, {
          status: "failed",
          lastError: delivery.error || "Follow-up delivery failed",
        });
        summary.failed += 1;
      }
    } catch (err) {
      await updateFollowupJob(job.id, {
        status: "failed",
        lastError: err?.message || String(err),
      });
      summary.failed += 1;
    }
  }

  return summary;
}
