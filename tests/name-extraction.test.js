import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";

function nameStep(message) {
  const engine = createConversationEngine();
  return engine.process({
    message,
    state: { step: "name", data: {}, extractedData: {} },
  });
}

describe("lib/conversation/engine — name extraction", () => {
  it("accepts a bare Arabic name", async () => {
    const result = await nameStep("يحيى");
    expect(result.extracted.name).toBe("يحيى");
    expect(result.state.data.name).toBe("يحيى");
    expect(result.state.step).toBe("propertyType");
  });

  it("accepts a bare Latin name", async () => {
    const result = await nameStep("Ahmed");
    expect(result.extracted.name).toBe("Ahmed");
    expect(result.state.step).toBe("propertyType");
  });

  it("strips the اسمي prefix", async () => {
    const result = await nameStep("اسمي أحمد");
    expect(result.extracted.name).toBe("أحمد");
  });

  it("strips the أنا prefix", async () => {
    const result = await nameStep("أنا محمود");
    expect(result.extracted.name).toBe("محمود");
  });

  it("strips the انا prefix without hamza", async () => {
    const result = await nameStep("انا سارة");
    expect(result.extracted.name).toBe("سارة");
  });

  it("keeps the user on the name step for empty input", async () => {
    const result = await nameStep("   ");
    expect(result.extracted.name).toBeUndefined();
    expect(result.state.step).toBe("name");
  });

  it("rejects overly long messages", async () => {
    const result = await nameStep("أ".repeat(40));
    expect(result.extracted.name).toBeUndefined();
    expect(result.state.step).toBe("name");
  });
});
