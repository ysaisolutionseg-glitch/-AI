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

  it("rejects junk like 'xxxx' and stays on the name step with a retry", async () => {
    const result = await nameStep("xxxx");
    expect(result.extracted.name).toBeUndefined();
    expect(result.state.step).toBe("name");
    expect(result.state.retryCount).toBe(1);
    expect(result.quickReplies).toBeTruthy();
  });

  it("rejects repeated-character junk like 'هههه'", async () => {
    const result = await nameStep("هههه");
    expect(result.extracted.name).toBeUndefined();
    expect(result.state.step).toBe("name");
    expect(result.state.retryCount).toBe(1);
  });

  it("rejects junk behind the اسمي prefix", async () => {
    const result = await nameStep("اسمي xxxx");
    expect(result.extracted.name).toBeUndefined();
    expect(result.state.step).toBe("name");
    expect(result.state.retryCount).toBe(1);
  });

  it("keeps a retrying junk sender on the name step across escalations", async () => {
    const engine = createConversationEngine();
    let state = { step: "name", data: {}, extractedData: {}, retryCount: 0 };
    let result = engine.process({ message: "xxxx", state });
    expect(result.state.retryCount).toBe(1);
    result = engine.process({ message: "xxxx", state: result.state });
    expect(result.state.retryCount).toBe(2);
    result = engine.process({ message: "xxxx", state: result.state });
    expect(result.state.retryCount).toBe(3);
    expect(result.reply).toContain("مسؤول");
  });
});
