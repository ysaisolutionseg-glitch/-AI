import { describe, expect, it } from "vitest";
import { detectIntent } from "../lib/conversation/intents.js";

describe("lib/conversation/intents — detection", () => {
  it.each(["السلام عليكم", "مرحبا", "hi"])("detects %s as a greeting", (message) => {
    expect(detectIntent(message, { step: "name" }).type).toBe("GREETING");
  });

  it.each(["أهلاً", "مرحبًا", "أهلاً!", "صباح الخير"])(
    "detects %s as a greeting despite diacritics and punctuation",
    (message) => {
      expect(detectIntent(message, { step: "name" }).type).toBe("GREETING");
    },
  );

  it("does not treat greeting-like substrings of other words as greetings", () => {
    expect(detectIntent("اسلامي كان اسمي", { step: "name" }).type).toBe("NONE");
  });

  it.each(["خطأ", "عدلت"])("detects %s as a correction", (message) => {
    expect(detectIntent(message, { step: "summary" }).type).toBe("CORRECTION");
  });

  it.each(["اعملي موقع", "برمجة"])("detects %s as off-topic", (message) => {
    expect(detectIntent(message, { step: "location" }).type).toBe("OFF_TOPIC");
  });

  it("keeps a valid template option as NONE even when it matches the off-topic pattern", () => {
    expect(detectIntent("برمجة", { step: "subject" }, ["رياضيات", "برمجة"]).type).toBe("NONE");
  });

  it("detects an explicit request for a human", () => {
    expect(detectIntent("عايز أكلم مسؤول", { step: "budget" }).type).toBe("HANDOFF");
  });

  it.each(["Ahmed", "شقة", "معايا 3 مليون", "التجمع الخامس"])(
    "falls through to NONE for the normal answer %s",
    (message) => {
      expect(detectIntent(message, { step: "name" }).type).toBe("NONE");
    },
  );
});

// Real-estate buyers legitimately use words that used to be blocked on their
// own ("موقع" = compound location, "شرح" = payment plan, "اعملي" = installment
// calculation, "كود" = unit code). These must never be OFF_TOPIC, while the
// genuine website/programming/content-generation requests stay blocked.
describe("lib/conversation/intents — real-estate vs off-topic boundaries", () => {
  it.each([
    ["موقع الكمبوند فين بالظبط؟", "compound location question"],
    ["ممكن شرح نظام السداد؟", "payment-plan explanation request"],
    ["اعملي حسبة الأقساط على 8 سنين", "installment calculation request"],
    ["كود الوحدة كام؟", "unit code question"],
    ["عايز موقع المشروع فين؟", "project location with a request verb"],
    ["موقع الوحدة فين؟", "unit location question"],
  ])("does not flag the real-estate use in %s (%s) as off-topic", (message) => {
    expect(detectIntent(message, { step: "budget" }).type).toBe("NONE");
  });

  it.each([
    "اعملي لي موقع",
    "اعملي موقع الكتروني",
    "برمجة تطبيق",
    "اكتبلي كود",
    "كود برمجي بايثون",
    "صمم لي شعار",
    "نكتة",
    "اكتبلي قصة",
    "ويب سايت لشركتي",
  ])("still treats the genuine off-topic request %s as OFF_TOPIC", (message) => {
    expect(detectIntent(message, { step: "name" }).type).toBe("OFF_TOPIC");
  });

  it.each([
    "عايز حد يكلمني ضروري",
    "احجزلي معاينة بكرة",
    "ممكن رقمكم؟",
    "اتصل بيا",
    "كلمني",
    "عايز معاينة للفيلا",
    "ممكن رقم المبيعات؟",
  ])("detects the Egyptian buyer handoff request %s", (message) => {
    expect(detectIntent(message, { step: "budget" }).type).toBe("HANDOFF");
  });

  it.each(["شقة", "معايا 3 مليون", "التجمع الخامس", "اسمي أحمد"])(
    "does not flag the ordinary answer %s as a handoff",
    (message) => {
      expect(detectIntent(message, { step: "budget" }).type).toBe("NONE");
    },
  );
});
