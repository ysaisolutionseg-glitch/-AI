// Industry conversation templates — declarative question scripts + copy.
// The real-estate template is the golden template: it must reproduce the
// Phase 1 hardcoded qualification flow exactly (see tests/conversation-engine.test.js).

export const INTENT_REPLIES = {
  greetingAck: "أهلاً بيك! 👋",
  correctionEdit: "حاضر، تحب تعدّل إيه؟",
  offTopic: "أنا هنا عشان أساعدك في طلبك. خلينا نكمل الأسئلة المطلوبة.",
  // A customer question about availability/discovery, asked mid-flow instead
  // of answering the current step: acknowledge it honestly (never invent
  // stock) and steer back to the open question.
  discoveryAck: "أكيد، هقدر أساعدك — بس خلينا نكمل شوية تفاصيل الأول.",
  handoffOffer: "حاضر، هطلب من مسؤول يتواصل معاك.",
  repeatParaphrase: "خليني أسأل بطريقة تانية:",
  skipOption: "تخطى",
  handoffEscalation: "شكل الإجابة مش واضحة. تحب أكلم لك مسؤول يكمل معاك؟",
};

export const FIELD_LABELS = {
  name: "الاسم",
  propertyType: "نوع العقار",
  purpose: "الغرض",
  budget: "الميزانية",
  location: "المكان",
  phone: "الموبايل",
  email: "البريد الإلكتروني",
  specialty: "التخصص",
  concern: "الشكوى",
  timePreference: "الوقت المفضل",
  cuisine: "نوع الأكل",
  occasion: "المناسبة",
  service: "الخدمة",
  goal: "الهدف",
  subject: "المجال",
  level: "المستوى",
};

export const REAL_ESTATE = {
  id: "realestate",
  industry: "real-estate",
  name: "Real Estate",
  // YS Aqar is the real-estate product brand (YS Dalil is the platform above
  // it); the greeting must never say "YS AI Solutions" or use casual slang
  // ("يا بطل", "أهلاً وسهلين") toward buyers spending millions of EGP.
  brandName: "YS Aqar",
  greeting:
    "أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
  greetings: [
    "أهلاً بيك! 👋 معاك المساعد العقاري من YS Aqar. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
    "أهلاً بيك من تاني! 🔑 معاك خبير العقارات في YS Aqar. خلينا نلاقي العقار اللي يناسبك، نبدأ؟",
    "أهلاً بيك 👋 معاك فريق YS Aqar. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
  ],
  intentReplies: {
    ...INTENT_REPLIES,
    offTopic: "أنا مساعد عقاري، أقدر أساعدك تلاقي العقار المناسب.",
    discoveryAck:
      "أكيد، عندنا وحدات متنوعة — وحتى أرشحلك الأنسب، خلينا نكمل شوية تفاصيل الأول.",
  },
  fieldLabels: FIELD_LABELS,
  steps: [
    { key: "name", question: "تمام ✅ قولي اسمك ايه عشان نكمل؟" },
    {
      key: "propertyType",
      question:
        "تمام يا {name}! 🎯 ايه نوع العقار اللي بتدور عليه؟ شقة / فيلا / دوبلكس / تاون هاوس / استوديو / مكتب / محل تجاري / وحدة إدارية / وحدة طبية / أرض / غير ذلك",
      options: ["شقة", "فيلا", "دوبلكس", "تاون هاوس", "استوديو", "مكتب", "محل تجاري", "وحدة إدارية", "وحدة طبية", "أرض", "غير ذلك"],
      quickReplies: ["شقة", "فيلا", "دوبلكس", "تاون هاوس", "تجاري/إداري"],
    },
    {
      key: "purpose",
      question: "تمام! 🎯 إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار",
      quickReplies: ["سكني", "استثماري", "تجاري", "إيجار"],
    },
    {
      key: "budget",
      question: "تمام ✨ إيه الميزانية المناسبة لك؟ بالجنيه المصري. تقدر تقولي \"معايا 3 مليون\" أو \"من 2 لـ 3 مليون\".",
      quickReplies: ["أقل من 3 مليون", "من 3 لـ 6 مليون", "من 6 لـ 10 مليون", "أكتر من 10 مليون", "تخطى"],
    },
    {
      key: "location",
      question: "حلو جداً 👍 فين المكان المفضل؟ التجمع الخامس / الشيخ زايد / العاصمة الإدارية / مدينة نصر / المعادي / المهندسين / أكتوبر / حدائق أكتوبر / الساحل الشمالي / الإسكندرية / العين السخنة / أو غير ذلك",
      quickReplies: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "أكتوبر", "الساحل الشمالي"],
    },
    // The brief's exact phrase, unprefixed: it stays under the hybrid
    // router's short-question clarification threshold (lib/llm/hybrid-engine.js
    // treats a reply ending in "؟" under 50 chars as a clarification), so
    // complex questions at earlier steps keep falling back to the LLM.
    { key: "phone", question: "ممكن رقم موبايلك عشان فريق المبيعات يتواصل معاك؟" },
    {
      key: "email",
      question: "آخر خطوة اختيارية! 📧 تحب تبعتلنا إيميل نوصّلك عليه تفاصيل الوحدات المناسبة؟",
      quickReplies: ["تخطى"],
    },
  ],
  quickReplies: ["شقة", "فيلا", "مكتب"],
  summaryFormat:
    "ده ملخص طلبك يا {name}: {propertyType}{purposeSuffix} في {location}، بميزانية {budget}، ورقمك {phone}. صح؟",
  closeReply:
    "تمام، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت. شكراً لثقتك! 🏠",
  doneReply: "تم تسجيل طلبك بنجاح ✅ فريق المبيعات هيتواصل معاك في أقرب وقت.",
  requiredLeadFields: ["name", "propertyType", "phone"],
  propertyTypes: ["شقة", "فيلا", "دوبلكس", "تاون هاوس", "استوديو", "مكتب", "محل تجاري", "وحدة إدارية", "وحدة طبية", "أرض", "غير ذلك"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المعادي", "المهندسين", "أكتوبر", "حدائق أكتوبر", "الساحل الشمالي", "الإسكندرية", "العين السخنة", "غير ذلك"],
};

