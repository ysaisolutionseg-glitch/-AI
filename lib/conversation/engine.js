// Conversation engine — state machine for the Egyptian Arabic qualification flow.
// The flow is driven by the resolved industry template, so every industry shares
// the same mechanics while keeping its own questions, options and copy.

import { QUICK_REPLIES } from "../utils.js";
import { getTemplate, INTENT_REPLIES } from "../templates/index.js";
import { fuzzyMatch, fuzzyMatchWords } from "../fuzzy-arabic.js";
import { normalizeFranco, normalizeFrancoNamePrefixes } from "../franco-arabic.js";
import { parseBudget } from "../budget.js";
import { validatePhone } from "../phones.js";
import { findBlockedPattern, INJECTION_REPLY } from "../prompt-guard.js";
import { buildSummary, detectIntent, listEditableFields, respondToIntent } from "./intents.js";

function pickGreeting(state, template) {
  const list = (template?.greetings || [template?.greeting]).filter(Boolean);
  const index = Number(state?.greetingCount || 0);
  return list[index % list.length] || "";
}

const NAME_PATTERN = /(?:اسمي|أنا|انا|مع)\s+([\u0600-\u06FFa-zA-Z\s]{2,20})/;

// A plausible name contains at least two distinct letters (Arabic or Latin).
// Keyboard junk like "xxxx" or "هههه" repeats a single character and is
// rejected, while normal names — "يحيى", "Ahmed", "علي" — pass.
function isPlausibleName(value) {
  const letters = String(value || "").toLowerCase().match(/[\u0600-\u06FFa-zA-Z]/g) || [];
  return new Set(letters).size >= 2;
}

// Trailing conversational tags after a name: "انا يحي وانت" (live defect D2
// stored "يحي وانت"), "اسمي أحمد وحضرتك". Stripped before plausibility checks.
const NAME_TRAILING_TAG_PATTERN =
  /(?:\s)*(?:و\s*أنت|و\s*انت|وأنت|وانت|و\s*إنت|وإنت|و\s*انتَ|و\s*حضرتك|وحضرتك|حضرتك|و\s*كمان|وكمان|انت\??|أنت\??|إنت\??|وانتِ|وإنتي)(?=\s|$|[؟?!.،,])*[؟?!.،,]*\s*$/i;

// A question is never a name: "ايه المتوفر عندكم" must not become the lead's
// name just because it is short enough and letter-diverse (live defect D3).
const NAME_QUESTION_PATTERN = /(?:[؟?]|\bهل\b|^\s*(?:ايه|إيه|اي|فين|مين|كام|بكام|ازاي|امتى|ليه)\s)/i;

function extractName(text, current, allowOverwrite = false) {
  if (current && !allowOverwrite) return current;
  // Franco/Arabizi name prefixes ("ismi Ahmed") map to their Arabic
  // equivalents before prefix matching; the name itself is never translated.
  const raw = normalizeFrancoNamePrefixes(String(text || "").trim());
  if (!raw) return null;

  // "اسمي يحيى" / "أنا يحيى" / "معاك يحيى" / "ismi Ahmed".
  const match = raw.match(NAME_PATTERN);
  if (match) {
    const prefixed = match[1]
      .replace(/\s+/g, " ")
      .replace(NAME_TRAILING_TAG_PATTERN, "")
      .trim();
    return isPlausibleName(prefixed) ? prefixed : null;
  }

  // At the name step, accept any short standalone answer (2–30 chars) — the
  // customer may simply reply "يحيى" without a prefix.
  const candidate = raw
    .replace(/^(السلام(?:\s+عليكم)?|مرحبا|مرحبًا|أهلاً|أهلا|hi|hello|سلام)(?=\s|$)/i, "")
    .replace(/\s+/g, " ")
    .replace(NAME_TRAILING_TAG_PATTERN, "")
    .trim();
  if (candidate.length < 2 || candidate.length > 30) return null;
  if (NAME_QUESTION_PATTERN.test(candidate)) return null;
  if (isPlausibleName(candidate)) {
    return candidate;
  }
  return null;
}

