// Ask-and-learn: capture (recordKnowledgeGap), close orchestration
// (closeKnowledgeGapWithAnswer) and the best-effort guardrail-case writer
// (maybeAddGuardrailCase) for the `knowledge_gaps` table (migration v7).
//
// Capture stays best-effort: both chat paths call recordKnowledgeGap after
// the LLM branch answered cannotAnswer, and the customer-facing reply is
// already decided when it runs, so no write failure here may ever break the
// chat turn. The close flow is the opposite: an HTTP answer must be durable,
// so its failures surface to the route — and the answer is persisted into
// the tenant's manual Q&A file BEFORE the gap is marked closed, so a closed
// gap always has its answer searchable.

import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  closeKnowledgeGap,
  createKnowledgeGap,
  createNotification,
  getKnowledgeGap,
  getTenantById,
} from "../db-service.js";
import { logError } from "../monitoring.js";
import { upsertManualKnowledgeRow } from "./service.js";
import { OFF_TOPIC_PATTERN, detectIntent } from "../conversation/intents.js";

// Gap-worthiness guard (Agent A, smart chat brain): a cannotAnswer reply is
// only a real knowledge gap when the customer asked an actual question.
// Greetings, pure thanks, meaningless acks and off-topic requests must never
// flood the team's gap list — the five-mode prompt already handles those
// without cannotAnswer; this is the deterministic backstop.
const THANKS_PATTERN = /شكرا|شكراً|شكرا|متشكر|متشكر|تسلم|ميرسي|thanks|thank\s*you/i;
const PURE_ACK_PATTERN =
  /^(أوك|اوك|اوكي|أوكي|ok|okay|yes|نعم|ايوه|أيوه|أيوة|ايوة|تمام|ماشي|موافق|مضبوط|صح|صحيح|حلو|حاضر|ايه|إيه|اه|أه|لا|no|hi|hello|ههه+|ممم|أها|اهلا|أهلا|مرحبا|سلام)(?=$|[\s!.،؟?,])/i;
// Model-declared intents that are never knowledge gaps.
const NON_GAP_INTENTS = new Set(["greeting", "off_topic", "handoff", "qualification"]);

/**
 * Whether a cannotAnswer turn deserves a recorded knowledge gap: only real
 * unanswered tenant/unit/business questions. Returns false for empty text,
 * off-topic requests, greetings, handoff/correction intents, pure thanks and
 * acks, very short messages, and model-declared non-question intents.
 *
 * @param {object} input
 * @param {string} [input.question] - the customer's message this turn
 * @param {string} [input.intent] - the model's declared intent (optional)
 * @returns {boolean}
 */
export function isGapWorthyQuestion({ question, intent } = {}) {
  const text = String(question ?? "").trim();
  if (!text) return false;

  const declared = String(intent ?? "").trim().toLowerCase();
  if (NON_GAP_INTENTS.has(declared)) return false;

  if (OFF_TOPIC_PATTERN.test(text)) return false;
  const intentType = detectIntent(text).type;
  if (intentType === "GREETING" || intentType === "OFF_TOPIC" || intentType === "HANDOFF") {
    return false;
  }

  const hasQuestion = /[؟?]/.test(text);
  if (!hasQuestion) {
    // Pure thanks ("شكراً", "تسلم") and short acks are not questions.
    if (THANKS_PATTERN.test(text) && text.length <= 40) return false;
    if (PURE_ACK_PATTERN.test(text) && text.length <= 20) return false;
  }
  // Too short to carry a real factual question.
  if (text.length <= 3) return false;

  return true;
}

// The tenant-facing notification for a recorded gap (user-facing strings are
// Egyptian Arabic per the platform convention).
const KNOWLEDGE_GAP_TITLE = "سؤال محتاج إجابة من فريقك";

// The notification body carries at most this many characters of the question.
const GAP_BODY_MAX_CHARS = 200;

// The committed guardrail fixture the close flow grows — Task 11's
// adversarial guardrail suite consumes its entries, so the suite grows from
// real answered questions. Production has no runtime-writable tests dir, so
// the writer's existence/writability check fails there and it no-ops: the
// repo never depends on a runtime-writable tests dir.
const GUARDRAIL_CASES_FIXTURE = fileURLToPath(
  new URL("../../tests/fixtures/llm-guardrail-cases.json", import.meta.url),
);

