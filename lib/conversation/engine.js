// Conversation engine — state machine for the Egyptian Arabic lead qualification flow.

import { PROPERTY_TYPES, PURPOSES, LOCATIONS, QUICK_REPLIES } from "../utils.js";
import { parseBudget } from "../budget.js";
import { validatePhone } from "../phones.js";

const GREETINGS = [
  "أهلاً بيك! 👋 معاك المساعد العقاري من YS AI Solutions. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
  "أهلاً بيك يا بطل! 🔑 معاك خبير العقارات من YS AI Solutions. فرصة تكتشف إنك لسه مش كنت عارف. نبدأ؟",
  "أهلاً وسهلين 👋 فريقنا هيساعدك تلاقي شغلانة قدامك. تحب نبدأ إزاي؟",
];

function pickGreeting(state) {
  const index = Number(state?.greetingCount || 0);
  return GREETINGS[index % GREETINGS.length];
}

function extractName(text, current) {
  if (current) return current;
  const cleaned = String(text || "")
    .replace(/^(اسمي|اسم|مرحبا|أهلاً|أهلا|hi|hello|سلام)(?=\s|$)/gi, "")
    .trim();
  const words = cleaned.split(/\s+/).filter((w) => /[\u0600-\u06FFa-zA-Z]/.test(w));
  if (!words.length) return null;
  return words.join(" ");
}

function extractPropertyType(text) {
  const value = String(text || "");
  for (const type of PROPERTY_TYPES) {
    if (value.includes(type)) return type;
  }
  if (/شقة|apartment/i.test(value)) return "شقة";
  if (/فيلا|villa/i.test(value)) return "فيلا";
  if (/دوبلكس|duplex/i.test(value)) return "دوبلكس";
  if (/تاون|townhouse/i.test(value)) return "تاون هاوس";
  if (/استوديو|studio/i.test(value)) return "استوديو";
  if (/مكتب|office|store|shop|محل/i.test(value)) return "مكتب";
  if (/وحدة إدارية|إدارية/i.test(value)) return "وحدة إدارية";
  if (/وحدة طبية|clinic|medical/i.test(value)) return "وحدة طبية";
  if (/أرض|land/i.test(value)) return "أرض";
  if (/غير ذلك|other/i.test(value)) return "غير ذلك";
  return null;
}

function extractPurpose(text) {
  const value = String(text || "");
  if (/استثماري|investment/i.test(value)) return "استثماري";
  if (/تجاري|commercial/i.test(value)) return "تجاري";
  if (/إيجار|rent/i.test(value)) return "إيجار";
  if (/سكني|سكن|housing|resi/i.test(value)) return "سكني";
  return null;
}

