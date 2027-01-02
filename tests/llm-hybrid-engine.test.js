import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { shouldUseLLM, getRuleBasedResponse, getLLMResponse, hybridProcess, buildLLMSystemPrompt, extractDataWithLLM, summarizeWithLLM } from "../lib/llm/hybrid-engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { resetLLMProviders } from "../lib/llm/index.js";
import { clearProviders, registerProvider, setFallbackChain } from "../lib/llm/registry.js";
import { LLMProviderInterface } from "../lib/llm/provider-interface.js";

const template = getTemplate("realestate");

class MockLLMProvider extends LLMProviderInterface {
  constructor() {
    super({ apiKey: "test-key", model: "test-model" });
  }

  getName() {
    return "mock";
  }

  async chat({ messages }) {
    const lastMessage = messages[messages.length - 1]?.content || "";
    if (lastMessage.includes("استخراج")) {
      return {
        reply: JSON.stringify({ reply: "تم الاستخراج", extracted: { location: "التجمع الخامس" }, isComplete: false }),
        usage: { totalTokens: 100 },
      };
    }
    return {
      reply: JSON.stringify({ reply: "رد من LLM على سؤالك", extracted: {}, isComplete: false }),
      usage: { totalTokens: 150 },
    };
  }

  async extractData(text, schema) {
    return { data: { location: "التجمع", budget: "3M" }, usage: { totalTokens: 80 } };
  }

  async summarize(messages) {
    return { summary: "ملخص المحادثة", usage: { totalTokens: 50 } };
  }
}

class FailingLLMProvider extends LLMProviderInterface {
  constructor() {
    super({ apiKey: "test-key", model: "test-model" });
  }

  getName() {
    return "failing";
  }

  async chat() {
    throw new Error("LLM down");
  }

  async extractData() {
    throw new Error("LLM down");
  }

  async summarize() {
    throw new Error("LLM down");
  }
}

beforeEach(() => {
  clearProviders();
  resetLLMProviders();
  vi.restoreAllMocks();
  setFallbackChain(["mock"]);
});

afterEach(() => {
  clearProviders();
  resetLLMProviders();
  vi.restoreAllMocks();
});

describe("shouldUseLLM", () => {
  it("returns true for location detail questions", () => {
    expect(shouldUseLLM("هل الشقة قريبة من المترو؟", { step: "location" })).toBe(true);
    expect(shouldUseLLM("قريب من المول؟", { step: "location" })).toBe(true);
  });

  it("returns true for comparison questions", () => {
    expect(shouldUseLLM("إيه الفرق بين التجمع والشيخ زايد؟", { step: "location" })).toBe(true);
    expect(shouldUseLLM("compare prices", { step: "budget" })).toBe(true);
  });

  it("returns true for amenities questions", () => {
    expect(shouldUseLLM("ما الخدمات المتاحة؟", { step: "location" })).toBe(true);
    expect(shouldUseLLM("amenities في الكمبوند", { step: "location" })).toBe(true);
  });

  it("returns true for discount/financing questions", () => {
    expect(shouldUseLLM("ممكن خصم؟", { step: "budget" })).toBe(true);
    expect(shouldUseLLM("عندكم تمويل؟", { step: "budget" })).toBe(true);
  });

  it("returns true for legal/contract questions", () => {
    expect(shouldUseLLM("شروط العقد إيه؟", { step: "summary" })).toBe(true);
    expect(shouldUseLLM("legal advice", { step: "summary" })).toBe(true);
  });

  it("returns false for structured steps", () => {
    expect(shouldUseLLM("يحيى", { step: "name" })).toBe(false);
    expect(shouldUseLLM("01012345678", { step: "phone" })).toBe(false);
    expect(shouldUseLLM("3 مليون", { step: "budget" })).toBe(false);
  });

  it("returns false for very short messages", () => {
    expect(shouldUseLLM("اه", { step: "location" })).toBe(false);
    expect(shouldUseLLM("ok", { step: "location" })).toBe(false);
  });

  it("returns false for normal choice responses", () => {
    expect(shouldUseLLM("شقة", { step: "propertyType" })).toBe(false);
    expect(shouldUseLLM("سكني", { step: "purpose" })).toBe(false);
  });
});

