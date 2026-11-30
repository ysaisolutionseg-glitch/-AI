import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";

describe("lib/conversation/engine — qualification flow", () => {
  it("starts the flow in intro and asks for the name", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.reply).toContain("أهلاً");
    expect(result.state.step).toBe("name");
    expect(result.isComplete).toBe(false);
  });

  it("collects the name and moves to property type", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "Ahmed", state: { step: "name", data: {}, extractedData: {} } });
    expect(result.extracted.name).toBe("Ahmed");
    expect(result.state.step).toBe("propertyType");
  });

  it("uses quick replies for property type", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ quickReply: "شقة", state: { step: "propertyType", data: {}, extractedData: {} } });
    expect(result.extracted.propertyType).toBe("شقة");
    expect(result.state.step).toBe("purpose");
    expect(result.quickReplies).toBeNull();
  });

  it("runs the full qualification flow to done", async () => {
    const engine = createConversationEngine();
    let state = { step: "intro", data: {}, extractedData: {} };
    let result = await engine.process({ message: "مرحبا", state });
    state = result.state;
    result = await engine.process({ message: "Ahmed", state });
    state = result.state;
    result = await engine.process({ quickReply: "شقة", state });
    state = result.state;
    result = await engine.process({ message: "سكني", state });
    state = result.state;
    result = await engine.process({ message: "معايا 3 مليون", state });
    state = result.state;
    result = await engine.process({ message: "التجمع الخامس", state });
    state = result.state;
    result = await engine.process({ message: "01008920677", state });
    state = result.state;
    expect(result.state.step).toBe("summary");
    result = await engine.process({ message: "صح", state });
    state = result.state;
    expect(result.state.step).toBe("done");
    expect(result.isComplete).toBe(true);
    expect(result.extracted.phone).toBe("01008920677");
    expect(result.extracted.budget.amount).toBe(3000000);
  });
});
