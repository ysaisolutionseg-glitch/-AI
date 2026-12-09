// Arabic landing copy per industry template. `{name}` in a headline is
// replaced with the tenant name by getLandingCopy(). Unknown template ids
// fall back to the realestate entry.

export const LANDING_COPY = {
  realestate: {
    headline: "ابحث عن عقارك مع {name}",
    subheadline: "اسأل عن الوحدات المتاحة، وسجّل طلبك في أقل من دقيقة.",
    features: [
      "شقق وفلل بأسعار واضحة",
      "مقارنة بين الوحدات حسب السعر والموقع",
      "فريق بيع هيتواصل معاك لتأكيد التفاصيل",
    ],
  },
  clinic: {
    headline: "احجز موعدك في {name}",
    subheadline: "اسأل عن التخصص والميعاد المناسب، والفريق هيأكد معاك.",
    features: ["أسنان جلدية باطنة وأطفال", "ميعاد يناسب جدولك", "أقرب فرع ليك"],
  },
  restaurant: {
    headline: "احجز ترابيزتك في {name}",
    subheadline: "اختار الأكل والمناسبة والميعاد، والطلب بيتأكد فورًا.",
    features: ["مطابخ مصرية وشرقية وإيطالية", "حجز للعائلات والمناسبات", "فرع قريب منك"],
  },
  beauty: {
    headline: "احجز خدمتك في {name}",
    subheadline: "قولنا الخدمة اللي محتاجها والميعاد، وننسقلك الموعد.",
    features: ["شعر بشرة مكياج وأظافر", "ميعاد يناسب وقتك", "أقرب فرع ليك"],
  },
  education: {
    headline: "ابدأ تعلّمك مع {name}",
    subheadline: "اختار المادة والمستوى، والفريق هيجهزلك الموعد.",
    features: [
      "رياضيات لغة علوم وبرمجة",
      "مستويات من المبتدئ للمتقدم",
      "حصة أونلاين أو في أقرب فرع",
    ],
  },
  gym: {
    headline: "اشترك في {name}",
    subheadline: "حدد هدفك ومستواك، والفريق هيجهزلك خطة البداية.",
    features: ["عضلات تنشيف ولياقة وتغذية", "متابعة حسب مستواك", "فرع قريب منك"],
  },
};

const FALLBACK_TEMPLATE_ID = "realestate";

/**
 * Resolve the landing copy for a tenant template.
 *
 * @param {string} templateId
 * @param {string} tenantName
 * @returns {{ headline: string, subheadline: string, features: string[] }}
 */
export function getLandingCopy(templateId, tenantName) {
  const entry = LANDING_COPY[templateId] || LANDING_COPY[FALLBACK_TEMPLATE_ID];
  const name = String(tenantName ?? "");
  return {
    headline: entry.headline.replaceAll("{name}", name),
    subheadline: entry.subheadline,
    features: [...entry.features],
  };
}
