import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { MockAiAdapter } from "../lib/ai/mock-adapter.js";
import { buildSystemPrompt } from "../lib/conversation/system-prompt.js";

describe("lib/conversation + lib/ai — template-driven behaviour", () => {
  it("uses the real-estate template as the default and keeps the golden greeting", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.reply).toContain("أهلاً");
    expect(result.state.step).toBe("name");
    expect(getTemplate("realestate").industry).toBe("real-estate");
  });

  it("uses the clinic template when the engine is built from it", async () => {
    const clinic = getTemplate("clinic");
    expect(clinic).toBeTruthy();
    const engine = createConversationEngine(clinic);
    const result = await engine.process({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.reply).toContain("عيادات");
    expect(result.state.step).toBe("name");
  });

  it("mock adapter falls back to the real-estate template when the tenant has none", async () => {
    const adapter = new MockAiAdapter();
    const result = await adapter.generateReply({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.reply).toContain("أهلاً");
    expect(result.state.step).toBe("name");
  });

  it("mock adapter uses the tenant's template greeting on the intro step", async () => {
    const adapter = new MockAiAdapter();
    const result = await adapter.generateReply({
      message: "مرحبا",
      state: { step: "intro", data: {}, extractedData: {} },
      tenantConfig: { templateId: "clinic", greeting: "أهلاً بيك! 👋 معاك مساعد عيادات من YS AI Solutions." },
    });
    expect(result.reply).toContain("عيادات");
  });

  it("builds a system prompt for the resolved template", () => {
    const realestatePrompt = buildSystemPrompt(getTemplate("realestate"));
    expect(realestatePrompt).toContain("مختص في استخلاص العملاء من السوق العقاري المصري");

    const clinicPrompt = buildSystemPrompt(getTemplate("clinic"));
    expect(clinicPrompt).toContain("Clinic");
    expect(clinicPrompt).toContain("استخلاص العملاء");
  });
});