// Greeting/acknowledgement words are never template answers. Live defect D1:
// "اهلا" sits exactly 2 edits away from "فيلا", so the fuzzy fallback captured
// a property type out of a greeting and answered "تمام، سجلت طلبك: فيلا".
// Values that ARE a template option still pass through the exact-match branch
// above; only the fuzzy guess is gated here.
const NON_ANSWER_WORDS_PATTERN =
  /^(?:اهلا|أهلا|مرحبا|مرحبًا|السلام|سلام|صباح|مساء|ازيك|إزيك|هاي|هلا|تمام|ماشي|ايوه|أيوه|ايوة|أيوة|نعم|حاضر|شكرا|تسلم|اوكي|أوكي|ok|okay|hi|hello|yes|no|لا|تم)/i;

function extractChoice(text, options) {
  const value = normalizeFranco(String(text || "").trim());
  if (!value || !Array.isArray(options) || options.length === 0) return null;
  for (const option of options) {
    if (value.includes(option)) return option;
  }
  if (NON_ANSWER_WORDS_PATTERN.test(value)) return null;
  return fuzzyMatch(value, options, 2);
}

// Obvious non-location phrases (Bug B): "مفيش ايميل" and friends are answers
// about email/phone/skipping, never a preferred location. Rejecting them makes
// the bot politely re-ask instead of storing garbage as the lead's location.
// Exported so the LLM-slot merge (api/chat.js) applies the exact same filter
// to model-extracted locations instead of a second, drifting copy.
export const NON_LOCATION_PATTERN =
  /(?:^|\s)(مفيش|مافيش|معنديش|ما\s*عنديش|لا\s*يوجد|لأيوجد|لايوجد|ايميل|إيميل|ايمل|بريد|رقم|موبايل|تلفون|تليفون|تخطي|تخطى|تخطّي|بدون|مش\s*معايا|مش\s*معاه)(?:\s|$|[,،.!?؟])/;

function extractPurpose(text, purposes) {
  const value = normalizeFranco(String(text || ""));
  if (/استثماري|investment/i.test(value)) return "استثماري";
  if (/تجاري|commercial/i.test(value)) return "تجاري";
  if (/إيجار|ايجار|rent/i.test(value)) return "إيجار";
  if (/سكني|سكنى|سكن|housing|resi/i.test(value)) return "سكني";
  return extractChoice(value, purposes);
}

function extractLocation(text, locations) {
  const value = normalizeFranco(String(text || "").trim());
  if (!value) return null;
  if (NON_LOCATION_PATTERN.test(value)) return null;
  for (const loc of locations || []) {
    if (value.includes(loc)) return loc;
  }
  // Typo canonicalization: a FULL word-level match ("التجمع الخمسه" →
  // "التجمع الخامس") maps to the canonical option; a partial mention
  // ("الخمسه" alone) is never guessed.
  const canonical = fuzzyMatchWords(value, locations || []);
  if (canonical) return canonical;
  // Accept the user's own input instead of silently mapping it to a default
  // city (previously "القاهرة" became "التجمع الخامس").
  if (/[\u0600-\u06FFa-zA-Z]/.test(value)) {
    return value.slice(0, 100);
  }
  return null;
}

// Known-locations-only match used by the opening-message capture (Enhancement
// D): unlike extractLocation it NEVER falls back to the user's raw wording,
// because an opening message is not a location answer — an unmatched phrase
// must simply not capture, not become the lead's preferred location.
function matchKnownLocation(text, locations) {
  const value = normalizeFranco(String(text || "").trim());
  if (!value || NON_LOCATION_PATTERN.test(value)) return null;
  for (const loc of locations || []) {
    if (value.includes(loc)) return loc;
  }
  return fuzzyMatchWords(value, locations || []);
}

