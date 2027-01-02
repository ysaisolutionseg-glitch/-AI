// Live-conversation defect regression (the /aqar/ demo chat, Jan 2027).
// The customer's exact transcript exposed 13 defects; these tests pin the
// deterministic fixes that must hold even when the LLM path degrades to the
// rule engine:
//   D1  "اهلا" at the intro invented a property type (fuzzy "اهلا"→"فيلا")
//   D2  "انا يحي وانت" stored the name as "يحي وانت"
//   D3  "ايه المتوفر عندكم" was ignored / escalated instead of answered
//   D4  "زايد" as the location answer was dropped
//   D5  "مليون تحب تاخد تقاسيب شقه الي عايزها" lost the budget and ignored
//       the installment question
//   D6  the same greeting line repeated every turn
//   D7  availability questions never reach the knowledge layer

import { describe, expect, it } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { detectIntent } from "../lib/conversation/intents.js";
import { hasKnowledgeIntent } from "../lib/knowledge/answer.js";
import { buildGuardrailSystemPrompt } from "../lib/llm/guardrails.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";
import { getTemplate } from "../lib/templates/index.js";

const intro = () => ({ step: "intro", data: {}, extractedData: {} });

describe("live transcript — deterministic engine defects", () => {
  it("D1 — 'اهلا' at the intro never captures a property type", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "اهلا", state: intro() });
    expect(result.state.step).toBe("name");
    expect(result.state.data).toEqual({});
    expect(result.reply).not.toContain("سجلت طلبك");
  });

  it("D1 — greeting words are never matched to template options by fuzzy distance", () => {
    // Direct lock on the root cause: "اهلا" sits 2 edits away from "فيلا",
    // so the choice extractor must reject greeting/ack words outright. A
    // failed choice step records an explicit null (engine convention) — the
    // point is that no option VALUE is ever captured.
    const engine = createConversationEngine();
    const state = { step: "propertyType", data: { name: "يحي" }, extractedData: { name: "يحي" } };
    for (const word of ["اهلا", "أهلاً", "مرحبا", "تمام", "ايوه", "ماشي"]) {
      const result = engine.process({ message: word, state });
      expect(result.extracted.propertyType, word).toBeFalsy();
    }
  });

  it("D2 — 'انا يحي وانت' captures the name without the trailing words", async () => {
    const engine = createConversationEngine();
    const first = await engine.process({ message: "اهلا", state: intro() });
    const result = await engine.process({ message: "انا يحي وانت", state: first.state });
    expect(result.extracted.name).toBe("يحي");
    expect(result.state.step).toBe("propertyType");
  });

  it("D2 — name candidates that are actually questions never become the name", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "ايه المتوفر عندكم",
      state: { step: "name", data: {}, extractedData: {} },
    });
    expect(result.extracted.name).toBeUndefined();
  });

  it("D3 — an availability question at a qualification step is acknowledged and re-asked, never stored or escalated", async () => {
    const engine = createConversationEngine();
    const state = {
      step: "propertyType",
      data: { name: "يحي" },
      extractedData: { name: "يحي" },
    };
    const result = await engine.process({ message: "ايه المتوفر عندكم", state });
    expect(result.state.step).toBe("propertyType");
    expect(result.extracted).toEqual({ name: "يحي" });
    // Not treated as a failed answer: no retry escalation, no handoff offer.
    expect(result.reply).not.toContain("مش واضحة");
    expect(result.reply).not.toContain("مسؤول");
    expect(Number(result.state.retryCount || 0)).toBe(0);
  });

  it("D3 — the availability acknowledgement is honest (no invented units or prices)", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "ايه المتوفر عندكم؟",
      state: { step: "budget", data: { name: "يحي" }, extractedData: { name: "يحي" } },
    });
    expect(result.reply).toContain("شوية تفاصيل");
    // The acknowledgement sentence itself names no prices, units or numbers
    // (the appended re-ask may quote the template's own budget examples).
    expect(result.reply.split(".")[0]).not.toMatch(/\d/);
  });

  it("D3 — detectIntent classifies availability questions outside the intro", () => {
    expect(detectIntent("ايه المتوفر عندكم", { step: "propertyType" }).type).toBe("DISCOVERY");
    expect(detectIntent("عندكم فيلا بحديقة؟", { step: "propertyType" }).type).toBe("DISCOVERY");
    // The intro keeps its question flow (pinned behaviour: greeting, no capture).
    expect(detectIntent("ايه المتوفر عندكم", { step: "intro" }).type).toBe("NONE");
  });

  it("D4 — 'زايد' as the location answer is accepted, not dropped", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "زايد",
      state: {
        step: "location",
        data: { name: "يحي", propertyType: "شقة" },
        extractedData: { name: "يحي", propertyType: "شقة" },
      },
    });
    expect(result.state.step).toBe("phone");
    expect(result.extracted.location).toBeTruthy();
  });

  it("D5 — the budget+installment message captures the budget and acknowledges the installment question", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "مليون تحب تاخد تقاسيب شقه الي عايزها",
      state: {
        step: "budget",
        data: { name: "يحي", propertyType: "شقة", purpose: "سكني" },
        extractedData: { name: "يحي", propertyType: "شقة", purpose: "سكني" },
      },
    });
    expect(result.extracted.budget).toMatchObject({ ready: true, amount: 1_000_000 });
    expect(result.state.step).toBe("location");
    expect(result.reply).toContain("التقسيط");
    expect(result.reply).toContain("فريق المبيعات");
  });

  it("D6 — a repeated greeting rotates the greeting line instead of repeating it", async () => {
    const engine = createConversationEngine();
    const first = await engine.process({ message: "اهلا", state: intro() });
    const second = await engine.process({ message: "اهلا", state: first.state });
    expect(second.state.step).toBe("name");
    expect(second.reply).not.toBe(first.reply);
  });
});

