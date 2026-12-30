import { describe, it, expect } from "vitest";
import { TEMPLATES, getTemplate, listTemplateIds } from "../lib/templates/index.js";

describe("lib/templates — registry", () => {
  it("registers all six industry templates", () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual([
      "beauty",
      "clinic",
      "education",
      "gym",
      "realestate",
      "restaurant",
    ]);
  });

  it("exposes the real-estate template as the default (golden) template", () => {
    expect(getTemplate("realestate")).toBeTruthy();
    expect(listTemplateIds()).toContain("realestate");
  });

  it("returns null for unknown template ids", () => {
    expect(getTemplate("does-not-exist")).toBeNull();
  });

  it("gives every template a greeting and question script", () => {
    for (const template of Object.values(TEMPLATES)) {
      expect(template.greeting).toBeTruthy();
      expect(Array.isArray(template.steps)).toBe(true);
      expect(template.steps.length).toBeGreaterThan(0);
    }
  });
});

// The real-estate product is YS Aqar (YS Dalil is the platform above it); its
// copy must stay professional for buyers spending millions of EGP — no casual
// slang ("يا بطل", "أهلاً وسهلين", "سوا كويس"), no typos, correct grammar.
describe("lib/templates — YS Aqar (real estate) copy contract", () => {
  const realestate = getTemplate("realestate");
  const stepByKey = (key) => realestate.steps.find((step) => step.key === key);

  it("brands every real-estate greeting as YS Aqar, never YS AI Solutions", () => {
    for (const greeting of [realestate.greeting, ...realestate.greetings]) {
      expect(greeting).toContain("YS Aqar");
      expect(greeting).not.toContain("YS AI Solutions");
      expect(greeting).not.toContain("يا بطل");
      expect(greeting).not.toContain("أهلاً وسهلين");
    }
  });

  it("keeps the real-estate assistant identity in the golden greeting", () => {
    expect(realestate.greetings[0]).toContain("المساعد العقاري");
    expect(realestate.greeting).toBe(realestate.greetings[0]);
  });

  it("keeps casual slang out of every real-estate string", () => {
    const strings = [
      realestate.greeting,
      ...realestate.greetings,
      ...realestate.steps.map((step) => step.question),
      realestate.closeReply,
      realestate.doneReply,
    ];
    for (const value of strings) {
      expect(value).not.toContain("يا بطل");
      expect(value).not.toContain("سوا كويس");
      expect(value).not.toContain("نخّص");
      expect(value).not.toContain("قدّامك");
    }
  });

  it("uses the polished phone, email and done copy", () => {
    expect(stepByKey("phone").question).toContain(
      "ممكن رقم موبايلك عشان فريق المبيعات يتواصل معاك؟",
    );
    expect(stepByKey("phone").question).not.toContain("مطلوب إجبارياً");
    expect(stepByKey("email").question).toBe(
      "آخر خطوة اختيارية! 📧 تحب تبعتلنا إيميل نوصّلك عليه تفاصيل الوحدات المناسبة؟",
    );
    expect(realestate.doneReply).toBe(
      "تم تسجيل طلبك بنجاح ✅ فريق المبيعات هيتواصل معاك في أقرب وقت.",
    );
  });

  it("offers sensible per-step quick replies", () => {
    expect(stepByKey("propertyType").quickReplies).toEqual([
      "شقة",
      "فيلا",
      "دوبلكس",
      "تاون هاوس",
      "تجاري/إداري",
    ]);
    expect(stepByKey("purpose").quickReplies).toEqual(["سكني", "استثماري", "تجاري", "إيجار"]);
    expect(stepByKey("budget").quickReplies).toEqual([
      "أقل من 3 مليون",
      "من 3 لـ 6 مليون",
      "من 6 لـ 10 مليون",
      "أكتر من 10 مليون",
      "تخطى",
    ]);
    expect(stepByKey("location").quickReplies).toEqual([
      "التجمع الخامس",
      "الشيخ زايد",
      "العاصمة الإدارية",
      "أكتوبر",
      "الساحل الشمالي",
    ]);
    expect(stepByKey("email").quickReplies).toEqual(["تخطى"]);
  });

  it("keeps the other industry templates on their own branding", () => {
    for (const templateId of ["clinic", "restaurant", "beauty", "education", "gym"]) {
      expect(getTemplate(templateId).greeting).toContain("YS AI Solutions");
    }
  });
});
