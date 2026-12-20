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