function extractFreeText(text) {
  const value = String(text || "").trim();
  if (!value || !/[\u0600-\u06FFa-zA-Z]/.test(value)) return null;
  return value.slice(0, 200);
}

// Confirmation answers. The trailing boundary keeps prefix-matching honest:
// "أه صح"/"اه تمام"/"ماشي" confirm, while "أهلا" (starts with "أه") does not.
function isConfirmed(text) {
  const value = String(text || "").trim();
  return /^(نعم|صح|أيوه|ايوه|أيوة|ايوة|تمام|أكيد|اكيد|yes|yeah|ok|si|صحيح|حلو|confirm|sure|ماشي|موافق|مضبوط|اوك|أوك|أه|اه)(?=$|[\s،,.!؟?])/i.test(
    value,
  );
}

// Exported for the web path's completion gate (api/chat.js): the LLM path
// must hold completion until the customer confirms the summary with the same
// confirmation words the deterministic engine accepts.
export function isConfirmationReply(text) {
  return isConfirmed(text);
}

const SKIP_PATTERN = /^(تخطى|تخطي|تخطّى|عدي|عدّي|skip|مش مهم|مش عارف|مش متأكد|لا أعرف|لا اعرف|معرفش|معنديش|ما عنديش|مفيش|مافيش|لا يوجد|لأيوجد|لايوجد|مش عايز|ما عايز)$/i;

function isSkip(text) {
  return SKIP_PATTERN.test(String(text || "").trim());
}

// Email-step-only skip phrases: "مفيش ايميل" means "I don't have an email",
// which is a valid skip for the OPTIONAL email step but meaningless (and a
// prompt to re-ask) at the location or budget steps — so it is never part of
// the generic SKIP_PATTERN.
const EMAIL_SKIP_PATTERN = /^(مفيش|مافيش|معنديش|ما\s*عنديش|مش\s*معايا|مش\s*معاه|بدون)\s*(ايميل|إيميل|ايمل|بريد|بريد\s*إلكتروني|بريد\s*الكتروني|email)$/i;

function isEmailSkip(text) {
  return EMAIL_SKIP_PATTERN.test(String(text || "").trim());
}

// Basic email shape: one "@", a dot TLD, no whitespace (design §9.1).
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function extractEmail(text) {
  const value = String(text || "").trim();
  // A 200+ character address could previously be cut mid-TLD and stored
  // subtly wrong; reject overlong values instead of truncating them.
  if (!value || value.length > 200 || !EMAIL_PATTERN.test(value)) return null;
  return value;
}

function skippedBudget() {
  return { ready: false, amount: null, min: null, max: null, skipped: true };
}

// Bug A: retries must never borrow another step's quick replies (property-type
// chips on the budget step read as nonsense). Steps with their own quick
// replies use them; choice steps fall back to the template's option chips;
// every other step gets these neutral meta answers. Meta answers are never
// extracted as data — the engine simply re-asks the question.
const META_QUICK_REPLIES = ["مش فاضي أكتب دلوقتي", "اسألني تاني"];

