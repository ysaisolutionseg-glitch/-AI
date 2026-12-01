// Industry conversation templates — declarative question scripts + copy.
// The real-estate template is the golden template: it must reproduce the
// Phase 1 hardcoded qualification flow exactly (see tests/conversation-engine.test.js).

export const REAL_ESTATE = {
  id: "realestate",
  industry: "real-estate",
  name: "Real Estate",
  greeting:
    "أهلاً بيك! 👋 معاك المساعد العقاري من YS AI Solutions. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
  greetings: [
    "أهلاً بيك! 👋 معاك المساعد العقاري من YS AI Solutions. هساعدك تلاقي العقار المناسب ليك، نبدأ؟",
    "أهلاً بيك يا بطل! 🔑 معاك خبير العقارات من YS AI Solutions. فرصة تكتشف إنك لسه مش كنت عارف. نبدأ؟",
    "أهلاً وسهلين 👋 فريقنا هيساعدك تلاقي شغلانة قدامك. تحب نبدأ إزاي؟",
  ],
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    {
      key: "propertyType",
      question:
        "تمام يا {name}! 🎯 ايه نوع العقار اللي بتحب؟ شقة / فيلا / دوبلكس / تاون هاوس / استوديو / مكتب / محل تجاري / وحدة إدارية / وحدة طبية / أرض / غير ذلك",
      quickReplies: ["شقة", "فيلا", "مكتب"],
    },
    { key: "purpose", question: "تمام! 🎯 إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار" },
    { key: "budget", question: "سوا كويس ✨ إيه الميزانية المفضلة؟ بالجنيه المصري. تقدر تقولي \"معايا 3 مليون\" أو \"من 2 لـ 3 مليون\"." },
    { key: "location", question: "حلو جداً 👍 فين المكان المفضل؟ التجمع الخامس / الشيخ زايد / العاصمة الإدارية / مدينة نصر / المعادي / المهندسين / أكتوبر / حدائق أكتوبر / الساحل الشمالي / الإسكندرية / العين السخنة / أو غير ذلك" },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["شقة", "فيلا", "مكتب"],
  summaryFormat:
    "ده ملخص طلبك يا {name}: {propertyType} في {location}، بميزانية {budget}، ورقمك {phone}. صح؟",
  closeReply:
    "تمام، بياناتك اتسجلت وهيتواصل معاك فريق المبيعات في أقرب وقت. شكراً لثقتك! 🏠",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق المبيعات قدامك.",
  requiredLeadFields: ["name", "propertyType", "phone"],
  propertyTypes: ["شقة", "فيلا", "دوبلكس", "تاون هاوس", "استوديو", "مكتب", "محل تجاري", "وحدة إدارية", "وحدة طبية", "أرض", "غير ذلك"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المعادي", "المهندسين", "أكتوبر", "حدائق أكتوبر", "الساحل الشمالي", "الإسكندرية", "العين السخنة", "غير ذلك"],
};

export const CLINIC = {
  id: "clinic",
  industry: "clinic",
  name: "Clinic",
  greeting: "أهلاً بيك! 👋 معاك مساعد عيادات من YS AI Solutions. إيه الخدمة اللي بتدور عليها اليوم؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    { key: "specialty", question: "تمام يا {name}! 🎯 إيه نوع الخدمة اللي محتاجها؟ جراحة / تخصص / تحليل / فحص / آخر." },
    { key: "concern", question: "حلو جداً 👍 إيه القضية أو الهدف الرئيسي؟ متبصش بس اكتبه بإيدك." },
    { key: "timePreference", question: "سوا كويس ✨ متى تحب تتقيّم أو نحجز معاك؟ (أسبوعي / شهر / قبل الموعد)." },
    { key: "location", question: "تمام ✅ المكان المفضل؟ (منطقة معروفة / مكانك / غير ذلك)." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["جراحة", "تخصص", "تحليل", "فحص"],
  summaryFormat: "ده ملخص طلبك يا {name}: خدمة {specialty} بخصوص {concern}، قبل {timePreference}.",
  closeReply: "تمام، بياناتك اتسجلت وهيتواصل معاك فريق العيادة في أقرب وقت.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق التحصيل.",
  requiredLeadFields: ["name", "specialty", "phone"],
  propertyTypes: ["جراحة", "تخصص", "تحليل", "فحص", "آخر"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المسعودية", "غير ذلك"],
};

export const RESTAURANT = {
  id: "restaurant",
  industry: "restaurant",
  name: "Restaurant",
  greeting: "أهلاً بيك! 👋 معاك مساعد مطاعم من YS AI Solutions. إيه الأكل أو نوع المكان اللي بتدور عليه؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    { key: "cuisine", question: "تمام يا {name}! 🎯 إيه نوع المطعم أو المأكولات اللي بتحب؟ مصري / عربي / أجنبي / veggie / آخر." },
    { key: "occasion", question: "حلو جداً 👍 إيه المناسبة أو الهدف من الزيارة؟ (عشاء، اجتماع، تحضير، آخر)." },
    { key: "timePreference", question: "سوا كويس ✨ متى تحب تيجي؟ (صبح، مساء، عشاء، قبل أسبوع)." },
    { key: "location", question: "تمام ✅ المكان المفضل؟ (منطقة معروفة / مكانك / غير ذلك)." },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["مصري", "عربي", "أجنبي", "veggie"],
  summaryFormat: "ده ملخص طلبك يا {name}: مطعم {cuisine} للت {occasion}، قبل {timePreference}.",
  closeReply: "تمام، بياناتك اتسجلت وهيتواصل معاك فريق المطعم في أقرب وقت.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق المطعم قدامك.",
  requiredLeadFields: ["name", "cuisine", "phone"],
  propertyTypes: ["مصري", "عربي", "أجنبي", "veggie", "آخر"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المسعودية", "غير ذلك"],
};

export const BEAUTY = {
  id: "beauty",
  industry: "beauty",
  name: "Beauty",
  greeting: "أهلاً بيك! 👋 معاك مساعد تجميل من YS AI Solutions. إيه الخدمة اللي محتاجها؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    { key: "service", question: "تمام يا {name}! 🎯 إيه الخدمة البيئية أو التجميلية المطلوبة؟ (تجميل، عناية، لياقة، آخر)." },
    { key: "goal", question: "حلو جداً 👍 إيه الهدف أو النتيجة المتوقعة؟" },
    { key: "timePreference", question: "سوا كويس ✨ متى تحابب تيجي للتجربة؟" },
    { key: "location", question: "تمام ✅ المكان المفضل؟" },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["تجميل", "عناية", "لياقة", "آخر"],
  summaryFormat: "ده ملخص طلبك يا {name}: خدمة {service} بخصوص {goal}.",
  closeReply: "تمام، بياناتك اتسجلت وهيتواصل معاك فريق التجميل في أقرب وقت.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق التجميل قدامك.",
  requiredLeadFields: ["name", "service", "phone"],
  propertyTypes: ["تجميل", "عناية", "لياقة", "آخر"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المسعودية", "غير ذلك"],
};

export const EDUCATION = {
  id: "education",
  industry: "education",
  name: "Education",
  greeting: "أهلاً بيك! 👋 معاك مساعد تعليم من YS AI Solutions. إيه المجال أو المرحلة الدراسية؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعرفك؟ اسمك كام؟" },
    { key: "subject", question: "تمام يا {name}! 🎯 إيه المجال الدراسي أو المهارة المطلوبة؟ (رياضيات / لغة / علوم / فن / آخر)." },
    { key: "level", question: "حلو جداً 👍 المبتدئ ولا المتوسط ولا المتقدم؟" },
    { key: "timePreference", question: "سوا كويس ✨ متى تحابب تبدأ الدرس أو الجولة؟" },
    { key: "location", question: "تمام ✅ المكان المفضل؟" },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["رياضيات", "لغة", "علوم", "فن"],
  summaryFormat: "ده ملخص طلبك يا {name}: مسار {subject} لمستوى {level}.",
  closeReply: "تمام، بياناتك اتسجلت وهيتواصل معاك فريق التعليم في أقرب وقت.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق التعليم قدامك.",
  requiredLeadFields: ["name", "subject", "phone"],
  propertyTypes: ["رياضيات", "لغة", "علوم", "فن", "آخر"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المسعودية", "غير ذلك"],
};

export const GYM = {
  id: "gym",
  industry: "gym",
  name: "Gym",
  greeting: "أهلاً بيك! 👋 معاك مساعد لياقة من YS AI Solutions. إيه اللي بتحبه أو بتدور عليه؟",
  steps: [
    { key: "name", question: "حاضر يا بطل — إزاي نعينك؟ اسمك كام؟" },
    { key: "goal", question: "تمام يا {name}! 🎯 إيه الهدف أو المجال اللي عايز تتطوّر فيه؟ (عضلات، لياقة، تغذية، بداية)." },
    { key: "level", question: "حلو جداً 👍 بداية / متوسط / متقدم؟" },
    { key: "timePreference", question: "سوا كويس ✨ متى تحابب تيجي للتدريب؟" },
    { key: "location", question: "تمام ✅ المكان المفضل؟" },
    { key: "phone", question: "تمام ✅ الموبايل مطلوب إجبارياً — ممكن تزود رقمك؟" },
  ],
  quickReplies: ["عضلات", "لياقة", "تغذية", "بداية"],
  summaryFormat: "ده ملخص طلبك يا {name}: هدف {goal} لمستوى {level}.",
  closeReply: "تمام، بياناتك اتسجلت وهيتواصل معاك فريق اللياقة في أقرب وقت.",
  doneReply: "تمام يا بطل! 🎉 هنتواصل معاك فريق اللياقة قدامك.",
  requiredLeadFields: ["name", "goal", "phone"],
  propertyTypes: ["عضلات", "لياقة", "تغذية", "بداية", "آخر"],
  purposes: ["سكني", "استثماري", "تجاري", "إيجار"],
  locations: ["التجمع الخامس", "الشيخ زايد", "العاصمة الإدارية", "مدينة نصر", "المسعودية", "غير ذلك"],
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
