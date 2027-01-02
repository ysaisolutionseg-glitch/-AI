// Multi-channel conversation handler.
//
// One session per (tenant, channel, external user). The session stores the
// existing qualification-engine state, so every channel drives the same
// template flow while keeping its own isolated transcript.

import { createConversationEngine } from "./engine.js";
import { getTemplate, resolveChatBrandName } from "../templates/index.js";
import { evaluatePrompt, INJECTION_REPLY } from "../prompt-guard.js";
import { validatePhone } from "../phones.js";
import { computeLeadScore } from "../scoring.js";
import { normalizeLead } from "../lead-fields.js";
import {
  createNotification,
  findConversationByExternalMessageId,
  getChannelSession,
  getTenantById,
  insertLLMEvent,
  linkConversationsToLead,
  saveConversation,
  saveLead,
  upsertChannelSession,
} from "../db-service.js";
import { runLeadHandoff, scheduleLeadFollowups } from "../lead-automation.js";
import { getChannel } from "../channels/registry.js";
import { isOptInMessage, isOptOutMessage } from "../channels/whatsapp-adapter.js";
import { maybeAnswerKnowledge } from "../knowledge/answer.js";
import { isGapWorthyQuestion, recordKnowledgeGap } from "../knowledge/gaps.js";
import { checkRateLimit } from "../llm/cost-tracking.js";
import { ASK_AND_LEARN_REPLY } from "../llm/guardrails.js";
import { getRuleBasedResponse, hybridProcess } from "../llm/hybrid-engine.js";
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

