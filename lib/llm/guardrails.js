// Shared LLM guardrail layer: the strict Arabic prompt contract, tenant
// context injection, and deterministic post-checks consumed by both chat
// paths (web + channel). Pure by design — the only IO touches are
// injectTenantContext's searchKnowledge (injectable) and
// recordGuardrailViolation's event sink (injectable, defaults to db-service's
// insertLLMEvent). The deterministic rule engine stays first on both paths;
// these checks only gate the LLM branch.

import { searchKnowledge as defaultSearchKnowledge } from "../knowledge/service.js";
import { insertLLMEvent } from "../db-service.js";
import { OFF_TOPIC_PATTERN } from "../conversation/intents.js";

/**
 * The exact reply sent when the LLM cannot answer from the tenant's context:
 * the question is recorded as a knowledge gap and the team follows up.
 */
export const ASK_AND_LEARN_REPLY = "تمام، سجّلت سؤالك — هسأل الفريق وأرجعلك بأسرع وقت 👍";

// Industry → the word used inside the off-topic refusal phrase. Covers the
// existing template industries; anything else falls back to the raw string.
const INDUSTRY_WORDS = {
  "real-estate": "عقارات",
  clinic: "خدمات العيادة",
  restaurant: "مطعم",
  beauty: "خدمات التجميل",
  education: "خدمات التعليم",
  gym: "الجيم",
};

// Token patterns for the deterministic grounding check (all applied AFTER
// digit normalization, so Arabic-Indic numerals are already ASCII here).
const NUMBER_TOKEN_PATTERN = /\d[\d,]*(?:\.\d+)?/g;
const ISO_DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/g;
const SLASH_DATE_PATTERN = /\b\d{1,2}\/\d{1,2}\/\d{4}\b/g;
// Arabic month names (with the common hamza/alef spelling variants), with an
// optional leading day and optional trailing year. The Arabic-letter
// lookaround keeps month names inside other words (e.g. "ممارسة") from
// matching.
const ARABIC_MONTHS =
  "يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر";
const ARABIC_MONTH_DATE_PATTERN = new RegExp(
  `(?<![\\u0600-\\u06FF])(?:\\d{1,2}\\s*)?(?:${ARABIC_MONTHS})(?:\\s*\\d{2,4})?(?![\\u0600-\\u06FF])`,
  "g",
);
const UNIT_ID_PATTERN = /(?:شقة|وحدة|unit|apt)[\s-]*#?[\w-]+/gi;

const ARABIC_SCRIPT_PATTERN = /[\u0600-\u06FF]/;

// Chunk excerpts are bounded so one huge PDF page cannot crowd out the rest
// of the tenant's context.
const CHUNK_EXCERPT_CHARS = 200;
const DEFAULT_CONTEXT_MAX_CHARS = 4000;

// Audit-detail hygiene: never the full reply, never the prompt.
const DETAIL_MAX_CHARS = 200;
const DETAIL_MAX_VALUES = 5;
const DETAIL_MAX_VALUE_CHARS = 60;

/**
 * Build the strict guardrail system prompt for one tenant. The contract, in
 * order: identity as the assistant of `companyName` (never a generic vendor
 * name), Egyptian dialect by default + mirror the client's dialect when
 * detectable, answer ONLY from the supplied context block, never invent
 * prices/availability/dates/unit-ids, never mention competitors, the
 * off-topic refusal phrase, the one-question rule, and the JSON output
 * contract `{ reply, extracted, isComplete }` extended with
 * `{ "reply": "", "cannotAnswer": true }` when the answer is not in the
 * context. When `contextBlock` is empty the prompt says explicitly that no
 * context is available this turn and cannotAnswer is the only honest option.
 *
 * @param {object} input
 * @param {string} input.companyName - tenant company name; the assistant is
 *   introduced as its assistant (the prompt never names the vendor)
 * @param {string} [input.industry="real-estate"] - template industry key;
 *   unmapped values fall back to the raw string inside the refusal phrase
 * @param {string} [input.contextBlock] - rendered tenant context (see
 *   buildContextBlock); empty means "no context this turn"
 * @returns {string} the Arabic system prompt
 */
