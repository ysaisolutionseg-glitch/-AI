// Ask-and-learn capture: one unanswered question becomes one open knowledge
// gap plus one tenant notification. Deliberately tiny and best-effort — both
// chat paths call it after the LLM branch answered cannotAnswer, and the
// customer-facing reply is already decided when this runs, so no write
// failure here may ever break the chat turn. The gap close-flow (portal
// answering) is a later task; this module only records.

import { createKnowledgeGap, createNotification } from "../db-service.js";
import { logError } from "../monitoring.js";

// The tenant-facing notification for a recorded gap (user-facing strings are
// Egyptian Arabic per the platform convention).
const KNOWLEDGE_GAP_TITLE = "سؤال محتاج إجابة من فريقك";

// The notification body carries at most this many characters of the question.
const GAP_BODY_MAX_CHARS = 200;

/**
 * Record one unanswered question as an open knowledge gap for the tenant and
 * notify its team. Best-effort end to end: the gap row is written first, then
 * the notification; ANY failure (including a failing notification write) is
 * logged and answers null — the caller's chat reply is never affected.
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.question
 * @param {string} [input.channel="web"]
 * @param {string} [input.leadId]
 * @param {string} [input.conversationId]
 * @returns {Promise<object|null>} the created gap, or null on any failure
 */
export async function recordKnowledgeGap({
  tenantId,
  question,
  channel = "web",
  leadId = null,
  conversationId = null,
} = {}) {
  try {
    const gap = await createKnowledgeGap({ tenantId, question, channel, leadId, conversationId });
    await createNotification({
      tenantId,
      type: "knowledge_gap",
      title: KNOWLEDGE_GAP_TITLE,
      body: String(question ?? "").slice(0, GAP_BODY_MAX_CHARS),
    });
    return gap ?? null;
  } catch (error) {
    logError(error);
    return null;
  }
}