function extractLocation(text) {
  const value = String(text || "");
  for (const loc of LOCATIONS) {
    if (value.includes(loc)) return loc;
  }
  if (/الجيزة|القاهرة|الإسكندرية|العين السخنة/.test(value)) {
    return LOCATIONS[0];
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
  const value = String(text || "");
  return /^(صح|أكيد|تمام|yes|yeah|ok|si|صحيح|كريم|حلو|confirm|sure)/i.test(value.trim());
}

const SESSION_TIMEOUT_MS = 5 * 60 * 1000;
const SKIP_PATTERN = /^(تخطى|تخطي|تخطّى|عدي|عدّي|skip|مش مهم|مش عارف|مش متأكد|لا أعرف|لا اعرف|معرفش)$/i;

function isSkip(text) {
  return SKIP_PATTERN.test(String(text || "").trim());
}

export function createConversationEngine() {
  const engine = {
    process({ message, quickReply, state } = {}) {
      const step = state?.step || "intro";
      const now = Date.now();
      const lastActivityAt = Number(state?.lastActivityAt || 0);
      if (step !== "intro" && lastActivityAt && now - lastActivityAt > SESSION_TIMEOUT_MS) {
        return this.finish({
          reply: "مرت فترة طويلة من غير رد — نبدأ من جديد؟ اكتب اسمك عشان نكمل. 🙂",
          nextState: { step: "intro", data: {}, extractedData: {}, greetingCount: 0 },
          extractedData: {},
          quickReplies: null,
          isComplete: false,
        });
      }
      const data = { ...(state?.data || {}) };
      const extractedData = { ...(state?.extractedData || {}) };
      const baseState = { ...state, data, extractedData };

      let reply = "";
      let nextState = baseState;
      let quickReplies = null;
      let isComplete = false;

      const userText = (quickReply ? String(quickReply) : String(message || "")).trim();

      if (step === "intro") {
        reply = pickGreeting(state);
        nextState = { ...baseState, step: "name" };
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "name") {
        const name = extractName(userText, extractedData.name);
        if (name) {
          extractedData.name = name;
          data.name = name;
          nextState = { ...baseState, data, extractedData, step: "propertyType" };
          reply = `تمام يا ${name}! 🎯 ايه نوع العقار اللي بتحب؟ شقة / فيلا / دوبلكس / تاون هاوس / استوديو / مكتب / محل تجاري / وحدة إدارية / وحدة طبية / أرض / غير ذلك`;
        } else {
          nextState = { ...baseState, step: "name" };
          reply = "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟";
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "propertyType") {
        const propertyType = quickReply || extractPropertyType(userText) || extractedData.propertyType;
        if (propertyType) {
          extractedData.propertyType = propertyType;
          data.propertyType = propertyType;
          nextState = { ...baseState, data, extractedData, step: "purpose" };
          reply = `تمام! 🎯 إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار`;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "propertyType" };
          reply = `عايز أفهم أكثر — إيه نوع العقار اللي بتحب؟ شقة / فيلا / دوبلكس / تاون هاوس / استوديو / مكتب / محل تجاري / وحدة إدارية / وحدة طبية / أرض / غير ذلك`;
          quickReplies = [...QUICK_REPLIES];
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "purpose") {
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
          reply = `ممكن تزودنا شوية؟ الغرض ده مهم عشان نرشح لك الصح أكتر. إيه الغرض؟ سكني / استثماري / تجاري / إيجار`;
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "budget") {
        if (isSkip(userText)) {
          const skippedBudget = { ready: false, amount: null, min: null, max: null, skipped: true };
          extractedData.budget = skippedBudget;
          data.budget = skippedBudget;
          nextState = { ...baseState, data, extractedData, step: "location" };
          reply = `تمام، نسيب الميزانية دلوقتي. فين المكان المفضل؟ التجمع الخامس / الشيخ زايد / العاصمة الإدارية / مدينة نصر / المعادي / المهندسين / أكتوبر / حدائق أكتوبر / الساحل الشمالي / الإسكندرية / العين السخنة / أو غير ذلك`;
          quickReplies = null;
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const budget = parseBudget(userText);
        if (budget?.ready) {
          extractedData.budget = budget;
          data.budget = budget;
          nextState = { ...baseState, data, extractedData, step: "location" };
          reply = `حلو جداً 👍 فين المكان المفضل؟ التجمع الخامس / الشيخ زايد / العاصمة الإدارية / مدينة نصر / المعادي / المهندسين / أكتوبر / حدائق أكتوبر / الساحل الشمالي / الإسكندرية / العين السخنة / أو غير ذلك`;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "budget" };
          reply = `ممكن توضحها ليا أكتر؟ الميزانية دي بتحدد شوية من العقارات. تقدر تقولي "معايا 3 مليون" أو "من 2 لـ 3 مليون".`;
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "location") {
        if (isSkip(userText)) {
          extractedData.location = null;
          data.location = null;
          nextState = { ...baseState, data, extractedData, step: "phone" };
          reply = `ماشي. الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟`;
          quickReplies = null;
          return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
        }
        const location = extractLocation(userText) || extractedData.location;
        if (location) {
          extractedData.location = location;
          data.location = location;
          nextState = { ...baseState, data, extractedData, step: "phone" };
          reply = `تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟`;
          quickReplies = null;
        } else {
          nextState = { ...baseState, step: "location" };
          reply = `عايز نعرف إن العقار قريب من مكانك. فين المفضل؟ التجمع الخامس / الشيخ زايد / العاصمة الإدارية / مدينة نصر / المعادي / المهندسين / أكتوبر / حدائق أكتوبر / الساحل الشمالي / الإسكندرية / العين السخنة / أو غير ذلك`;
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
          reply = "تمام، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت. شكراً لثقتك! 🏠";
          quickReplies = null;
          isComplete = true;
        } else {
          reply = buildSummary(data);
          quickReplies = null;
        }
        return this.finish({ reply, nextState, extractedData, quickReplies, isComplete });
      }

      if (step === "done") {
        reply = "تمام يا بطل! 🎉 هنتواصل معاك فريق المبيعات قدامك.";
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