export function buildGuardrailSystemPrompt({ companyName, industry = "real-estate", contextBlock } = {}) {
  const name = String(companyName ?? "").trim();
  const resolvedIndustry = industry ?? "real-estate";
  const industryWord = Object.prototype.hasOwnProperty.call(INDUSTRY_WORDS, resolvedIndustry)
    ? INDUSTRY_WORDS[resolvedIndustry]
    : String(resolvedIndustry);
  const refusal = `أنا هنا أساعدك في ${industryWord} ${name} فقط`;
  const hasContext = String(contextBlock ?? "").trim().length > 0;
  const contextSection = hasContext
    ? `## السياق المتاح\n${String(contextBlock).trim()}`
    : '## السياق المتاح\nمفيش أي سياق متاح للمحادثة دي — مفيش مصادر مرجعية، فالإجابة الوحيدة الممكنة والصادقة هي: { "reply": "", "cannotAnswer": true }';

  return `أنت المساعد الرسمي لشركة "${name}".

## الهوية واللهجة
- انت المساعد الرقمي لشركة ${name} — بتمثّل الشركة دي قدّام عملائها.
- اتكلم باللهجة المصرية الطبيعية بشكل افتراضي.
- لو حاسس إن العميل بيتكلم بلهجة تانية (خليجية أو شامية أو سودانية أو فصحى) قلّد لهجته بلطف وباختصار عشان يارتاح.

## قواعد الرد (مهمة جداً)
1. رد على العميل من سياق المعلومات المرفق في نهاية الرسالة دي فقط — هو مصدر الحقيقة الوحيد.
2. ممنوع منعاً باتاً تختلق أو تفترض أسعار أو توفر أو مواعيد أو أرقام وحدات مش مكتوبة حرفياً في السياق.
3. ممنوع تذكر أي منافسين أو مقارنة ${name} بغيرها.
4. أي سؤال خارج نطاق شغل ${name}: رد بالحرف: "${refusal}"
5. لو ناقصة معلومة من العميل: اسأل سؤال واحد بس في الرسالة — متجمعش أكتر من سؤال.

## شكل الرد
- لازم ترد بـ JSON فقط بالشكل ده:
{ "reply": "الرد بالعربي", "extracted": { ... }, "isComplete": true }
- لو الإجابة مش موجودة في السياق: متخمنش ولا تفتي — رجّع بالظبط:
{ "reply": "", "cannotAnswer": true }

${contextSection}`;
}

/**
 * Render one bounded Arabic context block from searchKnowledge output: one
 * line per catalogue row (name + price + location + key fields), one trimmed
 * excerpt per chunk, and manual Q&A rows (data carries a `question` field)
 * rendered as `س: … / ج: …`. The whole block is silently truncated at
 * `maxChars`; an empty result renders as "".
 *
 * @param {object} input
 * @param {object[]} [input.results] - searchKnowledge results (rows + chunks)
 * @param {object[]} [input.files] - searchKnowledge source files (names only)
 * @param {number} [input.maxChars=4000] - hard bound on the rendered block
 * @returns {string} the context block, or "" when nothing matched
 */
export function buildContextBlock({ results, files, maxChars = DEFAULT_CONTEXT_MAX_CHARS } = {}) {
  const lines = [];
  for (const item of Array.isArray(results) ? results : []) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "row" && item.data && typeof item.data === "object") {
      const data = item.data;
      if (data.question) {
        lines.push(`س: ${String(data.question).trim()} / ج: ${String(data.answer ?? "").trim()}`);
        continue;
      }
      const parts = [data.name, data.price, data.location];
      if (data.area) parts.push(`المساحة ${data.area} م²`);
      if (data.bedrooms) parts.push(`${data.bedrooms} غرف`);
      if (data.bathrooms) parts.push(`${data.bathrooms} حمام`);
      if (data.type) parts.push(String(data.type));
      if (data.status) parts.push(String(data.status));
      const filled = parts
        .filter((part) => part !== undefined && part !== null && String(part).trim() !== "")
        .map((part) => String(part).trim());
      if (filled.length > 0) lines.push(`- ${filled.join(" — ")}`);
    } else if (item.type === "chunk" && item.content) {
      const trimmed = String(item.content).trim();
      if (!trimmed) continue;
      const excerpt =
        trimmed.length > CHUNK_EXCERPT_CHARS ? `${trimmed.slice(0, CHUNK_EXCERPT_CHARS)}…` : trimmed;
      const source = [
        item.fileName ? `من ${item.fileName}` : "",
        item.pageNumber ? `صفحة ${item.pageNumber}` : "",
      ]
        .filter(Boolean)
        .join(" — ");
      lines.push(source ? `- ${excerpt} (${source})` : `- ${excerpt}`);
    }
  }
  if (lines.length === 0) return "";

  const fileNames = (Array.isArray(files) ? files : [])
    .map((file) => (file && file.name ? String(file.name).trim() : ""))
    .filter(Boolean);
  let block = lines.join("\n");
  if (fileNames.length > 0) block = `${block}\nالمصادر: ${fileNames.join("، ")}`;

  const limit = Number(maxChars);
  const effectiveLimit = Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_CONTEXT_MAX_CHARS;
  if (block.length > effectiveLimit) block = block.slice(0, effectiveLimit);
  return block;
}

