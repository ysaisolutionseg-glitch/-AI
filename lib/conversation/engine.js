// Conversation engine — state machine for the Egyptian Arabic lead qualification flow.

import { PROPERTY_TYPES, PURPOSES, LOCATIONS, QUICK_REPLIES } from "../utils.js";
import { getTemplate } from "../templates/index.js";
import { fuzzyMatch } from "../fuzzy-arabic.js";
import { parseBudget } from "../budget.js";
import { validatePhone } from "../phones.js";

const GREETINGS = [
  "أهلاً بيك! 👋 معاك المساعد العقاري من YS AI Solutions. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
  "أهلاً بيك يا بطل! 🔑 معاك خبير العقارات من YS AI Solutions. فرصة تكتشف إنك لسه مش كنت عارف. نبدأ؟",
  "أهلاً وسهلين 👋 فريقنا هيساعدك تلاقي شغلانة قدامك. تحب نبدأ إزاي؟",
];

function pickGreeting(state, template) {
  const list = template?.greetings || [template?.greeting].filter(Boolean);
  const index = Number(state?.greetingCount || 0);
  const greeting = list[index % list.length];
  return greeting || list[0];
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

function extractPropertyType(text) {
  const value = String(text || "");
  for (const type of PROPERTY_TYPES) {
    if (value.includes(type)) return type;
  }
  if (/شقة|شقه|apartment/i.test(value)) return "شقة";
  if (/فيلا|villa/i.test(value)) return "فيلا";
  if (/دوبلكس|duplex/i.test(value)) return "دوبلكس";
  if (/تاون|townhouse/i.test(value)) return "تاون هاوس";
  if (/استوديو|studio/i.test(value)) return "استوديو";
  if (/مكتب|office|store|shop|محل/i.test(value)) return "مكتب";
  if (/وحدة إدارية|إدارية/i.test(value)) return "وحدة إدارية";
  if (/وحدة طبية|clinic|medical/i.test(value)) return "وحدة طبية";
  if (/أرض|ارض|land/i.test(value)) return "أرض";
  if (/غير ذلك|other/i.test(value)) return "غير ذلك";
  // Fuzzy fallback catches typos/dialect spellings such as "شقا" or "فيله".
  return fuzzyMatch(value, PROPERTY_TYPES, 2);
}

function extractPurpose(text) {
  const value = String(text || "");
  if (/استثماري|investment/i.test(value)) return "استثماري";
  if (/تجاري|commercial/i.test(value)) return "تجاري";
  if (/إيجار|ايجار|rent/i.test(value)) return "إيجار";
  if (/سكني|سكنى|سكن|housing|resi/i.test(value)) return "سكني";
  return fuzzyMatch(value, PURPOSES, 2);
}

function extractLocation(text) {
  const value = String(text || "").trim();
  if (!value) return null;
  for (const loc of LOCATIONS) {
    if (value.includes(loc)) return loc;
  }
  // Accept the user's own input instead of silently mapping it to a default
  // city (previously "القاهرة" became "التجمع الخامس").
  if (/[\u0600-\u06FFa-zA-Z]/.test(value)) {
    return value.slice(0, 100);
  }
  return null;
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

function buildSummary(data) {
  const name = data?.name || "العميل";
  const propertyType = data?.propertyType || "العقار";
  const purpose = data?.purpose ? ` (${PURPOSES.includes(data.purpose) ? data.purpose : "سكني"})` : "";
  const location = data?.location || "—";
  const budget = data?.budget ? formatBudget(data.budget) : "—";
  return `ده ملخص طلبك يا ${name}: ${propertyType}${purpose} في ${location}، بميزانية ${budget}، ورقمك ${data?.phone || "—"}. صح؟`;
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

export function createConversationEngine(template = getTemplate("realestate")) {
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
      const t = template;

      if (step === "intro") {
        reply = pickGreeting(state, t);
        nextState = { ...baseState, step: "name" };
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "name") {
        const name = extractName(userText, extractedData.name);
        if (name) {
          extractedData.name = name;
          data.name = name;
          nextState = { ...baseState, data, extractedData, step: "propertyType" };
          reply = t.steps.find((s) => s.key === "propertyType")?.question?.replace("{name}", name) || `تمام يا ${name}!`;
        } else {
          nextState = { ...baseState, step: "name" };
          reply = t.steps.find((s) => s.key === "name")?.question || "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟";
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "propertyType") {
        const propertyType = quickReply || extractPropertyType(userText) || extractedData.propertyType;
        if (propertyType) {
          extractedData.propertyType = propertyType;
          data.propertyType = propertyType;
          nextState = { ...baseState, data, extractedData, step: "purpose" };
          reply = t.steps.find((s) => s.key === "purpose")?.question || `تمام! 🎯 إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار`;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "propertyType" };
          reply = t.steps.find((s) => s.key === "propertyType")?.question || `عايز أفهم أكثر — إيه نوع العقار اللي بتحب؟`;
          quickReplies = [...(t.quickReplies || QUICK_REPLIES)];
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "purpose") {
        const purposeQuestion = t.steps.find((s) => s.key === "purpose")?.question || `تمام! 🎯 إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار`;
        if (isSkip(userText)) {
          extractedData.purpose = null;
          data.purpose = null;
          nextState = { ...baseState, data, extractedData, step: "budget" };
          reply = `ماشي، مش مشكلة. إيه الميزانية المفضلة؟ بالجنيه المصري. تقدر تقولي "معايا 3 مليون" أو "من 2 إلى 3 مليون".`;
          quickReplies = null;
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const purpose = extractPurpose(userText) || extractedData.purpose;
        if (purpose) {
          extractedData.purpose = purpose;
          data.purpose = purpose;
          nextState = { ...baseState, data, extractedData, step: "budget" };
          reply = `سوا كويس ✨ إيه الميزانية المفضلة؟ بالجنيه المصري. تقدر تقولي "معايا 3 مليون" أو "من 2 لـ 3 مليون".`;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "purpose" };
          reply = `ممكن تزودنا شوية؟ الغرض ده مهم عشان نرشح لك الصح أكتر. إيه الغرض؟`;
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "budget") {
        const locationQuestion = t.steps.find((s) => s.key === "location")?.question || `حلو جداً 👍 فين المكان المفضل؟`;
        if (isSkip(userText)) {
          const skippedBudget = { ready: false, amount: null, min: null, max: null, skipped: true };
          extractedData.budget = skippedBudget;
          data.budget = skippedBudget;
          nextState = { ...baseState, data, extractedData, step: "location" };
          reply = `تمام، نسيب الميزانية دلوقتي. فين المكان المفضل؟`;
          quickReplies = null;
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const budget = parseBudget(userText);
        if (budget?.ready) {
          extractedData.budget = budget;
          data.budget = budget;
          nextState = { ...baseState, data, extractedData, step: "location" };
          reply = locationQuestion;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "budget" };
          reply = `ممكن توضحها ليا أكتر؟ الميزانية دي بتحدد شوية من العقارات. تقدر تقولي "معايا 3 مليون" أو "من 2 لـ 3 مليون".`;
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "location") {
        const phoneQuestion = t.steps.find((s) => s.key === "phone")?.question || `تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟`;
        if (isSkip(userText)) {
          extractedData.location = null;
          data.location = null;
          nextState = { ...baseState, data, extractedData, step: "phone" };
          reply = `ماشي. ${phoneQuestion}`;
          quickReplies = null;
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const location = extractLocation(userText) || extractedData.location;
        if (location) {
          extractedData.location = location;
          data.location = location;
          nextState = { ...baseState, data, extractedData, step: "phone" };
          reply = phoneQuestion;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "location" };
          reply = `عايز نعرف إن العقار قريب من مكانك. فين المفضل؟`;
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "phone") {
        const phone = validatePhone(userText);
        if (phone.valid) {
          extractedData.phone = phone.normalized;
          data.phone = phone.normalized;
          nextState = { ...baseState, data, extractedData, step: "summary" };
          reply = buildSummary(data);
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "phone" };
          reply = "ممكن تتأكد من الرقم؟ المفروض يكون 11 رقم ويبدأ بـ 01.";
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "summary") {
        const confirmed = isConfirmed(userText);
        if (confirmed) {
          nextState = { ...baseState, data, extractedData, step: "done" };
          reply = t.closeReply || `تمام، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت. شكراً لثقتك! 🏠`;
          quickReplies = null;
          isComplete = true;
        } else {
          reply = buildSummary(data, t);
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "done") {
        reply = t.doneReply || `تمام يا بطل! 🎉 هنتواصل معاك فريق المبيعات قدامك.`;
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      return this.finish({
        reply: "حاضر — نبدأ من جديد؟",
        nextState: { ...baseState, step: "intro" },
        extractedData,
        quickReplies: null,
        isComplete: false,
      });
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