export const CLINIC = {
  id: "clinic",
  industry: "clinic",
  brandName: "YS AI Solutions",
  name: "Clinic",
  greeting: "أهلاً بيك! 👋 معاك مساعد العيادات من YS AI Solutions. هساعدك تحجز موعدك، نبدأ؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "specialty",
      question: "تمام يا {name}! 🎯 إيه التخصص أو الخدمة اللي محتاجها؟ أسنان / جلدية / باطنة / أطفال / تحاليل / غير ذلك.",
      options: ["أسنان", "جلدية", "باطنة", "أطفال", "تحاليل", "غير ذلك"],
    },
    { key: "concern", question: "حلو 👍 إيه الشكوى أو السبب الرئيسي للزيارة؟" },
    { key: "timePreference", question: "متى تحب تحجز؟ النهاردة / بكرة / خلال الأسبوع / في وقت تاني." },
    { key: "location", question: "تمام ✅ إيه أقرب فرع ليك؟ المعادي / مدينة نصر / التجمع / فرع تاني." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["أسنان", "جلدية", "باطنة", "أطفال"],
  summaryFormat:
    "ده ملخص حجزك يا {name}: {specialty} بخصوص {concern}، والميعاد المفضل {timePreference} في {location}، ورقمك {phone}. صح؟",
  closeReply: "تمام، حجزك اتسجل وهيتواصل معاك فريق العيادة لتأكيد الميعاد.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك لتأكيد الحجز.",
  requiredLeadFields: ["name", "specialty", "phone"],
  locations: ["المعادي", "مدينة نصر", "التجمع", "فرع تاني"],
};