describe("getRuleBasedResponse", () => {
  it("processes intro step", async () => {
    const result = await getRuleBasedResponse({ message: "مرحبا", state: { step: "intro" }, template });
    expect(result.reply).toContain("أهلاً");
    expect(result.state.step).toBe("name");
    expect(result.source).toBeUndefined();
  });

  it("extracts name at name step", async () => {
    const result = await getRuleBasedResponse({ message: "اسمي أحمد", state: { step: "name" }, template });
    expect(result.extracted.name).toBe("أحمد");
    expect(result.state.step).toBe("propertyType");
  });

  it("validates phone at phone step", async () => {
    const result = await getRuleBasedResponse({ message: "01012345678", state: { step: "phone" }, template });
    expect(result.extracted.phone).toBe("01012345678");
  });

  it("parses budget at budget step", async () => {
    const result = await getRuleBasedResponse({ message: "3 مليون", state: { step: "budget" }, template });
    expect(result.extracted.budget).toBeTruthy();
    expect(result.state.step).toBe("location");
  });
});

describe("hybridProcess", () => {
  it("uses rule-based for normal flow", async () => {
    const result = await hybridProcess({
      message: "مرحبا",
      state: { step: "intro" },
      template,
      history: [],
    });
    expect(result.source).toBe("rule");
    expect(result.reply).toContain("أهلاً");
  });

  it("uses rule-based for name extraction", async () => {
    const result = await hybridProcess({
      message: "اسمي محمد",
      state: { step: "name" },
      template,
      history: [],
    });
    expect(result.source).toBe("rule");
    expect(result.extracted.name).toBe("محمد");
  });

  it("falls back to LLM for complex questions when provider available", async () => {
    const provider = new MockLLMProvider();
    registerProvider("mock", provider);

    const result = await hybridProcess({
      message: "هل الشقة قريبة من المترو؟",
      state: { step: "location", data: { propertyType: "شقة" } },
      template,
      history: [],
    });

    expect(result.source).toBe("llm");
    expect(result.reply).toContain("LLM");
    expect(result.providerName).toBe("mock");
  });

  it("falls back to rule-based when LLM fails", async () => {
    const failingProvider = new FailingLLMProvider();
    registerProvider("failing", failingProvider);

    const result = await hybridProcess({
      message: "هل الشقة قريبة من المترو؟",
      state: { step: "location", data: { propertyType: "شقة" } },
      template,
      history: [],
    });

    expect(result.source).toBe("rule");
  });
});

describe("extractDataWithLLM", () => {
  it("extracts data from free text", async () => {
    const provider = new MockLLMProvider();
    registerProvider("mock", provider);

    const { data, providerName } = await extractDataWithLLM({
      message: "أنا أحمد وعندي 3 مليون وعايز شقة في التجمع",
      context: { propertyType: "شقة" },
    });

    expect(data.location).toBe("التجمع");
    expect(data.budget).toBe("3M");
    expect(providerName).toBe("mock");
  });

  it("returns empty data when no provider", async () => {
    const { data, providerName } = await extractDataWithLLM({
      message: "test",
      context: {},
    });

    expect(data).toEqual({});
    expect(providerName).toBeNull();
  });
});

describe("summarizeWithLLM", () => {
  it("summarizes conversation history", async () => {
    const provider = new MockLLMProvider();
    registerProvider("mock", provider);

    const { summary, providerName } = await summarizeWithLLM([
      { role: "user", content: "مرحبا" },
      { role: "assistant", content: "أهلاً، ما اسمك؟" },
      { role: "user", content: "أحمد" },
    ]);

    expect(summary).toBe("ملخص المحادثة");
    expect(providerName).toBe("mock");
  });

  it("returns fallback when no provider", async () => {
    const { summary, providerName } = await summarizeWithLLM([]);
    expect(summary).toContain("لا يوجد مزود");
    expect(providerName).toBeNull();
  });
});

describe("buildLLMSystemPrompt", () => {
  it("includes industry scope", () => {
    const prompt = buildLLMSystemPrompt(template);
    expect(prompt).toContain("العقارات");
    // The bootstrap prompt carries the product brand, never the vendor name.
    expect(prompt).toContain("YS Aqar");
    expect(prompt).not.toContain("YS AI Solutions");
  });

  it("includes JSON format instruction", () => {
    const prompt = buildLLMSystemPrompt(template);
    expect(prompt).toContain('{"reply":');
    expect(prompt).toContain("extracted");
  });

  it("includes guardrails", () => {
    const prompt = buildLLMSystemPrompt(template);
    expect(prompt).toContain("لا تكذب");
    expect(prompt).toContain("لا تذكر منافسين");
    expect(prompt).toContain("لا تعطي نصائح قانونية");
  });
});