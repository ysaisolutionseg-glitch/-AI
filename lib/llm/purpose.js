// Deterministic chat-purpose routing: picks "chat-fast" vs "chat-strong" for
// one turn so cheap models handle greetings/slot answers and stronger models
// handle comparisons, financing, objections and multi-slot messages. Pure —
// no IO, no LLM; the registry's selectProviderChain sorts purpose-matched
// providers first and still falls back across the whole healthy chain, so a
// wrong guess never dead-ends the turn.

import { detectIntent } from "../conversation/intents.js";
import { parseBudget } from "../budget.js";

// Comparison / preference questions ("ايه الفرق بين … و …؟", "أفضل أنهي؟").
const COMPARISON_PATTERN = /فرق|مقارن|مقارنه|أفضل|افضل|الأحسن|الاحسن|compare|better|best/i;

// Installment / financing questions ("بأقساط كام؟", "مقدم كام؟", "تمويل بنكي").
const INSTALLMENT_PATTERN = /قسط|أقساط|اقساط|تقسيط|تمويل|مقدم|financing|installment/i;

// Objection handling: price pushback, affordability, hesitation, advice asks.
const OBJECTION_PATTERN =
  /غالي|غالية|عالي\s*جداً|عالي\s*جدا|مش\s*مناس|مش\s*قادر|مدفوعات|آجل|أجل|خصم|تخفيض|عروض|نصيحة|نصايح|أنصح|انصح|محايد|تردد|مفكر|مفتكر/i;

// Simple confirmations / quick replies ("تمام", "أوك", "yes").
const CONFIRM_PATTERN =
  /^(نعم|صح|أيوه|ايوه|أيوة|ايوة|تمام|أكيد|اكيد|yes|yeah|ok|okay|اوك|أوك|اوكي|ماشي|موافق|مضبوط|صحيح|حلو|حاضر|sure|confirm|اه|أه)(?=$|[\s،,.!؟?])/i;

// Follow-up markers that only make sense with prior turns ("طيب…", "وكمان…").
// \b never matches next to Arabic letters, so single-word markers use an
// explicit lookahead for space/end/punctuation (same convention as engine.js).
const FOLLOWUP_PATTERN =
  /طيب|يعني|وكمان|كمان|فيه|فيها|بس(?=\s|$|[،,.!؟?])|لكن|لو(?=\s|$|[،,.!؟?])|هو(?=\s|$|[،,.!؟?])|دي(?=\s|$|[،,.!؟?])|دلوقتي|كده/i;

// Slot hints for multi-slot detection (a message stating 2+ of these deserves
// the strong model: it must juggle several facts at once).
const PROPERTY_TYPE_HINT =
  /شقه|شقة|فيلا|فلة|دوبلكس|تاون\s*هاوس|تاونهاوس|استوديو|مكتب|محل|أرض|ارض|وحد[هة]|شاليه|دوبلكس/i;
const LOCATION_HINT =
  /التجمع|زايد|العاصمة|مدينة نصر|المعادي|المهندسين|أكتوبر|اكتوبر|الساحل|إسكندرية|الاسكندرية|السخنة|العبور|الشروق|الشيخ|6\s*أكتوبر|٦\s*أكتوبر/i;
const NAME_HINT = /اسمي|أنا\s+[\u0600-\u06FFa-zA-Z]{2,}|انا\s+[\u0600-\u06FFa-zA-Z]{2,}/;
const BUDGET_HINT = /ميزاني|معيا|معايا|مليار|مليون|ممليون|ألف|الف|[0-9]\s*[mMkK]/;

// Messages at or above this length are treated as complex/multi-part.
const LONG_MESSAGE_CHARS = 120;

/**
 * Count how many distinct qualification slots the message states (budget via
 * the shared parser, the rest via keyword hints).
 *
 * @param {string} text
 * @returns {number}
 */
function countStatedSlots(text) {
  let count = 0;
  if (BUDGET_HINT.test(text)) {
    const budget = parseBudget(text);
    if (budget?.ready) count += 1;
  }
  if (PROPERTY_TYPE_HINT.test(text)) count += 1;
  if (LOCATION_HINT.test(text)) count += 1;
  if (NAME_HINT.test(text)) count += 1;
  return count;
}

/**
 * Select the chat purpose for one turn.
 *
 * - "chat-fast": greetings, short slot answers, simple confirmations, quick
 *   replies — anything without a strong-model trigger.
 * - "chat-strong": comparison keywords (فرق/مقارنة/أفضل/الأحسن), installment
 *   and financing questions (قسط/أقساط/تمويل/مقدم), objection handling, long
 *   or multi-question messages, multi-slot messages, follow-up questions with
 *   rich history, or a substantive question against rich grounded context.
 *
 * Deterministic and side-effect free; the same input always yields the same
 * purpose.
 *
 * @param {object} input
 * @param {string} [input.message] - the current user message (or quick reply)
 * @param {Array<{role: string, content: string}>} [input.history] - prior turns
 * @param {{matched?: boolean}} [input.context] - this turn's injected context
 *   (matched = grounded tenant knowledge was found)
 * @param {object} [input.state] - current engine state (reserved for future
 *   step-aware routing; routing is message-driven today)
 * @returns {"chat-fast"|"chat-strong"}
 */
export function selectChatPurpose({ message, history = [], context = {}, state = {} } = {}) {
  const text = String(message ?? "").trim();
  if (!text) return "chat-fast";

  // 1. Greetings and simple confirmations are cheap-model territory.
  if (detectIntent(text).type === "GREETING") return "chat-fast";
  if (CONFIRM_PATTERN.test(text) && text.length <= 30) return "chat-fast";

  // 2. Explicit strong triggers win over everything else.
  if (COMPARISON_PATTERN.test(text)) return "chat-strong";
  if (INSTALLMENT_PATTERN.test(text)) return "chat-strong";
  if (OBJECTION_PATTERN.test(text)) return "chat-strong";

  const questions = (text.match(/[؟?]/g) || []).length;
  if (questions >= 2) return "chat-strong";
  if (text.length >= LONG_MESSAGE_CHARS) return "chat-strong";
  if (countStatedSlots(text) >= 2) return "chat-strong";

  // 3. A single follow-up question on top of a rich history needs the strong
  //    model to resolve the references ("طيب هو ده اللينت؟").
  const turns = Array.isArray(history) ? history.length : 0;
  if (questions === 1 && turns >= 4 && FOLLOWUP_PATTERN.test(text)) return "chat-strong";

  // 4. A substantive question against rich grounded context: the strong model
  //    uses the supplied knowledge better.
  if (context && context.matched === true && questions === 1 && text.length > 60) {
    return "chat-strong";
  }

  // 5. Everything else (short slot answers, quick replies, simple statements)
  //    stays on the cheap model.
  return "chat-fast";
}