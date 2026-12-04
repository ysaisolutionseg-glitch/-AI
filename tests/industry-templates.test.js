import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";

const INDUSTRIES = ["clinic", "restaurant", "beauty", "education", "gym"];

function answerFor(step, template) {
  if (step.key === "name") return "Ahmed";
  if (step.key === "phone") return "01008920677";
  if (step.key === "location") return template.locations[0];
  if (step.key === "timePreference") return "بكرة";
  if (step.options) return template.quickReplies[0];
  return "تجربة أولى";
}

async function runFlow(templateId) {
  const template = getTemplate(templateId);
  const engine = createConversationEngine(template);
  let state = { step: "intro", data: {}, extractedData: {} };
  const turns = [];

  let result = await engine.process({ message: "مرحبا", state });
  turns.push(result);
  state = result.state;

  for (const step of template.steps) {
    expect(state.step).toBe(step.key);
    result = await engine.process({ message: answerFor(step, template), state });
    turns.push(result);
    state = result.state;
  }

  return { template, turns, result, state };
}

describe("lib/conversation/engine — industry templates", () => {
  for (const templateId of INDUSTRIES) {
    it(`runs the full ${templateId} flow to a confirmed summary`, async () => {
      const { template, turns, result } = await runFlow(templateId);

      expect(turns[0].reply).toBe(template.greeting);
      expect(result.state.step).toBe("summary");
      expect(result.reply).toContain("Ahmed");
      expect(result.reply).toContain("01008920677");
      expect(result.reply).not.toContain("{");
      expect(result.extracted.phone).toBe("01008920677");
      expect(result.extracted[template.steps[1].key]).toBe(template.quickReplies[0]);

      const engine = createConversationEngine(template);
      const confirmed = await engine.process({ message: "صح", state: result.state });
      expect(confirmed.state.step).toBe("done");
      expect(confirmed.isComplete).toBe(true);
      expect(confirmed.reply).toBe(template.closeReply);
    });
  }

  it("keeps industry-specific fields out of the real-estate shape", async () => {
    const { result } = await runFlow("clinic");
    expect(result.extracted.specialty).toBeTruthy();
    expect(result.extracted.propertyType).toBeUndefined();
  });

  it("accepts free-text answers for narrative steps", async () => {
    const template = getTemplate("clinic");
    const engine = createConversationEngine(template);
    let state = { step: "name", data: {}, extractedData: {} };
    let result = await engine.process({ message: "Ahmed", state });
    state = result.state;
    result = await engine.process({ message: "أسنان", state });
    state = result.state;
    expect(state.step).toBe("concern");
    result = await engine.process({ message: "عندي ألم في الضرس من يومين", state });
    expect(result.extracted.concern).toContain("ألم");
    expect(result.state.step).toBe("timePreference");
  });

  it("allows skipping optional industry steps", async () => {
    const template = getTemplate("gym");
    const engine = createConversationEngine(template);
    const state = { step: "goal", data: { name: "Ahmed" }, extractedData: { name: "Ahmed" } };
    const result = await engine.process({ message: "مش مهم", state });
    expect(result.state.step).toBe("level");
    expect(result.extracted.goal).toBeNull();
  });

  it("rejects an empty narrative answer and asks again", async () => {
    const template = getTemplate("clinic");
    const engine = createConversationEngine(template);
    const state = { step: "concern", data: { name: "Ahmed" }, extractedData: { name: "Ahmed" } };
    const result = await engine.process({ message: "12345", state });
    expect(result.state.step).toBe("concern");
    expect(result.extracted.concern).toBeUndefined();
  });

  it("resolves every summary placeholder in every template", () => {
    for (const templateId of ["realestate", ...INDUSTRIES]) {
      const template = getTemplate(templateId);
      expect(template.summaryFormat).not.toMatch(/\{(?!name\}|propertyType\}|purposeSuffix\}|location\}|budget\}|phone\}|specialty\}|concern\}|timePreference\}|cuisine\}|occasion\}|service\}|goal\}|subject\}|level\})/);
      expect(template.requiredLeadFields).toContain("name");
      expect(template.requiredLeadFields).toContain("phone");
    }
  });
});
