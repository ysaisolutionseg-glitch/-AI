import { describe, it, expect } from "vitest";
import { parseBudget } from "../lib/budget.js";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { MockAiAdapter } from "../lib/ai/mock-adapter.js";

describe("lib/budget — Arabic ranges and units", () => {
  it("parses 'من 2 الى 3 مليون' as a range", () => {
    const result = parseBudget("من 2 الى 3 مليون");
    expect(result.ready).toBe(true);
    expect(result.min).toBe(2_000_000);
    expect(result.max).toBe(3_000_000);
    expect(result.amount).toBe(2_500_000);
  });

  it("parses the same range with Arabic-Indic digits", () => {
    const result = parseBudget("من ٢ إلى ٣ مليون");
    expect(result.ready).toBe(true);
    expect(result.min).toBe(2_000_000);
    expect(result.max).toBe(3_000_000);
  });

  it("parses 'من 1 إلى 2 مليار' with the correct unit", () => {
    const result = parseBudget("من 1 إلى 2 مليار");
    expect(result.ready).toBe(true);
    expect(result.min).toBe(1_000_000_000);
    expect(result.max).toBe(2_000_000_000);
  });

  it("parses Arabic-Indic digits without a range", () => {
    const result = parseBudget("٢ مليون");
    expect(result.ready).toBe(true);
    expect(result.amount).toBe(2_000_000);
  });

  it("still parses 'من 2 ل 3 مليون'", () => {
    const result = parseBudget("من 2 ل 3 مليون");
    expect(result.min).toBe(2_000_000);
    expect(result.max).toBe(3_000_000);
  });
});

describe("lib/conversation/engine — Arabic names, skip, and timeout", () => {
  it("strips the Arabic 'اسمي' prefix when extracting a name", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "اسمي أحمد",
      state: { step: "name", data: {}, extractedData: {} },
    });
    expect(result.extracted.name).toBe("أحمد");
    expect(result.state.data.name).toBe("أحمد");
  });

  it("lets the user skip the purpose, budget, and location steps", async () => {
    const engine = createConversationEngine();

    const purpose = await engine.process({
      message: "مش مهم",
      state: { step: "purpose", data: {}, extractedData: {} },
    });
    expect(purpose.state.step).toBe("budget");

    const budget = await engine.process({
      message: "تخطى",
      state: purpose.state,
    });
    expect(budget.state.step).toBe("location");
    expect(budget.extracted.budget.ready).toBe(false);
    expect(budget.extracted.budget.skipped).toBe(true);

    const location = await engine.process({
      message: "skip",
      state: budget.state,
    });
    expect(location.state.step).toBe("phone");
    expect(location.extracted.location).toBeNull();
  });

  it("does not reset the flow after long inactivity (no 5-minute timeout)", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "Ahmed",
      state: {
        step: "name",
        data: {},
        extractedData: {},
        lastActivityAt: Date.now() - 6 * 60 * 1000,
      },
    });
    expect(result.state.step).toBe("propertyType");
    expect(result.extracted.name).toBe("Ahmed");
    expect(result.state.data.name).toBe("Ahmed");
  });

  it("accepts Arabic locations as-is instead of mapping them to a default city", async () => {
    const engine = createConversationEngine();
    const cairo = await engine.process({
      message: "القاهرة",
      state: { step: "location", data: {}, extractedData: {} },
    });
    expect(cairo.extracted.location).toBe("القاهرة");
    expect(cairo.state.step).toBe("phone");

    const other = await engine.process({
      message: "غير ذلك",
      state: { step: "location", data: {}, extractedData: {} },
    });
    expect(other.extracted.location).toBe("غير ذلك");
    expect(other.state.step).toBe("phone");
  });

  it("records lastActivityAt on every turn", async () => {
    const engine = createConversationEngine();
    const before = Date.now();
    const result = await engine.process({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.state.lastActivityAt).toBeGreaterThanOrEqual(before);
  });
});

describe("lib/ai/mock-adapter — tenant greeting placement", () => {
  const tenantConfig = { greeting: "مرحباً في وكالة العقار!" };

  it("uses the tenant greeting on the intro turn", async () => {
    const adapter = new MockAiAdapter();
    const result = await adapter.generateReply({
      message: "مرحبا",
      state: { step: "intro", data: {}, extractedData: {} },
      tenantConfig,
    });
    expect(result.reply).toBe(tenantConfig.greeting);
  });

  it("does not overwrite later replies with the tenant greeting", async () => {
    const adapter = new MockAiAdapter();
    const result = await adapter.generateReply({
      message: "Ahmed",
      state: { step: "name", data: {}, extractedData: {} },
      tenantConfig,
    });
    expect(result.reply).not.toBe(tenantConfig.greeting);
    expect(result.reply).toContain("Ahmed");
  });
});
