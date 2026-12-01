import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";

function locationStep(message) {
  const engine = createConversationEngine();
  return engine.process({
    message,
    state: { step: "location", data: { name: "يحيى" }, extractedData: { name: "يحيى" } },
  });
}

describe("lib/conversation/engine — location handling", () => {
  it("keeps the user's city instead of mapping it to a default", async () => {
    const result = await locationStep("القاهرة");
    expect(result.extracted.location).toBe("القاهرة");
    expect(result.state.step).toBe("phone");
  });

  it("accepts غير ذلك as an explicit location choice", async () => {
    const result = await locationStep("غير ذلك");
    expect(result.extracted.location).toBe("غير ذلك");
    expect(result.state.step).toBe("phone");
  });

  it("accepts free-text English locations", async () => {
    const result = await locationStep("New Cairo");
    expect(result.extracted.location).toBe("New Cairo");
    expect(result.state.step).toBe("phone");
  });

  it("keeps known compounds verbatim", async () => {
    const result = await locationStep("التجمع الخامس");
    expect(result.extracted.location).toBe("التجمع الخامس");
  });

  it("rejects input without any letters", async () => {
    const result = await locationStep("12345");
    expect(result.extracted.location).toBeUndefined();
    expect(result.state.step).toBe("location");
  });
});