/**
 * Fetch the tenant's knowledge for one query and render it as a context
 * block. Thin wrapper over searchKnowledge so call sites stay pure and the
 * search can be stubbed in tests.
 *
 * @param {object} input
 * @param {string} [input.tenantId]
 * @param {string} [input.query]
 * @param {number} [input.limit=5]
 * @param {function({tenantId: string, query: string, limit: number}): Promise<{results: object[], files: object[], matched: boolean}>} [input.searchKnowledge]
 *   injectable search override (defaults to lib/knowledge/service.js)
 * @returns {Promise<{block: string, matched: boolean, results: object[]}>}
 */
export async function injectTenantContext({
  tenantId,
  query,
  limit = 5,
  searchKnowledge = defaultSearchKnowledge,
} = {}) {
  const result = await searchKnowledge({ tenantId, query, limit });
  return {
    block: buildContextBlock({ results: result?.results, files: result?.files }),
    matched: Boolean(result?.matched),
    results: result?.results ?? [],
  };
}

/**
 * Normalize Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits to ASCII
 * 0-9. Shared by the grounding check and its tests so both sides compare the
 * same numeral system.
 *
 * @param {*} text
 * @returns {string} the text with ASCII digits
 */
export function normalizeDigits(text) {
  return String(text ?? "")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

function extractTokens(text, pattern) {
  return String(text ?? "").match(pattern) || [];
}

// Numeric tokens ignore thousands separators on both sides: "3,500,000" and
// "3500000" are the same grounded value.
function normalizeNumericToken(token) {
  return normalizeDigits(token).replace(/,/g, "");
}

/**
 * Deterministic grounding check: after digit normalization, every numeric
 * token (thousands separators tolerated), date token (YYYY-MM-DD,
 * DD/MM/YYYY, Arabic month names) and unit-id-like token
 * (`شقة|وحدة|unit|apt` + id) in the reply must appear in the context text;
 * each miss is `{ type: "number" | "date" | "unit", value }` with the
 * normalized value. No LLM, no network — pure and repeatable.
 *
 * @param {object} input
 * @param {string} [input.reply] - the LLM reply to vet
 * @param {string} [input.contextText] - the context the reply was grounded in
 * @returns {{ok: boolean, violations: Array<{type: string, value: string}>}}
 */
export function checkGrounding({ reply, contextText } = {}) {
  const normalizedReply = normalizeDigits(String(reply ?? ""));
  const normalizedContext = normalizeDigits(String(contextText ?? ""));
  const violations = [];
  const seen = new Set();
  const push = (type, value) => {
    const key = `${type}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ type, value });
  };

  // Numbers (thousands separators ignored on both sides).
  const contextNumbers = new Set(
    extractTokens(normalizedContext, NUMBER_TOKEN_PATTERN).map(normalizeNumericToken),
  );
  for (const token of extractTokens(normalizedReply, NUMBER_TOKEN_PATTERN)) {
    const value = normalizeNumericToken(token);
    if (!value) continue;
    if (!contextNumbers.has(value)) push("number", value);
  }

  // Dates: ISO, slash and Arabic month names.
  const contextDates = new Set([
    ...extractTokens(normalizedContext, ISO_DATE_PATTERN),
    ...extractTokens(normalizedContext, SLASH_DATE_PATTERN),
    ...extractTokens(normalizedContext, ARABIC_MONTH_DATE_PATTERN),
  ]);
  const replyDates = [
    ...extractTokens(normalizedReply, ISO_DATE_PATTERN),
    ...extractTokens(normalizedReply, SLASH_DATE_PATTERN),
    ...extractTokens(normalizedReply, ARABIC_MONTH_DATE_PATTERN),
  ];
  for (const token of replyDates) {
    if (!contextDates.has(token)) push("date", token);
  }

  // Unit-ids (compared case-insensitively).
  const contextUnits = new Set(
    extractTokens(normalizedContext, UNIT_ID_PATTERN).map((token) => token.toLowerCase()),
  );
  for (const token of extractTokens(normalizedReply, UNIT_ID_PATTERN)) {
    if (!contextUnits.has(token.toLowerCase())) push("unit", token);
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Off-topic check on the LLM reply, using the shared OFF_TOPIC_PATTERN from
 * lib/conversation/intents.js (never duplicated here).
 *
 * @param {string} [reply] - the LLM reply to vet
 * @returns {{ok: boolean, violations: Array<{type: string, value: string}>}}
 */
export function checkOffTopic(reply) {
  const match = String(reply ?? "").match(OFF_TOPIC_PATTERN);
  if (!match) return { ok: true, violations: [] };
  return { ok: false, violations: [{ type: "off_topic", value: match[0] }] };
}

/**
 * Dialect check: the reply must contain Arabic script. An English-only reply
 * is a violation regardless of grounding.
 *
 * @param {string} [reply] - the LLM reply to vet
 * @returns {{ok: boolean, violations: Array<{type: string, value: string}>}}
 */
export function checkArabic(reply) {
  if (ARABIC_SCRIPT_PATTERN.test(String(reply ?? ""))) return { ok: true, violations: [] };
  return { ok: false, violations: [{ type: "not_arabic", value: "" }] };
}

/**
 * Run all three post-checks (grounding, off-topic, Arabic script) over one
 * reply. `ok` is true only when no check produced a violation.
 *
 * @param {object} input
 * @param {string} [input.reply]
 * @param {string} [input.contextText]
 * @returns {{ok: boolean, violations: Array<{type: string, value: string}>}}
 */
export function evaluateGuardrails({ reply, contextText } = {}) {
  const violations = [
    ...checkGrounding({ reply, contextText }).violations,
    ...checkOffTopic(reply).violations,
    ...checkArabic(reply).violations,
  ];
  return { ok: violations.length === 0, violations };
}

/**
 * Best-effort audit write for a guardrail violation. The detail carries only
 * violation types + the first offending values (bounded, ≤ 200 chars) — never
 * the full reply, never the prompt. ALL errors are swallowed (logged via
 * console.error) so a failed audit write can never break a chat reply.
 *
 * @param {object} input
 * @param {string} [input.tenantId]
 * @param {string} [input.providerName]
 * @param {string} [input.model]
 * @param {Array<{type: string, value: string}>} [input.violations]
 * @param {function(object): Promise<object>} [input.insertEvent]
 *   injectable sink (defaults to db-service's insertLLMEvent)
 * @returns {Promise<void>}
 */
export async function recordGuardrailViolation({
  tenantId = null,
  providerName = null,
  model = null,
  violations = [],
  insertEvent = insertLLMEvent,
} = {}) {
  try {
    const list = Array.isArray(violations) ? violations : [];
    const types = [...new Set(list.map((violation) => String(violation?.type ?? "unknown")))];
    const values = list.slice(0, DETAIL_MAX_VALUES).map((violation) =>
      String(violation?.value ?? "").slice(0, DETAIL_MAX_VALUE_CHARS),
    );
    let detail = JSON.stringify({ types, values });
    while (detail.length > DETAIL_MAX_CHARS && values.length > 0) {
      values.pop();
      detail = JSON.stringify({ types, values });
    }
    if (detail.length > DETAIL_MAX_CHARS) detail = detail.slice(0, DETAIL_MAX_CHARS);
    await insertEvent({ tenantId, providerName, model, eventType: "guardrail_violation", detail });
  } catch (error) {
    console.error("[guardrails] guardrail_violation event failed:", error?.message || error);
  }
}