export const RESTAURANT = {
  id: "restaurant",
  industry: "restaurant",
  brandName: "YS AI Solutions",
  name: "Restaurant",
  greeting: "أهلاً بيك! 👋 معاك مساعد المطعم من YS AI Solutions. تحب تحجز ترابيزة؟ نبدأ.",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "cuisine",
      question: "تمام يا {name}! 🎯 إيه نوع الأكل اللي بتحبه؟ مصري / شرقي / إيطالي / بحري / غير ذلك.",
      options: ["مصري", "شرقي", "إيطالي", "بحري", "غير ذلك"],
    },
    { key: "occasion", question: "حلو 👍 إيه المناسبة؟ عشاء عائلي / خروجة / عيد ميلاد / اجتماع عمل." },
    { key: "timePreference", question: "متى تحب تيجي؟ النهاردة / بكرة / الويكند / وقت تاني." },
    { key: "location", question: "تمام ✅ إيه الفرع المفضل؟ المعادي / مدينة نصر / التجمع / فرع تاني." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["مصري", "شرقي", "إيطالي", "بحري"],
  summaryFormat:
    "ده ملخص حجزك يا {name}: مطعم {cuisine} لمناسبة {occasion}، والميعاد المفضل {timePreference} في {location}، ورقمك {phone}. صح؟",
  closeReply: "تمام، حجزك اتسجل وهيتواصل معاك فريق المطعم لتأكيد الترابيزة.",
  doneReply: "تمام يا بطل! 🎉 مستنيينك، وهنأكد الحجز معاك.",
  requiredLeadFields: ["name", "cuisine", "phone"],
  locations: ["المعادي", "مدينة نصر", "التجمع", "فرع تاني"],
};

export const BEAUTY = {
  id: "beauty",
  industry: "beauty",
  brandName: "YS AI Solutions",
  name: "Beauty",
  greeting: "أهلاً بيك! 👋 معاك مساعد الصالون من YS AI Solutions. إيه الخدمة اللي محتاجها؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "service",
      question: "تمام يا {name}! 🎯 إيه الخدمة المطلوبة؟ شعر / بشرة / مكياج / أظافر / غير ذلك.",
      options: ["شعر", "بشرة", "مكياج", "أظافر", "غير ذلك"],
    },
    { key: "goal", question: "حلو 👍 إيه الهدف أو النتيجة اللي بتتمناها؟" },
    { key: "timePreference", question: "متى تحب تحجز؟ النهاردة / بكرة / خلال الأسبوع / وقت تاني." },
    { key: "location", question: "تمام ✅ إيه أقرب فرع ليك؟ المعادي / مدينة نصر / التجمع / فرع تاني." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["شعر", "بشرة", "مكياج", "أظافر"],
  summaryFormat:
    "ده ملخص حجزك يا {name}: {service} بهدف {goal}، والميعاد المفضل {timePreference} في {location}، ورقمك {phone}. صح؟",
  closeReply: "تمام، حجزك اتسجل وهيتواصل معاك فريق الصالون لتأكيد الميعاد.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك لتأكيد الحجز.",
  requiredLeadFields: ["name", "service", "phone"],
  locations: ["المعادي", "مدينة نصر", "التجمع", "فرع تاني"],
};

export const EDUCATION = {
  id: "education",
  industry: "education",
  brandName: "YS AI Solutions",
  name: "Education",
  greeting: "أهلاً بيك! 👋 معاك مساعد التعليم من YS AI Solutions. إيه المجال اللي عايز تتعلمه؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "subject",
      question: "تمام يا {name}! 🎯 إيه المجال أو المادة؟ رياضيات / لغة / علوم / برمجة / غير ذلك.",
      options: ["رياضيات", "لغة", "علوم", "برمجة", "غير ذلك"],
    },
    { key: "level", question: "حلو 👍 إيه المستوى الحالي؟ مبتدئ / متوسط / متقدم." },
    { key: "timePreference", question: "متى تحب تبدأ؟ النهاردة / بكرة / خلال الأسبوع / وقت تاني." },
    { key: "location", question: "تمام ✅ تحب الحصص أونلاين ولا في فرع؟ أونلاين / المعادي / مدينة نصر / فرع تاني." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["رياضيات", "لغة", "علوم", "برمجة"],
  summaryFormat:
    "ده ملخص طلبك يا {name}: {subject} لمستوى {level}، والميعاد المفضل {timePreference} في {location}، ورقمك {phone}. صح؟",
  closeReply: "تمام، طلبك اتسجل وهيتواصل معاك فريق التعليم لتأكيد الموعد.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك لتأكيد الحصة.",
  requiredLeadFields: ["name", "subject", "phone"],
  locations: ["أونلاين", "المعادي", "مدينة نصر", "فرع تاني"],
};

