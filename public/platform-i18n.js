/* YS Dalil — bilingual platform experience and accessible navigation.
   This script serves both the YS Dalil platform page and the YS Aqar
   product page. The active page is selected with data-page on <html>;
   without it the script keeps the platform behaviour. */
(function (global) {
  "use strict";

  // The page ships with class="no-js" so the CSS hover/focus fallback can reach
  // the nav without scripts; once this file runs, the script-driven menu owns it.
  if (global.document && global.document.body) {
    global.document.body.classList.remove("no-js");
  }

  var STORAGE_KEY = "ys-dalil-language";
  var pageMetadata = {
    platform: {
      ar: {
        title: "YS Dalil — منصة ذكية لإدارة تواصل عملائك ومبيعاتك",
        description: "YS Dalil — منصة ذكية من YS-Software تجمع تواصل العملاء والذكاء الاصطناعي وتنظيم المبيعات، بردود مرتبطة ببيانات شركتك وبنية قابلة للتوسع.",
      },
      en: {
        title: "YS Dalil — Intelligent Business Platform",
        description: "YS Dalil is an intelligent platform from YS-Software that brings AI, customer conversations, and sales coordination into one extensible system grounded in your business data.",
      },
    },
    aqar: {
      ar: {
        title: "YS Aqar — مساعد عقاري ذكي بالمصري",
        description: "YS Aqar — مساعد عقاري ذكي يرد على عملاء شركات العقارات بالمصري من كتالوج وحداته ويجهز Leads مؤهلة لفريق المبيعات.",
      },
      en: {
        title: "YS Aqar — Egyptian-Arabic AI Assistant for Real Estate",
        description: "YS Aqar is an Egyptian-Arabic AI assistant for real-estate companies. It answers from your unit catalogue and hands your team qualified leads.",
      },
    },
  };

  var translations = {
    ar: {
      "accessibility.skip": "الانتقال للمحتوى الرئيسي",
      "brand.homeLabel": "YS Dalil - الصفحة الرئيسية",
      "brand.logoAlt": "شعار YS Dalil",
      "brand.heroLogoAlt": "رمز YS Dalil الهندسي",
      "brand.tagline": "منصة ذكية لإدارة الأعمال",
      "nav.mainLabel": "التنقل الرئيسي",
      "nav.home": "الرئيسية",
      "nav.platform": "المنصة",
      "nav.solutions": "الحلول",
      "nav.about": "عن YS Dalil",
      "nav.faq": "الأسئلة الشائعة",
      "nav.login": "تسجيل الدخول",
      "nav.cta": "ابدأ معنا",
      "nav.menuLabel": "فتح قائمة التنقل",
      "nav.closeMenuLabel": "إغلاق قائمة التنقل",
      "language.label": "Switch to English",
      "language.switch": "EN",
      "hero.badge": "الجيل الجديد من حلول إدارة الأعمال",
      "hero.titleTop": "بيزنسك أذكى.",
      "hero.titleAccent": "على منصة واحدة تكبر معاك.",
      "hero.body": "YS Dalil بتجمع الذكاء الاصطناعي وتواصل العملاء وتنظيم المبيعات في منصة واحدة بتفهم مجالك، بترد من بياناتك، وبتتطور مع توسع شغلك.",
      "hero.primary": "اكتشف المنصة",
      "hero.secondary": "اطلب عرضًا على شغل شركتك",
      "hero.featuresLabel": "قدرات المنصة",
      "hero.feature1": "ذكاء من بياناتك",
      "hero.feature1Sub": "ردود مرتبطة بكتالوجك ومصدر المعلومة",
      "hero.feature2": "أمان على مستوى المؤسسات",
      "hero.feature2Sub": "عزل بين الشركات ومفاتيح مشفّرة",
      "hero.feature3": "قنوات متعددة",
      "hero.feature3Sub": "الويب وWhatsApp وTelegram حسب إعداد شركتك",
      "hero.feature4": "جاهز للتوسع",
      "hero.feature4Sub": "بنية واحدة لمجالات ومنتجات متخصصة",
      "hero.scroll": "اكتشف التفاصيل",
      "platform.kicker": "منصة واحدة، أساس أقوى",
      "platform.title": "كل محادثة بتبني الصورة كاملة عن عميلك",
      "platform.sub": "YS Dalil بيربط البيانات والمحادثة والتأهيل والتسليم في رحلة واحدة. فريقك يشوف السياق كامل بدل ما يجمع التفاصيل من قنوات مختلفة.",
      "platform.card1": "يفهم مجالك وعميلك",
      "platform.card1Body": "قوالب وأسئلة وكتالوج مخصص لكل شركة. الإجابة تطلع من بياناتك المعتمدة، والسؤال اللي خارجها له رد تراجع واضح.",
      "platform.card2": "ينظّم رحلة العميل",
      "platform.card2Body": "من أول رسالة لحد تأهيل الاحتياج وتسليم الملخص لفريق المبيعات، كل خطوة محفوظة في سياق واحد وبهدف واضح.",
      "platform.card3": "يتوسع على نفس الأساس",
      "platform.card3Body": "معمارية متعددة الشركات والقوالب تسمح بإضافة مجالات ومنتجات متخصصة من غير إعادة بناء المنصة من الصفر.",
      "solutions.kicker": "حلول على مقاس كل مجال",
      "solutions.title": "منتجات متخصصة على نفس الأساس",
      "solutions.sub": "نبدأ بمجال ونثبت التجربة فيه، وبعدها نوسّع المنصة لمجالات جديدة بنفس الانضباط التقني والتشغيلي.",
      "solutions.available": "متاح الآن للعقارات",
      "solutions.aqarTagline": "— من أول سؤال لحد السيلز.",
      "solutions.aqarBody": "مساعد عقاري بالمصري يرد على العميل من كتالوج الوحدات، يفهم الميزانية والمنطقة ونوع العقار، ويجهز Lead مؤهل بملخص لفريق المبيعات.",
      "solutions.aqarLink": "اكتشف YS Aqar",
      "solutions.point1": "ردود مرتبطة ببيانات الوحدات ومصدر المعلومة.",
      "solutions.point2": "تأهيل حسب الغرض والميزانية والمنطقة.",
      "solutions.point3": "ملخص منظم يساعد فريقك على المتابعة.",
      "future.title": "تخصصات قادمة",
      "future.body": "البنية تدعمها تقنيًا، وهتتفعّل تجاريًا بعد اكتمال تجربتها مع عملاء حقيقيين.",
      "future.label": "مجالات مستقبلية غير مفعلة تجاريًا",
      "future.clinics": "العيادات",
      "future.restaurants": "المطاعم",
      "future.beauty": "التجميل والسبا",
      "future.education": "التعليم",
      "future.gym": "الجيم",
      "how.kicker": "رحلة واضحة من البداية",
      "how.title": "من بياناتك لأول Lead منظم",
      "how.step1": "جهّز بياناتك",
      "how.step1Body": "نراجع الكتالوج والأسئلة المتكررة وطريقة فريقك في استقبال العملاء وتسليمهم.",
      "how.step2": "خصّص تجربتك",
      "how.step2Body": "نضبط هوية الشركة وقالب المجال والقنوات وقواعد الرد والتأهيل والتسليم.",
      "how.step3": "ابدأ المتابعة بسياق كامل",
      "how.step3Body": "المساعد يرد ويؤهل، وفريقك يستلم الاسم والتواصل والاحتياج ومصدر المحادثة في ملخص واضح.",
      "about.kicker": "هندسة تقدر تبني عليها",
      "about.title": "تقنية قوية من جوه، تجربة بسيطة بره",
      "about.sub": "الهوية والواجهة بتتغير حسب كل منتج، لكن قواعد حماية البيانات والردود والتشغيل ثابتة في كل تخصص.",
      "about.item1": "استقلال كل شركة",
      "about.item1Body": "إعدادات وكتالوج ومفاتيح وقنوات كل Tenant معزولة عن باقي الشركات.",
      "about.item2": "إجابة لها مصدر",
      "about.item2Body": "الرد يعتمد على بياناتك، وما نخترعش إجابة للسؤال اللي خارجها.",
      "about.item3": "حماية للاتصالات الخارجية",
      "about.item3Body": "فحص عناوين الخدمات ومنع الوصول للشبكات الداخلية وربط التحقق بالاتصال الفعلي.",
      "about.item4": "تشغيل منظم تحت الضغط",
      "about.item4Body": "حدود استخدام مشتركة بين نسخ التشغيل، مع فصل حدود كل شركة ومزود.",
      "faq.kicker": "قبل ما تبدأ",
      "faq.title": "الأسئلة الشائعة",
      "faq.q1": "ما العلاقة بين YS Dalil و YS Aqar؟",
      "faq.a1": "YS Dalil هي المنصة الأم من تطوير YS-Software، وتضم منتجات مختلفة لخدمة أنواع بيزة مختلفة. أول هذه المنتجات YS Aqar، المتخصص في العقارات وتابع لـ YS Dalil.",
      "faq.q2": "هل أحتاج أغيّر نظامي أو أضيف فريق تقني؟",
      "faq.a2": "نجهز الـTenant والكتالوج والقناة والتسليم معك. موقعك يقدر يستخدم صفحة هبوط أو ودجت Embed بعد إعداد الأصول المسموحة.",
      "faq.q3": "هل كل المجالات متاحة للبيع الآن؟",
      "faq.a3": "العقارات هي البداية التجارية الحالية. باقي القوالب تقنية وتُفعّل بعد اكتمال تجربتها وعرضها بوضوح.",
      "faq.q4": "هل بيانات الفورم تُحفظ عندكم؟",
      "faq.a4": "لا. الفورم يبني رسالة واتساب على جهازك فقط ولا يرسل بياناتك إلى خادمنا. راجع رسالتك ثم أرسلها من تطبيق واتساب.",
      "faq.q5": "كيف يرد الذكاء الاصطناعي على عملائي؟",
      "faq.a5": "الردود تأتي من محتوى شركتك وبيانات منتجاتك اللي بتضيفها في المنصة، فتكون كل إجابة محددة بمجالك ومصدر معلوماتك.",
      "faq.q6": "على أي قنوات أقدر أوصّل بعملائي؟",
      "faq.a6": "صفحة هبوط أو ودجت Embed على موقعك، مع WhatsApp وTelegram. كلها تدخل على نفس المنصة عشان تواصل عملائك يفضل متركّز في مكان واحد.",
      "faq.q7": "هل بيانات شركتي وبيانات عملائي آمنة؟",
      "faq.a7": "لكل عميل بيئة معزولة عن باقي الشركات، مع مفاتيح مشفّرة، فتبقى بيانات شركتك مفصولة عن أي منصة أخرى.",
      "faq.q8": "إيه اللي بيحصل بعد ما أطلب تجربة؟",
      "faq.a8": "تبعت لنا رسالة واتساب بسيطة ببياناتك، نراجع فيها مجالك واحتياجك، ونحدد معك الخطوة المناسبة لتجربة المنصة على شغل شركتك.",
      "contact.kicker": "خلّي المنصة تتكلم بلغة شغلك",
      "contact.title": "اطلب تجربة على شغل شركتك",
      "contact.body": "اكتب بيانات بسيطة، ونحوّلها لرسالة واتساب جاهزة ترسلها أنت بنفسك. نراجع مجالك واحتياجك ونحدد الخطوة المناسبة.",
      "contact.email": "أو راسلنا بالإيميل:",
      "form.vertical": "العقارات",
      "form.name": "الاسم",
      "form.namePlaceholder": "مثال: أحمد",
      "form.company": "الشركة",
      "form.companyPlaceholder": "مثال: شركة النيل العقارية",
      "form.inquiries": "عدد الاستفسارات الشهرية تقريبًا",
      "form.inquiriesPlaceholder": "مثال: 50",
      "form.submit": "جهز رسالة واتساب",
      "form.note": "لا نحفظ هذه البيانات ولا نرسلها لخادمنا. ستظهر لك رسالة لمراجعتها في واتساب قبل الإرسال.",
      "form.direct": "أو افتح واتساب مباشرة:",
      "form.directLink": "اطلب Demo على شغل شركتك",
      "footer.tagline": "منصة مستقلة من YS-Software",
      "footer.social": "تابع YS-Software على TikTok",
      "aqar.brand.descriptor": "ذكاء عقاري",
      "aqar.brand.parent": "منتج من YS Dalil",
      "aqar.brand.parentAlt": "شعار YS Dalil",
      "aqar.nav.how": "إزاي بيشتغل",
      "aqar.nav.features": "المميزات",
      "aqar.nav.demo": "معاينة حية",
      "aqar.nav.faq": "الأسئلة الشائعة",
      "aqar.nav.cta": "اطلب Demo",
      "aqar.hero.badge": "مساعد عقاري ذكي بالمصري",
      "aqar.hero.title": "عقارات أذكى... لقرارات أفضل.",
      "aqar.hero.sub": "YS Aqar بيرد على عميلك بالمصري من كتالوج وحداته، يفهم ميزانيته ومنطقته، ويجهّز لفريقك Lead مؤهل بملخص جاهز.",
      "aqar.hero.ctaPrimary": "اطلب Demo على شغل شركتك",
      "aqar.hero.ctaSecondary": "شوف المحادثة التجريبية",
      "aqar.preview.label": "معاينة توضيحية",
      "aqar.preview.title": "مساعد YS Aqar",
      "aqar.preview.subtitle": "من أول سؤال لحد السيلز.",
      "aqar.preview.client": "عايز شقة في الشيخ زايد بميزانية معقولة — إيه المتاح؟",
      "aqar.preview.assistant": "تمام! إيه الغرض من الشراء؟ سكني / استثماري / تجاري / إيجار",
      "aqar.preview.client2": "سكني.",
      "aqar.preview.assistant2": "ماشي. هدوّر في كتالوج مشروعك على الشقق المتاحة في الشيخ زايد، والسعر والتشطيب من الكتالوج نفسه.",
      "aqar.preview.source": "مصدر: كتالوج مشروعك",
      "aqar.preview.lead": "Lead جاهز للمتابعة: نوع العقار · المنطقة · الميزانية · مصدر المحادثة",
      "aqar.preview.collapse": "اقفل المعاينة",
      "aqar.preview.expand": "افتح المعاينة",
      "aqar.intent.greetingAck": "أهلاً بيك! 👋",
      "aqar.intent.correctionEdit": "حاضر، تحب تعدّل إيه؟",
      "aqar.intent.offTopic": "أنا مساعد عقاري، أقدر أساعدك تلاقي العقار المناسب.",
      "aqar.intent.handoffOffer": "حاضر، هطلب من مسؤول يتواصل معاك.",
      "aqar.intent.repeatParaphrase": "خليني أسأل بطريقة تانية:",
      "aqar.intent.skipOption": "تخطى",
      "aqar.intent.handoffEscalation": "شكل الإجابة مش واضحة. تحب أكلم لك مسؤول يكمل معاك؟",
      "aqar.cap1": "مساعد بالمصري يفهم العميل",
      "aqar.cap1sub": "بيفهم الميزانية والمنطقة ونوع العقار",
      "aqar.cap2": "تأهيل Lead وتلخيصه لفريق المبيعات",
      "aqar.cap2sub": "تصنيف Hot و Warm و Cold للمتابعة",
      "aqar.cap3": "إجابة من كتالوجك مع ذكر المصدر",
      "aqar.cap3sub": "السؤال خارج الكتالوج ليه رد تراجع واضح",
      "aqar.cap4": "موقعك وواتساب وتيليجرام",
      "aqar.cap4sub": "كلها في نفس سياق واحد",
      "aqar.rail.question": "سؤال العميل",
      "aqar.rail.qualify": "تأهيل من بياناتك",
      "aqar.rail.handoff": "تسليم لفريق المبيعات",
      "aqar.journey.kicker": "آلية واضحة من أول سؤال",
      "aqar.journey.title": "من أول سؤال لحد السيلز.",
      "aqar.journey.sub": "تلات خطوات بتخلّي فريقك يستقبل Leads مؤهلة جاهزة للمتابعة.",
      "aqar.journey.step1": "الاستفسار",
      "aqar.journey.step1body": "رد فوري على كل استفسار جديد من موقعك أو القناة، بالمصري.",
      "aqar.journey.step2": "التأهيل",
      "aqar.journey.step2body": "أسئلة عن الميزانية والمنطقة والغرض من كتالوج بياناتك مع مصدر المعلومة.",
      "aqar.journey.step3": "التسليم",
      "aqar.journey.step3body": "Lead مؤهل بملخص جاهز يوصل لفريق المبيعات.",
      "aqar.grounded.kicker": "الإجابات مبنية على بياناتك",
      "aqar.grounded.title": "كل إجابة ليها مصدر",
      "aqar.grounded.sub": "الردود على الوحدات والأسعار من كتالوجك المعتمد مع توضيح المصدر، والسؤال خارج الكتالوج يتحول لرد تراجع بدل اختراع إجابة.",
      "aqar.grounded.source1": "مصدر: كتالوج الوحدات",
      "aqar.grounded.card1": "الأسعار والتوفر",
      "aqar.grounded.card1body": "الرد على أسعار الوحدات والتوفر من كتالوجك المعتمد، مع إشارة للمصدر.",
      "aqar.grounded.source2": "مصدر: ملفات المشروع",
      "aqar.grounded.card2": "خطط الدفع والتقسيط",
      "aqar.grounded.card2body": "تفاصيل خطط الدفع والتقسيط من ملفات مشروعك المعتمدة.",
      "aqar.lead.kicker": "المُخرَج اللي فريقك بيستلم",
      "aqar.lead.title": "ملخص الـ Lead ولوحة المدير",
      "aqar.lead.sub": "Hot / Warm / Cold = أولوية متابعة داخلية، مش ضمان بيع.",
      "aqar.lead.card1": "ملخص جاهز للسيلز",
      "aqar.lead.b1": "الميزانية والمنطقة والغرض من الشراء",
      "aqar.lead.b2": "رقم التواصل ومصدر الاستفسار",
      "aqar.lead.b3": "إجابات العميل وسياق المحادثة المطلوب للمتابعة",
      "aqar.lead.card2": "لوحة المدير",
      "aqar.lead.b4": "مصدر الاستفسار وحالة التأهيل",
      "aqar.lead.b5": "مسؤول المتابعة ونتيجة المتابعة",
      "aqar.lead.b6": "الردود والمصادر المستخدمة أثناء المحادثة",
      "aqar.lead.note": "التصنيف أداة لترتيب المتابعة، مش ضمان بيع. فريقك هو صاحب قرار التواصل والمعاينة والإغلاق.",
      "aqar.demo.kicker": "شوفها شغالة",
      "aqar.demo.title": "معاينة حية للمحادثة",
      "aqar.demo.sub": "افتح المحادثة التجريبية وجرّبها زي ما عميلك هيجرّبها.",
      "aqar.demo.cta": "شوف نموذج المحادثة التجريبية",
      "aqar.demo.caption": "المساعد بيرد على عملائك بالمصري — ده المقصود. الصفحة ممكن تكون بالإنجليزي، أما هو فبيكلم عميلك بالطريقة اللي بيتكلم بيها.",
      "aqar.platform.kicker": "المنصة ورا المساعد",
      "aqar.platform.title": "YS Aqar مش رد آلي — ده منتج مبني على منصة كاملة بتتوسع معاك.",
      "aqar.platform.card1": "استيراد الكتالوج بثلاث صيغ",
      "aqar.platform.card1body": "Excel و CSV و PDF. كشف تلقائي لأعمدة الكتالوج بالعربي والإنجليزي في Excel و CSV، و PDF بيتستورد كملف نص.",
      "aqar.platform.card2": "تذكير تلقائي بالمتابعة",
      "aqar.platform.card2body": "مهام متابعة تتجدول لفريقك فما يتابعش حد.",
      "aqar.platform.card3": "تحليلات المحادثات",
      "aqar.platform.card3body": "الأرقام اللي بتهمك عن المحادثات والـLeads.",
      "aqar.platform.card4": "قنوات متعددة",
      "aqar.platform.card4body": "موقعك وواتساب وتيليجرام في نفس السياق.",
      "aqar.limits.kicker": "حدود صادقة وتكاليف خارجية",
      "aqar.limits.title": "اللي YS Aqar مش بيعمله",
      "aqar.limits.item1": "الفريق يُغلق الصفقة — YS Aqar يؤهل ويسلّم، فريقك يبيع.",
      "aqar.limits.item2": "الذكاء الاصطناعي قد يخطئ — الإجابات من بياناتك مع تراجع للمناطق غير المغطاة.",
      "aqar.limits.item3": "تكاليف واتساب/ميتا — رسوم Meta على حساب العميل، بموافقة مسبقة.",
      "aqar.limits.item4": "لا ضمان للمبيعات — التصنيف أداة ترتيب، مش ضمان بيع.",
      "aqar.faq.kicker": "قبل ما تبدأ",
      "aqar.faq.title": "الأسئلة الشائعة",
      "aqar.faq.q1": "هل YS Aqar يستبدل فريق المبيعات؟",
      "aqar.faq.a1": "لا. YS Aqar يرد فورًا، يؤهل، ويسلّم Lead منظم لفريقك. فريقك يبقى صاحب قرار التواصل والمعاينة والإغلاق.",
      "aqar.faq.q2": "هل الإجابات عن الأسعار والوحدات مضمونة؟",
      "aqar.faq.a2": "الردود من كتالوجك المعتمد مع ذكر المصدر. الأسئلة خارج الكتالوج تتحول لرد تراجع (fallback) ولا تُخترع إجابة.",
      "aqar.faq.q3": "كم تكلفة واتساب؟",
      "aqar.faq.a3": "رسوم Meta/WhatsApp على حساب العميل، بموافقة مسبقة. نحن لا نمول ولا ندير رسوم القنوات الخارجية.",
      "aqar.faq.q4": "ماذا نقيس في التجربة؟",
      "aqar.faq.a4": "زمن أول رد، اكتمال البيانات، Leads المقبولة من السيلز، المتابعة الفعلية، وردود غير مدعومة بالكتالوج.",
      "aqar.faq.q5": "إيه الملفات اللي بنقدر نستورد منها الكتالوج؟",
      "aqar.faq.a5": "Excel و CSV و PDF. في Excel و CSV بنكشف أعمدة الكتالوج بالعربي والإنجليزي تلقائيًا، و PDF بنستورده كملف نص.",
      "aqar.cta.kicker": "خلّي المساعد يتكلم بلغة شغلك",
      "aqar.cta.title": "اطلب تجربة على شغل شركتك",
      "aqar.cta.body": "اكتب بيانات بسيطة، ونحوّلها لرسالة واتساب جاهزة ترسلها أنت بنفسك. نراجع مجالك واحتياجك ونحدد الخطوة المناسبة.",
      "aqar.cta.email": "أو راسلنا بالإيميل:",
      "aqar.footer.tagline": "منتج من YS-Software",
      "aqar.footer.parent": "YS Dalil — المنصة الأم",
    },
    en: {
      "accessibility.skip": "Skip to main content",
      "brand.homeLabel": "YS Dalil - Home",
      "brand.logoAlt": "YS Dalil logo",
      "brand.heroLogoAlt": "YS Dalil geometric symbol",
      "brand.tagline": "Intelligent Business Platform",
      "nav.mainLabel": "Main navigation",
      "nav.home": "Home",
      "nav.platform": "Platform",
      "nav.solutions": "Solutions",
      "nav.about": "About YS Dalil",
      "nav.faq": "FAQs",
      "nav.login": "Login",
      "nav.cta": "Get started",
      "nav.menuLabel": "Open navigation menu",
      "nav.closeMenuLabel": "Close navigation menu",
      "language.label": "التبديل إلى العربية",
      "language.switch": "عربي",
      "hero.badge": "The next generation of business management",
      "hero.titleTop": "Your business.",
      "hero.titleAccent": "Smarter by design.",
      "hero.body": "YS Dalil brings AI, customer conversations, and sales coordination into one platform that understands your industry, answers from your data, and grows with your business.",
      "hero.primary": "Explore the platform",
      "hero.secondary": "Request a demo for your business",
      "hero.featuresLabel": "Platform capabilities",
      "hero.feature1": "Intelligence from your data",
      "hero.feature1Sub": "Answers grounded in your catalogue and its sources",
      "hero.feature2": "Enterprise-grade security",
      "hero.feature2Sub": "Tenant isolation and encrypted provider keys",
      "hero.feature3": "Multi-channel",
      "hero.feature3Sub": "Web, WhatsApp, and Telegram for each setup",
      "hero.feature4": "Ready to expand",
      "hero.feature4Sub": "One architecture for industries and products",
      "hero.scroll": "Scroll to discover",
      "platform.kicker": "One platform, a stronger foundation",
      "platform.title": "Every conversation builds the full customer picture",
      "platform.sub": "YS Dalil connects data, conversations, qualification, and handoff in one journey. Your team sees the full context without piecing details together across channels.",
      "platform.card1": "Understands your industry and customers",
      "platform.card1Body": "Each company gets its own templates, questions, and catalogue. Answers come from approved data, with a clear fallback when information is missing.",
      "platform.card2": "Organizes the customer journey",
      "platform.card2Body": "From the first message to qualification and sales handoff, every step stays in one context with a clear purpose.",
      "platform.card3": "Expands on the same foundation",
      "platform.card3Body": "The multi-tenant, template-based architecture supports new industries and specialized products without rebuilding the platform.",
      "solutions.kicker": "Solutions shaped for each industry",
      "solutions.title": "Specialized products on one foundation",
      "solutions.sub": "We prove the experience in one industry, then expand to new sectors with the same technical and operational discipline.",
      "solutions.available": "Available now for real estate",
      "solutions.aqarTagline": "— from the first question to sales.",
      "solutions.aqarBody": "An Egyptian-Arabic real-estate assistant that answers from your unit catalogue, understands budget, location, and property type, and prepares a qualified lead summary for your sales team.",
      "solutions.aqarLink": "Discover YS Aqar",
      "solutions.point1": "Answers grounded in unit data and its sources.",
      "solutions.point2": "Qualification by purpose, budget, and location.",
      "solutions.point3": "An organized summary that helps your team follow up.",
      "future.title": "Industries coming next",
      "future.body": "The architecture supports them today. Commercial activation follows proven pilots with real customers.",
      "future.label": "Future industries not commercially active",
      "future.clinics": "Clinics",
      "future.restaurants": "Restaurants",
      "future.beauty": "Beauty and spas",
      "future.education": "Education",
      "future.gym": "Fitness",
      "how.kicker": "A clear journey from day one",
      "how.title": "From your data to an organized lead",
      "how.step1": "Prepare your data",
      "how.step1Body": "We review your catalogue, recurring questions, and the way your team receives and hands off customers.",
      "how.step2": "Shape your experience",
      "how.step2Body": "We configure your brand, industry template, channels, and the rules for answers, qualification, and handoff.",
      "how.step3": "Follow up with full context",
      "how.step3Body": "The assistant responds and qualifies. Your team receives the name, contact details, need, and conversation source in one clear summary.",
      "about.kicker": "Engineering you can build on",
      "about.title": "Strong technology inside, a simple experience outside",
      "about.sub": "Each product has its own identity and interface. Data protection, grounded answers, and operating rules stay consistent across every industry.",
      "about.item1": "Independent company workspaces",
      "about.item1Body": "Each tenant has isolated settings, catalogue, provider keys, and channels.",
      "about.item2": "Answers with sources",
      "about.item2Body": "Responses rely on your data. Questions outside that data receive a clear fallback instead of an invented answer.",
      "about.item3": "Protected outbound connections",
      "about.item3Body": "Service URLs are validated, private networks are blocked, and validation is bound to the actual connection.",
      "about.item4": "Controlled operation under load",
      "about.item4Body": "Rate limits are shared across running instances, with separate limits for every company and provider.",
      "faq.kicker": "Before you start",
      "faq.title": "Frequently asked questions",
      "faq.q1": "What is the relationship between YS Dalil and YS Aqar?",
      "faq.a1": "YS Dalil is the parent platform built by YS-Software. It brings together different products for different kinds of businesses, starting with YS Aqar, its specialized real-estate product.",
      "faq.q2": "Do I need to replace my systems or hire a technical team?",
      "faq.a2": "We set up the tenant, catalogue, channel, and handoff with you. Your website can use a landing page or an embed widget after its allowed origins are configured.",
      "faq.q3": "Are all industries available now?",
      "faq.a3": "Real estate is the current commercial starting point. The remaining templates are activated only after their experience is complete and clearly presented.",
      "faq.q4": "Do you store the form data?",
      "faq.a4": "No. The form builds a WhatsApp message on your device and sends nothing to our server. Review the message, then send it from WhatsApp.",
      "faq.q5": "How does the AI reply to my customers?",
      "faq.a5": "Replies come from your own content and product data on the platform, so every answer stays specific to your industry, grounded in your catalogue and its sources.",
      "faq.q6": "Which channels can I reach my customers on?",
      "faq.a6": "A landing page or embed widget on your site, plus WhatsApp and Telegram. All of them run through the platform, so your customer conversations stay in one place.",
      "faq.q7": "Is my data and my customers' data safe?",
      "faq.a7": "Every business gets an isolated environment with encrypted provider keys, so your company's data stays separate from every other platform.",
      "faq.q8": "What happens after I request a trial?",
      "faq.a8": "You send us a short WhatsApp message with your details. We review your industry and needs, then agree with you on the next step to try the platform on your own business.",
      "contact.kicker": "Let the platform speak your business language",
      "contact.title": "Request a demo for your business",
      "contact.body": "Share a few details and we will turn them into a WhatsApp message for you to send. We will review your industry and needs, then agree on the right next step.",
      "contact.email": "Or email us:",
      "form.vertical": "Real estate",
      "form.name": "Name",
      "form.namePlaceholder": "Example: Ahmed",
      "form.company": "Company",
      "form.companyPlaceholder": "Example: Nile Real Estate",
      "form.inquiries": "Approximate monthly inquiries",
      "form.inquiriesPlaceholder": "Example: 50",
      "form.submit": "Prepare my WhatsApp message",
      "form.note": "We do not store this data or send it to our server. You will review the message in WhatsApp before sending it.",
      "form.direct": "Or open WhatsApp directly:",
      "form.directLink": "Request a business demo",
      "footer.tagline": "An independent platform from YS-Software",
      "footer.social": "Follow YS-Software on TikTok",
      "aqar.brand.descriptor": "Real Estate Intelligence",
      "aqar.brand.parent": "A product by YS Dalil",
      "aqar.brand.parentAlt": "YS Dalil logo",
      "aqar.nav.how": "How it works",
      "aqar.nav.features": "Features",
      "aqar.nav.demo": "Live demo",
      "aqar.nav.faq": "FAQs",
      "aqar.nav.cta": "Request a demo",
      "aqar.hero.badge": "AI-Powered Real Estate Assistant",
      "aqar.hero.title": "Smarter real estate. Better decisions.",
      "aqar.hero.sub": "YS Aqar replies to your customers in Egyptian Arabic from your unit catalogue, understands budget and location, and hands your team a qualified lead summary.",
      "aqar.hero.ctaPrimary": "Request a demo",
      "aqar.hero.ctaSecondary": "See the sample conversation",
      "aqar.preview.label": "Illustrative preview",
      "aqar.preview.title": "YS Aqar assistant",
      "aqar.preview.subtitle": "From the first question to sales.",
      "aqar.preview.client": "Looking for an apartment in Sheikh Zayed within a reasonable budget — what is available?",
      "aqar.preview.assistant": "Great! What is the purpose of the purchase — residential, investment, commercial, or rent?",
      "aqar.preview.client2": "Residential.",
      "aqar.preview.assistant2": "Got it. I will look through your project catalogue for the available apartments in Sheikh Zayed; the price and finishing come from that catalogue.",
      "aqar.preview.source": "Source: your catalogue",
      "aqar.preview.lead": "Lead ready for follow-up: property type · location · budget · conversation source",
      "aqar.preview.collapse": "Collapse the preview",
      "aqar.preview.expand": "Expand the preview",
      "aqar.intent.greetingAck": "Welcome! 👋",
      "aqar.intent.correctionEdit": "Sure, what would you like to edit?",
      "aqar.intent.offTopic": "I'm a real-estate assistant, and I can help you find the right property.",
      "aqar.intent.handoffOffer": "Sure, I'll ask a team member to contact you.",
      "aqar.intent.repeatParaphrase": "Let me ask in a different way:",
      "aqar.intent.skipOption": "Skip",
      "aqar.intent.handoffEscalation": "The answer is still unclear. Would you like me to ask a team member to continue with you?",
      "aqar.cap1": "An Egyptian-Arabic assistant that understands buyers",
      "aqar.cap1sub": "Understands budget, location, and property type",
      "aqar.cap2": "Every lead qualified and summarised for sales",
      "aqar.cap2sub": "Hot, Warm, and Cold follow-up priority",
      "aqar.cap3": "Answers from your catalogue, with the source",
      "aqar.cap3sub": "Questions outside the catalogue get a clear fallback",
      "aqar.cap4": "Your site, WhatsApp, and Telegram",
      "aqar.cap4sub": "All in one shared context",
      "aqar.rail.question": "Customer question",
      "aqar.rail.qualify": "Qualified from your data",
      "aqar.rail.handoff": "Handoff to sales",
      "aqar.journey.kicker": "A clear mechanism from the first question",
      "aqar.journey.title": "From the first question to sales.",
      "aqar.journey.sub": "Three steps that hand your team qualified leads ready to follow up.",
      "aqar.journey.step1": "The inquiry",
      "aqar.journey.step1body": "An instant reply to every new inquiry from your site or channel, in Egyptian Arabic.",
      "aqar.journey.step2": "Qualification",
      "aqar.journey.step2body": "Questions about budget, location, and purpose, answered from your catalogue with the source named.",
      "aqar.journey.step3": "Handoff",
      "aqar.journey.step3body": "A qualified lead with a summary your sales team can act on.",
      "aqar.grounded.kicker": "Answers grounded in your data",
      "aqar.grounded.title": "Every answer has a source",
      "aqar.grounded.sub": "Answers about units and prices come from your approved catalogue with the source named. Questions outside it get a clear fallback instead of an invented answer.",
      "aqar.grounded.source1": "Source: unit catalogue",
      "aqar.grounded.card1": "Prices and availability",
      "aqar.grounded.card1body": "Answers about unit prices and availability come from your approved catalogue, with the source attached.",
      "aqar.grounded.source2": "Source: project files",
      "aqar.grounded.card2": "Payment and instalment plans",
      "aqar.grounded.card2body": "Payment and instalment details come from your approved project files.",
      "aqar.lead.kicker": "What your team receives",
      "aqar.lead.title": "Lead summary and manager dashboard",
      "aqar.lead.sub": "Hot / Warm / Cold is an internal follow-up priority, not a sales guarantee.",
      "aqar.lead.card1": "A summary ready for sales",
      "aqar.lead.b1": "Budget, location, and purchase purpose",
      "aqar.lead.b2": "Contact number and inquiry source",
      "aqar.lead.b3": "The customer's answers and the conversation context to follow up on",
      "aqar.lead.card2": "Manager dashboard",
      "aqar.lead.b4": "Inquiry source and qualification status",
      "aqar.lead.b5": "Follow-up owner and follow-up result",
      "aqar.lead.b6": "The replies and sources used during the conversation",
      "aqar.lead.note": "The classification organises follow-up; it does not guarantee a sale. Your team decides the contact, the viewing, and the close.",
      "aqar.demo.kicker": "See it working",
      "aqar.demo.title": "A live look at the conversation",
      "aqar.demo.sub": "Open the sample conversation and try it the way your customer will.",
      "aqar.demo.cta": "Open the sample conversation",
      "aqar.demo.caption": "The assistant talks to your customers in Egyptian Arabic — by design. This page may be in English, but your customer is met in their own language.",
      "aqar.platform.kicker": "The platform behind the assistant",
      "aqar.platform.title": "YS Aqar is not an auto-reply. It runs on a complete platform that grows with you.",
      "aqar.platform.card1": "Import your catalogue in three formats",
      "aqar.platform.card1body": "Excel, CSV, and PDF. Automatic Arabic and English column detection for Excel and CSV; PDF catalogues are imported as text.",
      "aqar.platform.card2": "Scheduled follow-up reminders",
      "aqar.platform.card2body": "Follow-up tasks scheduled for your team, so nobody slips through.",
      "aqar.platform.card3": "Conversation analytics",
      "aqar.platform.card3body": "The numbers that matter about conversations and leads.",
      "aqar.platform.card4": "Multiple channels",
      "aqar.platform.card4body": "Your site, WhatsApp, and Telegram in one context.",
      "aqar.limits.kicker": "Honest limits and external costs",
      "aqar.limits.title": "What YS Aqar does not do",
      "aqar.limits.item1": "Your team closes the deal — YS Aqar qualifies and hands off; your team sells.",
      "aqar.limits.item2": "The AI can be wrong — answers come from your data with a fallback outside the covered scope.",
      "aqar.limits.item3": "WhatsApp and Meta costs — Meta's fees are billed to the client's account, with prior approval.",
      "aqar.limits.item4": "No sales guarantee — the classification organises follow-up, it does not guarantee a sale.",
      "aqar.faq.kicker": "Before you start",
      "aqar.faq.title": "Frequently asked questions",
      "aqar.faq.q1": "Does YS Aqar replace my sales team?",
      "aqar.faq.a1": "No. YS Aqar replies instantly, qualifies, and hands over an organised lead. Your team still owns the contact, the viewing, and the close.",
      "aqar.faq.q2": "Are answers about prices and units guaranteed?",
      "aqar.faq.a2": "Answers come from your approved catalogue with the source named. Questions outside it get a fallback instead of an invented answer.",
      "aqar.faq.q3": "What does WhatsApp cost?",
      "aqar.faq.a3": "Meta and WhatsApp fees are billed to the client's account with prior approval. We do not fund or manage external channel fees.",
      "aqar.faq.q4": "What do we measure during the pilot?",
      "aqar.faq.a4": "Time to first reply, data completeness, leads accepted by sales, actual follow-up, and replies not supported by the catalogue.",
      "aqar.faq.q5": "Which files can I import my catalogue from?",
      "aqar.faq.a5": "Excel, CSV, and PDF. Excel and CSV catalogues are mapped to your columns automatically in Arabic and English; PDF catalogues are imported as text.",
      "aqar.cta.kicker": "Let the assistant speak your business language",
      "aqar.cta.title": "Request a pilot for your business",
      "aqar.cta.body": "Share a few details and we turn them into a WhatsApp message for you to send. We review your market and needs and agree on the right next step.",
      "aqar.cta.email": "Or email us:",
      "aqar.footer.tagline": "A product by YS-Software",
      "aqar.footer.parent": "YS Dalil — the parent platform",
    },
  };

  var currentLanguage = "ar";
  var menuToggle;
  var navLinks;

  function readStoredLanguage() {
    try {
      var value = global.localStorage.getItem(STORAGE_KEY);
      return value === "ar" || value === "en" ? value : "ar";
    } catch (error) {
      return "ar";
    }
  }

  function storeLanguage(language) {
    try {
      global.localStorage.setItem(STORAGE_KEY, language);
    } catch (error) {
      /* Storage can be unavailable in private or embedded contexts. */
    }
  }

  function setMenu(open) {
    if (!menuToggle || !navLinks) return;
    menuToggle.setAttribute("aria-expanded", String(open));
    navLinks.classList.toggle("is-open", open);
    menuToggle.setAttribute("aria-label", translations[currentLanguage][open ? "nav.closeMenuLabel" : "nav.menuLabel"] || translations[currentLanguage]["nav.menuLabel"]);
  }

  function setLanguage(language) {
    if (language !== "ar" && language !== "en") return;
    currentLanguage = language;
    var dictionary = translations[language];
    var document = global.document;
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    var pageId = (document.documentElement.dataset && document.documentElement.dataset.page) || "platform";
    var page = pageMetadata[pageId] || pageMetadata.platform;
    document.title = page[language].title;
    var description = document.querySelector('meta[name="description"]');
    if (description) description.content = page[language].description;

    document.querySelectorAll("[data-i18n]").forEach(function (element) {
      var value = dictionary[element.dataset.i18n];
      if (typeof value === "string") element.textContent = value;
    });
    document.querySelectorAll("[data-i18n-attr]").forEach(function (element) {
      element.dataset.i18nAttr.split(",").forEach(function (binding) {
        var parts = binding.trim().split(":");
        var value = dictionary[parts[1]];
        if (parts[0] && typeof value === "string") element.setAttribute(parts[0], value);
      });
    });
    storeLanguage(language);
    document.querySelectorAll("[data-ys-form-error]").forEach(function (element) {
      element.textContent = "";
    });
    if (menuToggle && navLinks) setMenu(menuToggle.getAttribute("aria-expanded") === "true");
    if (typeof document.dispatchEvent === "function" && typeof CustomEvent === "function") {
      document.dispatchEvent(new CustomEvent("ys:languagechange", { detail: { language: language } }));
    }
  }

  function bind() {
    var document = global.document;
    if (!document) return;
    menuToggle = document.querySelector("#menu-toggle");
    navLinks = document.querySelector("#nav-links");
    var languageToggle = document.querySelector("#language-toggle");

    if (languageToggle) {
      languageToggle.addEventListener("click", function () {
        setLanguage(currentLanguage === "ar" ? "en" : "ar");
      });
    }
    if (menuToggle && navLinks) {
      menuToggle.addEventListener("click", function () {
        setMenu(menuToggle.getAttribute("aria-expanded") !== "true");
      });
      navLinks.querySelectorAll("a").forEach(function (link) {
        link.addEventListener("click", function () { setMenu(false); });
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
          setMenu(false);
          menuToggle.focus();
        }
      });
      document.addEventListener("click", function (event) {
        if (menuToggle.getAttribute("aria-expanded") !== "true") return;
        if (!navLinks.contains(event.target) && !menuToggle.contains(event.target)) setMenu(false);
      });
      global.addEventListener("resize", function () {
        if (global.innerWidth > 1024) setMenu(false);
      });
    }
    setLanguage(readStoredLanguage());
  }

  global.ysDalilSetLanguage = setLanguage;
  global.ysSiteTranslations = translations;
  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})(typeof window !== "undefined" ? window : globalThis);
