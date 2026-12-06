// Multi-channel conversation handler.
//
// One session per (tenant, channel, external user). The session stores the
// existing qualification-engine state, so every channel drives the same
// template flow while keeping its own isolated transcript.

import { createConversationEngine } from "./engine.js";
import { getTemplate } from "../templates/index.js";
import { validatePhone } from "../phones.js";
import { computeLeadScore } from "../scoring.js";
import { normalizeLead } from "../lead-fields.js";
import {
  getChannelSession,
  getTenantById,
  linkConversationsToLead,
  saveConversation,
  saveLead,
  upsertChannelSession,
} from "../db-service.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lead-automation.js";
import { getChannel } from "../channels/registry.js";
import { isOptInMessage, isOptOutMessage } from "../channels/whatsapp-adapter.js";
import { maybeAnswerKnowledge } from "../knowledge/answer.js";
import { hybridProcess } from "../llm/hybrid-engine.js";
import { logError } from "../monitoring.js";

function skippedResult({ session = null, reason, error }) {
  return {
    reply: null,
    quickReplies: null,
    isComplete: false,
    lead: null,
    extracted: session?.state?.conversationState?.extractedData || {},
    session,
    skipped: true,
    ...(reason ? { reason } : {}),
    ...(error ? { error } : {}),
  };
}

/**
 * Handle one inbound channel message: resolve the session, run the
 * qualification engine, persist the transcript and create a lead on
 * completion.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.channel
 * @param {string} input.externalUserId
 * @param {string} [input.externalMessageId]
 * @param {string} [input.message]
 * @param {string} [input.quickReply]
 * @param {object} [input.profile]
 * @returns {Promise<object>}
 */
export async function handleChannelMessage({
  tenantId,
  channel,
  externalUserId,
  externalMessageId,
  message,
  quickReply,
  profile,
} = {}) {
  const adapter = getChannel(channel);
  if (!adapter) return skippedResult({ error: "UNKNOWN_CHANNEL" });

  const userId = String(externalUserId ?? "").trim();
  if (!userId) return skippedResult({ error: "MISSING_EXTERNAL_USER" });

  const tenant = await getTenantById(tenantId);
  if (!tenant) return skippedResult({ error: "UNKNOWN_TENANT" });

  const resolvedTenantId = tenant.id;
  const nowIso = new Date().toISOString();
  const text = String(message ?? "");
  const isWhatsApp = adapter.name === "whatsapp";

  let session = await getChannelSession(resolvedTenantId, adapter.name, userId);
  if (!session) {
    session = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: {},
      lastInboundAt: nowIso,
    });
  }

  if (isWhatsApp && isOptOutMessage(text)) {
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: session.state,
      optedOut: true,
      lastInboundAt: nowIso,
    });
    return skippedResult({ session: updated, reason: "opted_out" });
  }

  if (session.optedOut) {
    if (isWhatsApp && isOptInMessage(text)) {
      const updated = await upsertChannelSession({
        tenantId: resolvedTenantId,
        channel: adapter.name,
        externalUserId: userId,
        state: session.state,
        optedOut: false,
        lastInboundAt: nowIso,
      });
      return {
        reply: "تم تفعيل الرسائل من جديد ✅ تحب نكمل منين؟",
        quickReplies: null,
        isComplete: false,
        lead: null,
        extracted: session.state?.conversationState?.extractedData || {},
        session: updated,
        skipped: false,
      };
    }
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: session.state,
      lastInboundAt: nowIso,
    });
    return skippedResult({ session: updated, reason: "opted_out" });
  }

  // Persist the inbound turn before a possible lead creation: saving it after
  // would cancel the follow-ups scheduled for the freshly created lead.
  await saveConversation(session.leadId || null, resolvedTenantId, "user", text, {
    channel: adapter.name,
    externalUserId: userId,
    externalMessageId: externalMessageId ?? null,
    state: session.state?.conversationState || {},
  });

  // A catalogue question is answered from the tenant's stored rows. This never
  // advances the qualification state: the customer can continue the flow after.
  let knowledgeReply = null;
  try {
    knowledgeReply = await maybeAnswerKnowledge({ tenantId: resolvedTenantId, text });
  } catch (error) {
    logError(error);
  }
  if (knowledgeReply) {
    const currentState = session.state?.conversationState || {};
    await saveConversation(session.leadId || null, resolvedTenantId, "assistant", knowledgeReply, {
      channel: adapter.name,
      externalUserId: userId,
      externalMessageId: null,
      state: currentState,
    });
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      leadId: session.leadId || undefined,
      state: { ...session.state, conversationState: currentState },
      lastInboundAt: nowIso,
    });
    return {
      reply: knowledgeReply,
      quickReplies: null,
      isComplete: false,
      lead: null,
      extracted: currentState.extractedData || {},
      session: updated,
      skipped: false,
    };
  }

  const template = getTemplate(tenant.templateId || tenant.config?.templateId || "realestate");

  // Get conversation history for LLM context
  const history = [];
  if (session.state?.conversationState?.transcript) {
    history.push(...session.state.conversationState.transcript);
  }

  // Use hybrid engine: rule-based first, LLM fallback for complex questions
  const result = await hybridProcess({
    message: text,
    quickReply: quickReply ?? null,
    state: session.state?.conversationState,
    template,
    history,
  });

  let lead = null;
  if (result.isComplete && !session.leadId) {
    const data = result.extracted || {};
    const phone = validatePhone(data.phone);
    if (phone.valid) {
      const { topic, propertyType, attributes } = normalizeLead(data);
      const scoreResult = computeLeadScore({
        budget: data.budget,
        location: data.location,
        propertyType,
        phone: phone.normalized,
        isComplete: true,
      });
      const saved = await saveLead({
        tenantId: resolvedTenantId,
        name: data.name,
        propertyType,
        topicKey: topic?.key,
        topicValue: topic?.value,
        purpose: data.purpose,
        budget: data.budget,
        location: data.location,
        phone: phone.normalized,
        attributes,
        score: scoreResult.score,
        classification: scoreResult.classification,
        status: "new",
        source: adapter.name,
      });
      lead = saved?.lead || null;
      if (lead) {
        await linkConversationsToLead({
          tenantId: resolvedTenantId,
          channel: adapter.name,
          externalUserId: userId,
          leadId: lead.id,
        });
        await runLeadHandoff({ lead, tenantId: resolvedTenantId });
        await scheduleLeadFollowups({ lead, tenantId: resolvedTenantId });
      }
    }
  }

  if (result.reply) {
    await saveConversation(session.leadId || lead?.id || null, resolvedTenantId, "assistant", result.reply, {
      channel: adapter.name,
      externalUserId: userId,
      externalMessageId: null,
      state: result.state,
    });
  }

  session = await upsertChannelSession({
    tenantId: resolvedTenantId,
    channel: adapter.name,
    externalUserId: userId,
    leadId: lead?.id || session.leadId || undefined,
    state: {
      ...session.state,
      conversationState: result.state,
      profile: profile || session.state?.profile || null,
    },
    lastInboundAt: nowIso,
  });

  return {
    reply: result.reply || null,
    quickReplies: result.quickReplies || null,
    isComplete: Boolean(result.isComplete),
    lead,
    extracted: result.extracted || {},
    session,
    skipped: false,
  };
}
