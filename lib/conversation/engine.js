// Conversation engine — state machine for the Egyptian Arabic qualification flow.
// The flow is driven by the resolved industry template, so every industry shares
// the same mechanics while keeping its own questions, options and copy.

import { QUICK_REPLIES } from "../utils.js";
import { getTemplate } from "../templates/index.js";
import { fuzzyMatch } from "../fuzzy-arabic.js";
import { parseBudget } from "../budget.js";
import { validatePhone } from "../phones.js";

function pickGreeting(state, template) {
  const list = (template?.greetings || [template?.greeting]).filter(Boolean);
  const index = Number(state?.greetingCount || 0);
  return list[index % list.length] || "";
}

const NAME_PATTERN = /(?:اسمي|أنا|انا|مع)\s+([\u0600-\u06FF\s]{2,20})/;

function extractName(text, current) {
  if (current) return current;
  const raw = String(text || "").trim();
  if (!raw) return null;

  // "اسمي يحيى" / "أنا يحيى" / "معاك يحيى".
  const match = raw.match(NAME_PATTERN);
  if (match) return match[1].replace(/\s+/g, " ").trim();

  // At the name step, accept any short standalone answer (2–30 chars) — the
  // customer may simply reply "يحيى" without a prefix.
  const candidate = raw
    .replace(/^(مرحبا|مرحبًا|أهلاً|أهلا|hi|hello|سلام)(?=\s|$)/i, "")
    .trim();
  if (
    candidate.length >= 2 &&
    candidate.length <= 30 &&
    /[\u0600-\u06FFa-zA-Z]/.test(candidate)
  ) {
    return candidate;
  }
  return null;
}

function extractChoice(text, options) {
  const value = String(text || "").trim();
  if (!value || !Array.isArray(options) || options.length === 0) return null;
  for (const option of options) {
    if (value.includes(option)) return option;
  }
  return fuzzyMatch(value, options, 2);
}

function extractPurpose(text, purposes) {
  const value = String(text || "");
  if (/استثماري|investment/i.test(value)) return "استثماري";
  if (/تجاري|commercial/i.test(value)) return "تجاري";
  if (/إيجار|ايجار|rent/i.test(value)) return "إيجار";
  if (/سكني|سكنى|سكن|housing|resi/i.test(value)) return "سكني";
  return extractChoice(value, purposes);
}

function extractLocation(text, locations) {
  const value = String(text || "").trim();
  if (!value) return null;
  for (const loc of locations || []) {
    if (value.includes(loc)) return loc;
  }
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

function formatBudget(budget) {
  const value = budget?.amount ?? budget?.min ?? budget;
  if (!value) return "—";
  if (value >= 1_000_000) {
    const millions = Number(value / 1_000_000);
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)} مليون جنيه`;
  }
  if (value >= 1_000) return `${Math.round(value / 1_000)} ألف جنيه`;
  return `${Math.round(value)} جنيه`;
}

function buildSummary(data, template) {
  const values = {
    name: data?.name || "العميل",
    propertyType: data?.propertyType || "—",
    purposeSuffix: data?.purpose ? ` (${data.purpose})` : "",
    location: data?.location || "—",
    budget: data?.budget ? formatBudget(data.budget) : "—",
    phone: data?.phone || "—",
    specialty: data?.specialty || "—",
    concern: data?.concern || "—",
    timePreference: data?.timePreference || "—",
    cuisine: data?.cuisine || "—",
    occasion: data?.occasion || "—",
    service: data?.service || "—",
    goal: data?.goal || "—",
    subject: data?.subject || "—",
    level: data?.level || "—",
  };
  const format = template?.summaryFormat;
  if (!format) {
    return `ده ملخص طلبك يا ${values.name}: ${values.propertyType}${values.purposeSuffix} في ${values.location}، بميزانية ${values.budget}، ورقمك ${values.phone}. صح؟`;
  }
  return String(format).replace(/\{(\w+)\}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : "—",
  );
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

  const engine = {
    process({ message, quickReply, state } = {}) {
      const step = state?.step || "intro";
      // No session timeout: customers may need time to find their phone number.
      const data = { ...(state?.data || {}) };
      const extractedData = { ...(state?.extractedData || {}) };
      const baseState = { ...state, data, extractedData };

      let reply = "";
      let nextState = baseState;
      let quickReplies = null;
      let isComplete = false;

      const userText = (quickReply ? String(quickReply) : String(message || "")).trim();

      if (step === "intro") {
        reply = pickGreeting(state, t);
        nextState = { ...baseState, step: keys[0] || "name" };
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
        const next = nextAfter(step);
        if (value !== undefined) {
          data[step] = value;
          extractedData[step] = value;
        }
        nextState = { ...baseState, data, extractedData, step: next };
        reply = ask(next, data);
        quickReplies = null;
      };

      const retry = () => {
        nextState = { ...baseState, step };
        reply = questionFor(step, data);
        const options = current.options || (step === "propertyType" ? t.propertyTypes : null);
        quickReplies = options ? [...(t.quickReplies || QUICK_REPLIES)] : null;
      };

      const skip = (value) => {
        advance(value);
        const prefix = step === "budget" ? "تمام، نسيب الميزانية دلوقتي. " : "ماشي. ";
        reply = `${prefix}${reply}`;
      };

      if (step === "name") {
        const name = extractName(userText, extractedData.name);
        if (name) advance(name);
        else retry();
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "phone") {
        const phone = validatePhone(userText);
        if (phone.valid) {
          advance(phone.normalized);
        } else {
          nextState = { ...baseState, step };
          reply = "ممكن تتأكد من الرقم؟ المفروض يكون 11 رقم ويبدأ بـ 01.";
          quickReplies = null;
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
          nextState = { ...baseState, step };
          reply = `ممكن توضحها ليا أكتر؟ الميزانية دي بتحدد شوية من الاختيارات. تقدر تقولي "معايا 3 مليون" أو "من 2 لـ 3 مليون".`;
          quickReplies = null;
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
          nextState = { ...baseState, step };
          reply = `ممكن تزودنا شوية؟ الغرض ده مهم عشان نرشح لك الصح أكتر. ${questionFor(step, data)}`;
          quickReplies = null;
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
          nextState = { ...baseState, step };
          reply = `عايز نعرف المكان اللي يناسبك. ${questionFor(step, data)}`;
          quickReplies = null;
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