export const GYM = {
  id: "gym",
  industry: "gym",
  brandName: "YS AI Solutions",
  name: "Gym",
  greeting: "أهلاً بيك! 👋 معاك مساعد الجيم من YS AI Solutions. إيه هدفك من التمرين؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "goal",
      question: "تمام يا {name}! 🎯 إيه هدفك؟ عضلات / تنشيف / لياقة / تغذية / غير ذلك.",
      options: ["عضلات", "تنشيف", "لياقة", "تغذية", "غير ذلك"],
    },
    { key: "level", question: "حلو 👍 إيه مستواك الحالي؟ مبتدئ / متوسط / متقدم." },
    { key: "timePreference", question: "متى تحب تبدأ التمرين؟ صبح / بعد الضهر / مساء / وقت تاني." },
    { key: "location", question: "تمام ✅ إيه أقرب فرع ليك؟ المعادي / مدينة نصر / التجمع / فرع تاني." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["عضلات", "تنشيف", "لياقة", "تغذية"],
  summaryFormat:
    "ده ملخص طلبك يا {name}: هدف {goal} لمستوى {level}، والميعاد المفضل {timePreference} في {location}، ورقمك {phone}. صح؟",
  closeReply: "تمام، طلبك اتسجل وهيتواصل معاك فريق الجيم لتأكيد الاشتراك.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك لتأكيد الاشتراك.",
  requiredLeadFields: ["name", "goal", "phone"],
  locations: ["المعادي", "مدينة نصر", "التجمع", "فرع تاني"],
};

export const TEMPLATES = {
  realestate: REAL_ESTATE,
  clinic: CLINIC,
  restaurant: RESTAURANT,
  beauty: BEAUTY,
  education: EDUCATION,
  gym: GYM,
};

export function getTemplate(id) {
  const key = String(id || "").trim().toLowerCase();
  return TEMPLATES[key] || null;
}

export function listTemplateIds() {
  return Object.keys(TEMPLATES);
}

// Vendor placeholder names: the platform vendor's own branding. A tenant that
// never set a real company name (the demo tenant ships as "YS AI Solutions
// Demo") must never introduce the chat assistant with it — the live demo
// greeted buyers as "مساعد YS AI Solutions Demo" instead of the product brand.
const VENDOR_PLACEHOLDER_BRANDS = new Set([
  "ys ai solutions demo",
  "ys ai solutions",
  "ys-ai-solutions",
  "ys dalil",
  "ys-dalil",
]);

/**
 * Resolve the brand the chat assistant introduces itself with. A real tenant
 * company name (config.companyName, then tenant name) always wins; vendor
 * placeholders and empty names fall back to the resolved template's own
 * product brand ("YS Aqar" for real estate, "YS AI Solutions" elsewhere).
 *
 * @param {object|null} [config] - tenant config or tenant row ({ companyName?, name? })
 * @param {object|null} [template] - resolved industry template
 * @returns {string}
 */
export function resolveChatBrandName(config, template) {
  const templateBrand = String(template?.brandName || template?.name || "").trim();
  const raw = String(config?.companyName || config?.name || "").trim();
  if (!raw) return templateBrand;
  if (VENDOR_PLACEHOLDER_BRANDS.has(raw.toLowerCase())) return templateBrand;
  return raw;
}