// "6 مليون جنيه" style formatting for the opening-message acknowledgment
// (Enhancement D), mirroring the summary's budget phrasing.
function formatBudgetAmount(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return "—";
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)} مليون جنيه`;
  }
  if (value >= 1_000) return `${Math.round(value / 1_000)} ألف جنيه`;
  return `${Math.round(value)} جنيه`;
}

const hasSlotValue = (value) => value !== undefined && value !== null && value !== "";

// Budget qualifiers that signal a budget was stated in an opening message.
// Without a qualifier a stray number (e.g. a phone number typed first) can
// never become the captured budget.
const INTRO_BUDGET_HINT = /(?:\u0645\u0639\u0627\u064a\u0627|\u0645\u064a\u0632\u0627\u0646|\u0645\u0644\u064a\u0648|\u0645\u0645\u0644\u064a\u0648|\u0645\u0644\u064a\u0627\u0631|\u0623\u0644\u0641|\u0627\u0644\u0641|[0-9]\s*[mMkK])/;
// Tail after a budget qualifier ("بميزانية 3 مليون" → "3 مليون"), used when
// the full message has other numbers (e.g. "150 متر بميزانية 3 مليون").
const INTRO_BUDGET_TAIL = /(?:\u0645\u0639\u0627\u064a\u0627|\u0645\u064a\u0632\u0627\u0646)\s+(.+)$/;

// Questions are not slot declarations: "هل الشقة قريبة من المترو؟" mentions
// "شقة" but asks about it. A question at the intro keeps the normal greeting
// flow (and the hybrid engine's LLM fallback for complex questions) instead
// of being captured as lead data.
// \b never matches next to Arabic letters (they are not \w), so the word
// boundary is an explicit lookahead for space/end.
const INTERROGATIVE_START_PATTERN =
  /^(هل|ازاي|إزاي|فين|بكام|كام|ليه|امتى|امتي|ليش)(?=\s|$)/;

// Enhancement D (multi-slot capture): a rich opening message can state several
// known fields at once — "السلام عليكم، عايز شقة في التجمع الخامس بميزانية 6
// مليون". Capture propertyType/purpose/location/budget into data AND
// extractedData, and return a short acknowledgment of what was heard (or null
// when nothing substantive was stated, so pure greetings behave exactly as
// before). Location matching is known-locations-only: an unmatched phrase must
// never become the lead's preferred location.
function captureIntroSlots(text, template, data, extractedData) {
  const t = template || {};
  const raw = String(text || "").trim();
  if (/[؟?]\s*$/.test(raw) || INTERROGATIVE_START_PATTERN.test(raw)) return null;
  const bits = [];
  let captured = false;

  const propertyType = extractChoice(text, t.propertyTypes || []);
  if (propertyType) {
    data.propertyType = propertyType;
    extractedData.propertyType = propertyType;
    bits.push(propertyType);
    captured = true;
  }

  const purpose = extractPurpose(text, t.purposes || []);
  if (purpose) {
    data.purpose = purpose;
    extractedData.purpose = purpose;
    bits.push(`(${purpose})`);
    captured = true;
  }

  const location = matchKnownLocation(text, t.locations || []);
  if (location) {
    data.location = location;
    extractedData.location = location;
    bits.push(`في ${location}`);
    captured = true;
  }

  if (INTRO_BUDGET_HINT.test(text)) {
    let budget = parseBudget(text);
    if (!budget?.ready) {
      const tail = text.match(INTRO_BUDGET_TAIL);
      if (tail) budget = parseBudget(tail[1]);
    }
    if (budget?.ready) {
      data.budget = budget;
      extractedData.budget = budget;
      bits.push(`بميزانية ${formatBudgetAmount(budget.amount)}`);
      captured = true;
    }
  }

  if (!captured) return null;
  return `تمام، سجلت طلبك: ${bits.join(" ")}.`;
}

/**
 * Deterministically extract the validated answer for the engine's current
 * step. Safety net for the LLM path: a grounded reply may correctly answer
 * and advance the conversation while omitting the slot from `extracted`
 * (e.g. replying to "سكني" with the phone question but returning
 * `extracted: {}`). Using the same parsers as the deterministic engine keeps
 * the captured value validated and identical to the fallback path.
 *
 * Name extraction stays model-driven here: at the name step a standalone
 * short reply is ambiguous without the model's language understanding.
 *
 * @param {object} input
 * @param {object} [input.state] - engine state ({ step, data })
 * @param {string} [input.message]
 * @param {string} [input.quickReply]
 * @param {object} [input.template]
 * @returns {object} validated slot map (possibly empty)
 */
export function extractDeterministicStepSlots({
  state,
  message,
  quickReply,
  template,
} = {}) {
  const t = template || getTemplate("realestate");
  const step = state?.step;
  const text = String(quickReply || message || "").trim();
  if (!step || !text) return {};
  if (META_QUICK_REPLIES.includes(text)) return {};
  if (isSkip(text) || (step === "email" && isEmailSkip(text))) return {};

  if (step === "purpose") {
    const purpose = extractPurpose(text, t.purposes || []);
    return purpose ? { purpose } : {};
  }
  if (step === "phone") {
    const phone = validatePhone(text);
    return phone.valid ? { phone: phone.normalized } : {};
  }
  if (step === "budget") {
    const budget = parseBudget(text);
    return budget?.ready ? { budget } : {};
  }
  if (step === "propertyType") {
    const propertyType = extractChoice(text, t.propertyTypes || []);
    return propertyType ? { propertyType } : {};
  }
  if (step === "location") {
    const location = matchKnownLocation(text, t.locations || []);
    return location ? { location } : {};
  }
  if (step === "email") {
    const email = extractEmail(text);
    return email ? { email } : {};
  }
  return {};
}

export function createConversationEngine(template = getTemplate("realestate")) {
  const t = template || getTemplate("realestate");
  const steps = Array.isArray(t?.steps) ? t.steps : [];
  const keys = steps.map((step) => step.key);

  const stepDef = (key) => steps.find((step) => step.key === key) || null;

  const questionFor = (key, data) => {
    const def = stepDef(key);
    if (!def) return "";
    return String(def.question || "").replace(/\{name\}/g, data?.name || "");
  };

  const nextAfter = (key) => {
    const index = keys.indexOf(key);
    if (index === -1) return "summary";
    return index + 1 < keys.length ? keys[index + 1] : "summary";
  };

  const ask = (key, data) => (key === "summary" ? buildSummary(data, t) : questionFor(key, data));

  // A step can declare its own quick replies (the optional email step offers
  // the skip action directly under the question).
  const stepQuickReplies = (key) => {
    const def = stepDef(key);
    return Array.isArray(def?.quickReplies) && def.quickReplies.length > 0
      ? [...def.quickReplies]
      : null;
  };

  const engine = {
    process({ message, quickReply, state } = {}) {
      const step = state?.step || "intro";
      // No session timeout: customers may need time to find their phone number.
      const data = { ...(state?.data || {}) };
      const extractedData = { ...(state?.extractedData || {}) };
      const baseState = {
        ...state,
        data,
        extractedData,
        ...(step === "intro"
          ? { greetingCount: Number.isInteger(state?.greetingCount) ? state.greetingCount : 0 }
          : {}),
      };

      let reply = "";
      let nextState = baseState;
      let quickReplies = null;
      let isComplete = false;

      const userText = (quickReply ? String(quickReply) : String(message || "")).trim();

      // Prompt-injection guard (parity with the /api/chat handler, which the
      // eval harness does not exercise): a blocked message gets the standard
      // injection reply and leaves the session state byte-identical — no
      // intent run, no extraction, no advance.
      if (findBlockedPattern(userText).blocked) {
        return {
          reply: INJECTION_REPLY,
          quickReplies: null,
          state: { ...state },
          extracted: { ...(state?.extractedData || {}) },
          isComplete: false,
        };
      }

      const intentStep = stepDef(step);
      const intentOptions = intentStep?.options || (step === "propertyType" ? t.propertyTypes : null);
      const intent = detectIntent(userText, baseState, intentOptions);
      const introGreeting =
        step === "intro" && intent.type === "GREETING" ? respondToIntent(intent, baseState, t) : null;
      if (intent.type !== "NONE" && !introGreeting) {
        return respondToIntent(intent, baseState, t);
      }

      if (step === "intro") {
        const introState = introGreeting?.state || baseState;
        reply = introGreeting?.reply || pickGreeting(introState, t);
        nextState = { ...introState, step: keys[0] || "name", retryCount: 0 };
        // Enhancement D: a rich opening message may already state the
        // property type, purpose, location and budget. Capture them, confirm
        // what was heard, and let advance() skip the answered steps. Pure
        // greetings capture nothing, so greeting behaviour is unchanged.
        const acknowledgment = captureIntroSlots(userText, t, data, extractedData);
        if (acknowledgment) {
          const firstOpen = keys.find((key) => !hasSlotValue(data[key]));
          // respondToIntent copies data/extractedData for the greeting reply —
          // carry the captured (mutated) objects into the returned state so
          // the slots survive to the next turn instead of being re-asked.
          nextState = { ...nextState, data, extractedData };
          if (firstOpen) nextState = { ...nextState, step: firstOpen };
          reply = `${reply} ${acknowledgment}`;
          // Carry-over polish (Agent A): the deterministic fallback asks the
          // first open step's question right after the acknowledgment, so the
          // customer is never left with a bare "سجلت طلبك" and silence — the
          // reply keeps feeling like one seamless conversation turn.
          if (firstOpen) {
            const openQuestion = questionFor(firstOpen, data);
            if (openQuestion) reply = `${reply} ${openQuestion}`;
          }
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "summary") {
        if (isConfirmed(userText)) {
          nextState = { ...baseState, step: "done" };
          reply = t.closeReply || "تمام، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت.";
          isComplete = true;
        } else {
          reply = buildSummary(data, t);
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "done") {
        reply = t.doneReply || "تمام يا بطل! 🎉 هنتواصل معاك قدامك.";
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "edit") {
        const fields = listEditableFields(baseState, t);
        const selected = fields.find((field) => userText === field.key || userText === field.label);
        const copy = { ...INTENT_REPLIES, ...(t.intentReplies || {}) };
        if (!selected) {
          reply = copy.correctionEdit;
          quickReplies = fields.map((field) => field.label);
        } else {
          nextState = {
            ...baseState,
            step: selected.key,
            correctionStep: selected.key,
            returnToSummary: true,
            retryCount: 0,
          };
          reply = questionFor(selected.key, data);
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      const current = stepDef(step);
      if (!current) {
        return this.finish({
          reply: "حاضر — نبدأ من جديد؟",
          nextState: { ...baseState, step: "intro" },
          extractedData,
          quickReplies: null,
          isComplete: false,
        });
      }

      const advance = (value) => {
        if (value !== undefined) {
          data[step] = value;
          extractedData[step] = value;
        }
        let next = baseState.returnToSummary ? "summary" : nextAfter(step);
        // Skip steps that are already answered (Enhancement D): a rich opening
        // message may have captured fields before their step was ever asked.
        // The edit flow (returnToSummary) always lands on the summary.
        if (!baseState.returnToSummary) {
          while (next !== "summary" && hasSlotValue(data[next])) {
            next = nextAfter(next);
          }
        }
        nextState = {
          ...baseState,
          data,
          extractedData,
          step: next,
          retryCount: 0,
          correctionStep: null,
          returnToSummary: false,
          editMode: false,
        };
        reply = ask(next, data);
        quickReplies = stepQuickReplies(next);
      };

      const retry = (validationReply = null) => {
        const copy = { ...INTENT_REPLIES, ...(t.intentReplies || {}) };
        const retryCount = Number(baseState.retryCount || 0) + 1;
        nextState = { ...baseState, step, retryCount };
        // Bug A: never fall back to another step's quick replies. A step with
        // its own quick replies uses them; a choice step uses the template's
        // option chips; every other step uses neutral meta answers.
        const def = stepDef(step);
        const replies =
          stepQuickReplies(step) ||
          (def?.options ? [...(t.quickReplies || QUICK_REPLIES)] : [...META_QUICK_REPLIES]);
        if (retryCount >= 3) {
          reply = copy.handoffEscalation;
          quickReplies = null;
        } else if (retryCount === 2) {
          reply = `${copy.repeatParaphrase} ${questionFor(step, data)}`;
          // Phone is required to create a lead, so it cannot offer a skip.
          quickReplies = step === "phone" || replies.includes(copy.skipOption)
            ? replies
            : [...replies, copy.skipOption];
        } else {
          reply = validationReply || questionFor(step, data);
          quickReplies = replies;
        }
      };

      const skip = (value) => {
        advance(value);
        const prefix = step === "budget" ? "تمام، نسيب الميزانية دلوقتي. " : "ماشي. ";
        reply = `${prefix}${reply}`;
      };

      // Neutral meta quick replies (Bug A fallback) are never extracted as
      // data — the engine simply re-asks the current question.
      if (META_QUICK_REPLIES.includes(userText)) {
        retry();
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "name") {
        if (isSkip(userText) && Number(baseState.retryCount || 0) >= 2) {
          skip(null);
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const name = extractName(userText, extractedData.name, baseState.correctionStep === step);
        if (name) advance(name);
        else retry();
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "phone") {
        const phone = validatePhone(userText);
        if (phone.valid) {
          advance(phone.normalized);
        } else {
          retry("ممكن تتأكد من الرقم؟ المفروض يكون 11 رقم ويبدأ بـ 01.");
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      // Optional email step (design §9.1): skippable in one reply, validated
      // with a basic shape check, stored for the follow-up email channel.
      // "مفيش ايميل" and friends are valid skips HERE only (they mean "I have
      // no email"); at other steps they are not skips (Bug B re-asks instead).
      if (step === "email") {
        if (isSkip(userText) || isEmailSkip(userText)) {
          skip(null);
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const email = extractEmail(userText);
        if (email) {
          advance(email);
        } else {
          retry("من فضلك اكتب بريد إلكتروني صحيح زي name@example.com، أو اضغط تخطى.");
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "budget") {
        if (isSkip(userText)) {
          skip(skippedBudget());
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const budget = parseBudget(userText);
        if (budget?.ready) {
          advance(budget);
          // Live defect D5: "مليون تحب تاخد تقاسيب شقه الي عايزها" also asks
          // about installment plans. The budget is captured, and the question
          // gets an honest answer (terms live with the sales team) instead of
          // being ignored.
          if (/تقسيط|تقاسيب|أقساط|اقساط|تقسيطات|قسط/.test(userText)) {
            reply = `تمام، سجلت ميزانيتك. أما أنظمة التقسيط فتفاصيلها بيتأكد منها فريق المبيعات معاك. ${reply}`;
          }
        } else {
          retry(`ممكن توضحها ليا أكتر؟ الميزانية دي بتحدد شوية من الاختيارات. تقدر تقولي "معايا 3 مليون" أو "من 2 لـ 3 مليون".`);
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "purpose") {
        if (isSkip(userText)) {
          skip(null);
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const purpose = extractPurpose(userText, t.purposes);
        if (purpose) {
          advance(purpose);
        } else {
          retry(`ممكن تزودنا شوية؟ الغرض ده مهم عشان نرشح لك الصح أكتر. ${questionFor(step, data)}`);
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "location") {
        if (isSkip(userText)) {
          skip(null);
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const location = extractLocation(userText, t.locations);
        if (location) {
          advance(location);
        } else {
          retry(`عايز نعرف المكان اللي يناسبك. ${questionFor(step, data)}`);
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      // Choice and free-text steps (industry specific).
      if (isSkip(userText)) {
        skip(null);
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      const options = current.options || (step === "propertyType" ? t.propertyTypes : null);
      const value = options
        ? quickReply || extractChoice(userText, options)
        : quickReply || extractFreeText(userText);

      if (value) {
        advance(value);
      } else {
        // A failed CHOICE step records an explicit null (same convention as a
        // skipped step) so the slot is unambiguously "asked, no valid answer"
        // rather than absent — catalogue-like input must never leak in as a
        // value. Free-text failures record nothing.
        if (options) {
          data[step] = null;
          extractedData[step] = null;
        }
        retry();
      }
      return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
    },

    finish({ reply, nextState, extractedData, quickReplies, isComplete }) {
      return {
        reply,
        quickReplies: quickReplies || null,
        state: { ...nextState, lastActivityAt: Date.now() },
        extracted: extractedData,
        isComplete,
      };
    },
  };

  return engine;
}