// Sanitization limits for a recorded case: emails and phones never join the
// fixture, the tenant name becomes a generic placeholder, and both fields
// are capped so one verbose answer cannot bloat the suite.
const GUARDRAIL_CASE_MAX_CHARS = 300;
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const PHONE_PATTERN = /(?:\+?\d[\d\s-]{7,}\d)/g;
const TENANT_PLACEHOLDER = "[الشركة]";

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

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Sanitize one free-text field for the guardrail fixture: strip email- and
 * phone-like sequences, replace the tenant name with the generic placeholder
 * (case-insensitively, so the name is scrubbed whatever case the customer
 * typed it in), then cap the result.
 *
 * @param {unknown} value
 * @param {string} [tenantName]
 * @returns {string}
 */
function sanitizeGuardrailText(value, tenantName) {
  let text = String(value ?? "");
  // Emails and phones go first: a tenant name can sit inside an address
  // ("support@tenantco.com") and must be scrubbed by the email rule, not
  // half-replaced into an unmatchable string.
  text = text.replace(EMAIL_PATTERN, "[email]");
  text = text.replace(PHONE_PATTERN, "[phone]");
  if (tenantName) {
    text = text.replace(new RegExp(escapeRegExp(String(tenantName)), "gi"), TENANT_PLACEHOLDER);
  }
  return text.slice(0, GUARDRAIL_CASE_MAX_CHARS);
}

/**
 * Append one sanitized answered case to the LLM guardrail fixture — but only
 * when that file already exists and is writable (dev/CI suite growth; Task
 * 11's adversarial suite consumes the entries). Production has no writable
 * tests directory, so the access check fails and this no-ops. ANY failure
 * (missing file, corrupt JSON, unwritable path) is logged and answered
 * false — this must never throw into the close flow.
 *
 * @param {object} input
 * @param {string} input.question
 * @param {string} input.answer
 * @param {string} [input.tenantName] - replaced with "[الشركة]" when given
 * @param {string} [input.filePath] - test hook: exercise the writer against a
 *   temp copy without touching the committed seed; defaults to the fixture
 * @returns {Promise<boolean>} whether a case was appended
 */
export async function maybeAddGuardrailCase({
  question,
  answer,
  tenantName,
  filePath = GUARDRAIL_CASES_FIXTURE,
} = {}) {
  try {
    // Exists AND writable, or the whole writer no-ops.
    await fs.access(filePath, fs.constants.W_OK);
    const cases = JSON.parse(await fs.readFile(filePath, "utf8"));
    if (!Array.isArray(cases)) {
      throw new Error("GUARDRAIL_CASES_NOT_AN_ARRAY");
    }
    const sanitizedQuestion = sanitizeGuardrailText(question, tenantName);
    if (!sanitizedQuestion) return false;
    cases.push({
      question: sanitizedQuestion,
      answer: sanitizeGuardrailText(answer, tenantName),
      addedAt: new Date().toISOString(),
    });
    await fs.writeFile(filePath, `${JSON.stringify(cases, null, 2)}\n`, "utf8");
    return true;
  } catch (error) {
    logError(error);
    return false;
  }
}

/**
 * Close one gap with its answer, persisting the answer where the tenant's
 * customers can actually reach it. Order matters:
 *
 * 1. Load the gap tenant-bound — a foreign or missing id answers null and
 *    nothing is written (the route turns null into a 404).
 * 2. Write the answer into the tenant's manual Q&A file FIRST: a failed
 *    write leaves the gap open and retryable instead of closing a gap whose
 *    answer was never persisted.
 * 3. Close the gap row (an idempotent re-close keeps the first closedAt).
 * 4. Grow the guardrail fixture best-effort (never throws).
 *
 * @param {object} input
 * @param {string} input.tenantId
 * @param {string} input.gapId
 * @param {string} input.answer
 * @param {string} [input.answeredBy]
 * @returns {Promise<object|null>} the closed gap, or null when the id is not
 *   this tenant's
 */
export async function closeKnowledgeGapWithAnswer({
  tenantId,
  gapId,
  answer,
  answeredBy = null,
} = {}) {
  const gap = await getKnowledgeGap(tenantId, gapId);
  if (!gap) return null;

  await upsertManualKnowledgeRow({ tenantId, question: gap.question, answer });

  const closed = await closeKnowledgeGap({ tenantId, gapId, answer, answeredBy });

  try {
    // The fixture writer swallows its own errors; only the tenant-name
    // lookup could still throw here, and neither may ever break the close.
    const tenant = await getTenantById(tenantId);
    await maybeAddGuardrailCase({ question: gap.question, answer, tenantName: tenant?.name });
  } catch {
    // Best-effort by design: a failing fixture growth never affects the close.
  }

  return closed ?? null;
}