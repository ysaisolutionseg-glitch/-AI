// Follow-up queue processor. Claims due jobs atomically, then sends them via
// email. A claimed job never returns to `pending` after a successful send, so a
// repeated cron run cannot deliver the same touch twice.

import {
  claimDueFollowupJobs,
  getConversations,
  getLead,
  getTenantById,
  updateFollowupJob,
} from "./db-service.js";
import { buildFollowupEmail, sendEmail } from "./email.js";
import {
  isQuietTime,
  nextAllowedTime,
  serializeFollowup,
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
 * @returns {Promise<{processed: number, sent: number, skipped: number, failed: number, rescheduled: number}>}
 */
export async function processDueFollowups({ now = new Date(), limit = 50, transport } = {}) {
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
      if (isQuietTime(current, settings.quietHours)) {
        await updateFollowupJob(job.id, {
          status: "pending",
          scheduledAt: nextAllowedTime(current, settings.quietHours).toISOString(),
        });
        summary.rescheduled += 1;
        continue;
      }

      if (job.channel !== "email") {
        await updateFollowupJob(job.id, {
          status: "skipped",
          lastError: `Channel "${job.channel}" is not configured`,
        });
        summary.skipped += 1;
        continue;
      }

      const to = leadEmail(lead);
      if (!to) {
        await updateFollowupJob(job.id, {
          status: "skipped",
          lastError: "Lead email is not configured",
        });
        summary.skipped += 1;
        continue;
      }

      const mail = buildFollowupEmail({ lead, tenant, message: job.messageAr });
      const delivery = await sendEmail({ to, ...mail, transport });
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
          lastError: delivery.error || "Email was skipped",
        });
        summary.skipped += 1;
      } else {
        await updateFollowupJob(job.id, {
          status: "failed",
          lastError: delivery.error || "Email delivery failed",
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
