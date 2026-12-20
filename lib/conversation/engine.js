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

function extractName(text, current, allowOverwrite = false) {
  if (current && !allowOverwrite) return current;
  // Franco/Arabizi name prefixes ("ismi Ahmed") map to their Arabic
  // equivalents before prefix matching; the name itself is never translated.
  const raw = normalizeFrancoNamePrefixes(String(text || "").trim());
  if (!raw) return null;

  // "اسمي يحيى" / "أنا يحيى" / "معاك يحيى" / "ismi Ahmed".
  const match = raw.match(NAME_PATTERN);
  if (match) {
    const prefixed = match[1].replace(/\s+/g, " ").trim();
    return isPlausibleName(prefixed) ? prefixed : null;
  }

  // At the name step, accept any short standalone answer (2–30 chars) — the
  // customer may simply reply "يحيى" without a prefix.
  const candidate = raw
    .replace(/^(السلام(?:\s+عليكم)?|مرحبا|مرحبًا|أهلاً|أهلا|hi|hello|سلام)(?=\s|$)/i, "")
    .trim();
  if (candidate.length >= 2 && candidate.length <= 30 && isPlausibleName(candidate)) {
    return candidate;
  }
  return null;
}

function extractChoice(text, options) {
  const value = normalizeFranco(String(text || "").trim());
  if (!value || !Array.isArray(options) || options.length === 0) return null;
  for (const option of options) {
    if (value.includes(option)) return option;
  }
  return fuzzyMatch(value, options, 2);
}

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

function extractFreeText(text) {
  const value = String(text || "").trim();
  if (!value || !/[\u0600-\u06FFa-zA-Z]/.test(value)) return null;
  return value.slice(0, 200);
}

function isConfirmed(text) {
  const value = String(text || "").trim();
  return /^(نعم|صح|أيوه|ايوه|أيوة|ايوة|تمام|أكيد|اكيد|yes|yeah|ok|si|صحيح|حلو|confirm|sure)/i.test(
    value,
  );
}

const SKIP_PATTERN = /^(تخطى|تخطي|تخطّى|عدي|عدّي|skip|مش مهم|مش عارف|مش متأكد|لا أعرف|لا اعرف|معرفش)$/i;

function isSkip(text) {
  return SKIP_PATTERN.test(String(text || "").trim());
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
        const next = baseState.returnToSummary ? "summary" : nextAfter(step);
        if (value !== undefined) {
          data[step] = value;
          extractedData[step] = value;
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
        const replies = stepQuickReplies(step) || [...(t.quickReplies || QUICK_REPLIES)];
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
      if (step === "email") {
        if (isSkip(userText)) {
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