// Media-only redirect (design §8.3): the pilot cannot read images, documents
// or voice notes, so the customer is asked to type the request instead. A
// media-only message never creates a lead or advances the flow.
export const MEDIA_ONLY_REPLY =
  "عذرًا، لا أستطيع التعامل مع الصور أو الملفات مباشرة. اكتبلي طلبك بالعربي وأقدر أساعدك.";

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
 * @param {object} [input.metadata]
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
  metadata,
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

  // Inbound dedupe (design §8.2): providers redeliver webhooks, so a message
  // id already persisted for this tenant+channel is dropped with no reply and
  // no side effects. Messages without an id cannot be deduped.
  const externalMessageKey = String(externalMessageId ?? "").trim();
  if (externalMessageKey) {
    const duplicate = await findConversationByExternalMessageId({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalMessageId: externalMessageKey,
    });
    if (duplicate) {
      return skippedResult({ reason: "duplicate_message" });
    }
  }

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

  // Human takeover (design §9.2): a paused session keeps storing the inbound
  // turn (dedupe + transcript, and the 24-hour window stays open) but the bot
  // stays silent — no auto-reply, no qualification advance, no lead creation
  // until an admin resumes the session.
  if (session.botPaused) {
    await saveConversation(session.leadId || null, resolvedTenantId, "user", text, {
      channel: adapter.name,
      externalUserId: userId,
      externalMessageId: externalMessageKey || null,
      state: session.state?.conversationState || {},
    });
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: session.state,
      lastInboundAt: nowIso,
    });
    return skippedResult({ session: updated, reason: "session_paused" });
  }

  // Media-only inbound (design §8.3): reply with the Arabic redirect, persist
  // the turn (so a redelivery is deduped) and keep the session's 24-hour
  // window open — but never run the flow, create a lead or advance state.
  const isMediaOnly = text.trim() === "" && Boolean(metadata?.mediaOnly);
  if (isMediaOnly) {
    await saveConversation(session.leadId || null, resolvedTenantId, "user", "", {
      channel: adapter.name,
      externalUserId: userId,
      externalMessageId: externalMessageKey || null,
      state: session.state?.conversationState || {},
    });
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: session.state,
      lastInboundAt: nowIso,
    });
    return {
      reply: MEDIA_ONLY_REPLY,
      quickReplies: null,
      isComplete: false,
      lead: null,
      extracted: session.state?.conversationState?.extractedData || {},
      session: updated,
      skipped: false,
    };
  }

  // Persist the inbound turn before a possible lead creation: saving it after
  // would cancel the follow-ups scheduled for the freshly created lead. The
  // returned row id feeds the knowledge-gap conversationId below.
  const inboundTurn = await saveConversation(session.leadId || null, resolvedTenantId, "user", text, {
    channel: adapter.name,
    externalUserId: userId,
    externalMessageId: externalMessageKey || null,
    state: session.state?.conversationState || {},
  });

  // Prompt-injection guard (same policy as the web /api/chat handler): a
  // blocked message gets the standard injection reply, is persisted, and never
  // reaches knowledge search, the engine or lead creation. The engine blocks
  // too (defense in depth); this call adds the structured security log for
  // channel traffic.
  if (evaluatePrompt(text).blocked) {
    await saveConversation(session.leadId || null, resolvedTenantId, "assistant", INJECTION_REPLY, {
      channel: adapter.name,
      externalUserId: userId,
      externalMessageId: null,
      state: session.state?.conversationState || {},
    });
    const updated = await upsertChannelSession({
      tenantId: resolvedTenantId,
      channel: adapter.name,
      externalUserId: userId,
      state: session.state,
      lastInboundAt: nowIso,
    });
    return {
      reply: INJECTION_REPLY,
      quickReplies: null,
      isComplete: false,
      lead: null,
      extracted: session.state?.conversationState?.extractedData || {},
      session: updated,
      skipped: false,
    };
  }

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

  // Daily usage cap (Review Focus #3/#4): once the tenant crossed
  // LLM_MAX_TOKENS/MESSAGES_PER_TENANT_PER_DAY the hybrid engine never runs —
  // the deterministic rule engine answers on its own, the cap event is
  // recorded best-effort, and the normal lead/handoff/save flow continues on
  // the rule result. The customer never sees an error; a failing cap check is
  // logged and never breaks the conversation.
  let limit = null;
  try {
    limit = await checkRateLimit(resolvedTenantId);
  } catch (error) {
    logError(error);
  }

  let result;
  if (limit?.limited) {
    try {
      await insertLLMEvent({
        tenantId: resolvedTenantId,
        eventType: "rate_limit_exceeded",
        detail: limit.reason,
      });
    } catch (error) {
      logError(error);
    }
    result = await getRuleBasedResponse({
      message: text,
      quickReply: quickReply ?? null,
      state: session.state?.conversationState,
      template,
    });
  } else {
    // Use hybrid engine: rule-based first, LLM fallback for complex questions.
    // The tenant id lets the engine acquire an LLM from the shared provider
    // pool (the env chain stays bootstrap-only). The company name + industry
    // feed the guardrail prompt identity on the LLM branch (the rule engine
    // is unaffected).
    result = await hybridProcess({
      message: text,
      quickReply: quickReply ?? null,
      state: session.state?.conversationState,
      template,
      history,
      tenantId: resolvedTenantId,
      // The tenant's real brand; vendor placeholders resolve to the template's
      // product brand so buyers are never greeted with the vendor name.
      companyName: resolveChatBrandName(tenant.config || tenant, template),
      industry: tenant.config?.industry || tenant.industry || template.industry,
    });
  }

  // Ask-and-learn capture: the hybrid engine surfaced cannotAnswer — the
  // model could not answer from the tenant's knowledge. Only REAL unanswered
  // tenant/unit/business questions become gaps (the deterministic gap-worth
  // guard rejects greetings, pure thanks, acks and off-topic requests); for
  // those the customer gets the ask-and-learn reply. Anything else keeps the
  // hybrid engine's rule result — the deterministic engine already produced a
  // proper answer for those turns, so no empty bubble and no gap spam.
  // Best-effort: a failing write never breaks the turn. The tenant greeting
  // override below still wins on intro turns.
  if (result.cannotAnswer) {
    if (isGapWorthyQuestion({ question: text })) {
      result = { ...result, reply: ASK_AND_LEARN_REPLY };
      await recordKnowledgeGap({
        tenantId: resolvedTenantId,
        question: text,
        channel: adapter.name,
        leadId: session.leadId || null,
        conversationId: inboundTurn?.id || null,
      });
    }
  }

  // Tenant greeting parity (design §8.4): the first reply on a channel uses
  // the tenant's configured greeting exactly like the web mock adapter
  // (lib/ai/mock-adapter.js); the template greeting stays the fallback.
  const tenantGreeting = String(tenant.config?.greeting || "").trim();
  const priorStep = session.state?.conversationState?.step;
  const isIntroTurn = !priorStep || priorStep === "intro";
  const reply =
    result.reply && isIntroTurn && tenantGreeting ? tenantGreeting : result.reply;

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
        const handoffResult = await runLeadHandoff({ lead, tenantId: resolvedTenantId });
        // Channel handoff portal notification: only when the handoff actually
        // fired. Its own try/catch — a failed notification write must never
        // break the conversation flow.
        if (handoffResult?.triggered) {
          try {
            const leadName = String(lead?.Name ?? lead?.name ?? "").trim();
            await createNotification({
              tenantId: resolvedTenantId,
              type: "handoff",
              title: "تم تحويل العميل لفريق المبيعات",
              body: leadName
                ? `العميل ${leadName} اتسلم لفريق المبيعات.`
                : "عميل جديد اتسلم لفريق المبيعات.",
              leadId: lead.id,
            });
          } catch (error) {
            logError(error);
          }
        }
        await scheduleLeadFollowups({ lead, tenantId: resolvedTenantId });
      }
    }
  }

  if (reply) {
    await saveConversation(session.leadId || lead?.id || null, resolvedTenantId, "assistant", reply, {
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
    reply: reply || null,
    quickReplies: result.quickReplies || null,
    isComplete: Boolean(result.isComplete),
    lead,
    extracted: result.extracted || {},
    session,
    skipped: false,
  };
}
