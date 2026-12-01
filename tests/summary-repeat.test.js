import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";

const summaryState = {
  step: "summary",
  data: {
    name: "يحيى",
    propertyType: "شقة",
    purpose: "سكني",
    budget: { ready: true, amount: 3000000 },
    location: "التجمع الخامس",
    phone: "01008920677",
  },
  extractedData: {
    name: "يحيى",
    propertyType: "شقة",
    purpose: "سكني",
    budget: { ready: true, amount: 3000000 },
    location: "التجمع الخامس",
    phone: "01008920677",
  },
};

async function confirm(message) {
  const engine = createConversationEngine();
  return engine.process({ message, state: structuredClone(summaryState) });
}

describe("lib/conversation/engine — summary confirmation", () => {
  it.each(["نعم", "صح", "أيوه", "ايوه", "تمام", "yes"])(
    "completes the flow on %s without repeating the summary",
    async (message) => {
      const result = await confirm(message);
      expect(result.state.step).toBe("done");
      expect(result.isComplete).toBe(true);
      expect(result.reply).not.toContain("ملخص طلبك");
      expect(result.reply).toContain("اتسجلت");
    },
  );

  it("does not re-show the summary after confirmation", async () => {
    const engine = createConversationEngine();
    const first = await engine.process({ message: "نعم", state: structuredClone(summaryState) });
    const second = await engine.process({ message: "شكراً", state: first.state });
    expect(second.reply).not.toContain("ملخص طلبك");
    expect(second.isComplete).toBe(false);
  });
});