describe("D7 — availability questions reach the knowledge layer", () => {
  it("treats 'ايه المتوفر عندكم' as a catalogue question", () => {
    expect(hasKnowledgeIntent("ايه المتوفر عندكم")).toBe(true);
    expect(hasKnowledgeIntent("ايه المتوفر عندكم؟")).toBe(true);
    expect(hasKnowledgeIntent("عندكم إيه؟")).toBe(true);
  });

  it("never treats qualification answers or names as catalogue questions", () => {
    expect(hasKnowledgeIntent("اسمي أحمد")).toBe(false);
    expect(hasKnowledgeIntent("بكام")).toBe(false);
    expect(hasKnowledgeIntent("كاميليا")).toBe(false);
    expect(hasKnowledgeIntent("سكني")).toBe(false);
    expect(hasKnowledgeIntent("شقة")).toBe(false);
  });
});

describe("live transcript — guardrail prompt contract", () => {
  const prompt = buildGuardrailSystemPrompt({ companyName: "YS Aqar", contextBlock: "" });

  it("gates isComplete behind an explicit summary confirmation", () => {
    expect(prompt).toContain("بعد ما تعرض الملخص");
    expect(prompt).toContain("ممنوع تظبطها true قبل ما تعرض الملخص");
  });

  it("forbids repeated self-introductions", () => {
    expect(prompt).toContain("متقدمش نفسك تاني");
  });

  it("requires one consistent addressing style per conversation", () => {
    expect(prompt).toContain("بأسلوب واحد ثابت");
  });

  it("requires acknowledging the customer's last input before the next question", () => {
    expect(prompt).toContain("قبل كل سؤال جديد، أكد");
  });

  it("tells the model how to answer availability questions without inventing stock", () => {
    expect(prompt).toContain("سؤال عن المتوفر");
  });
});

describe("live transcript — fallback prompt brand", () => {
  it("introduces the real-estate assistant as YS Aqar, never as the vendor brand", () => {
    const realestatePrompt = buildSystemPrompt(getTemplate("realestate"));
    expect(realestatePrompt).toContain("YS Aqar");
    expect(realestatePrompt).not.toContain("YS AI Solutions");
  });
});
