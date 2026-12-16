/* YS Dalil — bilingual platform experience and accessible navigation. */
(function (global) {
  "use strict";

  // The page ships with class="no-js" so the CSS hover/focus fallback can reach
  // the nav without scripts; once this file runs, the script-driven menu owns it.
  if (global.document && global.document.body) {
    global.document.body.classList.remove("no-js");
  }

  var STORAGE_KEY = "ys-dalil-language";
  var metadata = {
    ar: {
      title: "YS Dalil — منصة ذكية لإدارة تواصل عملائك ومبيعاتك",
      description: "YS Dalil — منصة ذكية من YS-Software تجمع تواصل العملاء والذكاء الاصطناعي وتنظيم المبيعات، بردود مرتبطة ببيانات شركتك وبنية قابلة للتوسع.",
    },
    en: {
      title: "YS Dalil — Intelligent Business Platform",
      description: "YS Dalil is an intelligent platform from YS-Software that brings AI, customer conversations, and sales coordination into one extensible system grounded in your business data.",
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
    document.title = metadata[language].title;
    var description = document.querySelector('meta[name="description"]');
    if (description) description.content = metadata[language].description;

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
  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})(typeof window !== "undefined" ? window : globalThis);
