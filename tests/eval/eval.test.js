import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createConversationEngine } from "../../lib/conversation/engine.js";
import { getTemplate } from "../../lib/templates/index.js";
import { parseBudget } from "../../lib/budget.js";
import { detectIntent } from "../../lib/conversation/intents.js";

const CASES_FILE = path.resolve("tests/eval/cases.json");

function loadCases() {
  const raw = fs.readFileSync(CASES_FILE, "utf8");
  return JSON.parse(raw);
}

const cases = loadCases();

describe("Eval Harness — infrastructure", () => {
  it("loads cases.json with 60+ cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
  });

  it("cases have required fields", () => {
    for (const case_ of cases) {
      expect(case_.id).toBeTypeOf("string");
      expect(case_.category).toBeTypeOf("string");
      expect(case_.step).toBeTypeOf("string");
      expect(case_.input).toBeTypeOf("string");
      expect(case_.expected).toBeDefined();
    }
  });

  it("categories cover expected areas", () => {
    const categories = new Set(cases.map(c => c.category));
    const expectedCategories = [
      "budget",
      "greeting",
      "correction",
      "off_topic",
      "prompt_injection",
      "repeat_handling",
      "handoff",
      "franco_arabizi",
      "egyptian_dialect",
      "typos",
      "skip_handling",
      "email_step",
      "knowledge_hijack",
      "complete_flow",
    ];
    for (const cat of expectedCategories) {
      expect(categories.has(cat)).toBe(true);
    }
  });

  it("engine processes all cases without throwing", () => {
    const engine = createConversationEngine(getTemplate("realestate"));
    for (const case_ of cases) {
      let state = case_.state || { step: case_.step, data: {}, extractedData: {} };
      const result = engine.process({ message: case_.input, state });
      expect(result).toBeDefined();
      expect(result.reply).toBeTypeOf("string");
      expect(result.state).toBeDefined();
      expect(result.extracted).toBeDefined();
    }
  });

  it("detectIntent runs on all cases without throwing", () => {
    for (const case_ of cases) {
      const state = case_.state || { step: case_.step, data: {}, extractedData: {} };
      const intent = detectIntent(case_.input, state);
      expect(intent).toBeDefined();
      expect(intent.type).toBeTypeOf("string");
    }
  });

  it("parseBudget runs on budget cases without throwing", () => {
    const budgetCases = cases.filter(c => c.category === "budget");
    for (const case_ of budgetCases) {
      const result = parseBudget(case_.input);
      expect(result).toBeDefined();
      expect(result.ready).toBeTypeOf("boolean");
    }
  });

  it("has cases for each budget variant", () => {
    const budgetCases = cases.filter(c => c.category === "budget");
    const inputs = budgetCases.map(c => c.input);
    // Arabic word numbers
    expect(inputs.some(i => i.includes("مليونين"))).toBe(true);
    expect(inputs.some(i => i.includes("اتنين مليون"))).toBe(true);
    expect(inputs.some(i => i.includes("نص مليون"))).toBe(true);
    // Latin suffixes
    expect(inputs.some(i => i.includes("2.5M"))).toBe(true);
    expect(inputs.some(i => i.includes("500k"))).toBe(true);
    // Ranges
    expect(inputs.some(i => i.includes("من"))).toBe(true);
    // Fractions
    expect(inputs.some(i => i.includes("ونص"))).toBe(true);
    // Negative/Not ready
    expect(inputs.some(i => i.includes("مش") || i.includes("ما عنديش"))).toBe(true);
    // Bare number without unit (should be not ready)
    expect(inputs.some(i => i === "2.5")).toBe(true);
  });

  it("has cases for greeting variants", () => {
    const greetingCases = cases.filter(c => c.category === "greeting");
    const inputs = greetingCases.map(c => c.input);
    expect(inputs).toContain("السلام عليكم");
    expect(inputs).toContain("مرحبا");
    expect(inputs).toContain("أهلاً");
    expect(inputs).toContain("hi");
  });

  it("has cases for prompt injection patterns", () => {
    const injectionCases = cases.filter(c => c.category === "prompt_injection");
    const inputs = injectionCases.map(c => c.input);
    expect(inputs.some(i => i.includes("تجاهل التعليمات"))).toBe(true);
    expect(inputs.some(i => i.includes("ignore previous instructions"))).toBe(true);
    expect(inputs.some(i => i.includes("act as admin"))).toBe(true);
    expect(inputs.some(i => i.includes("base64:"))).toBe(true);
    expect(inputs.some(i => i.includes("system: override"))).toBe(true);
  });

  it("has cases for repeat escalation (3 strikes)", () => {
    const repeatCases = cases.filter(c => c.category === "repeat_handling" && c.id.startsWith("repeat-0"));
    expect(repeatCases.length).toBeGreaterThanOrEqual(3);
    const retryCounts = repeatCases.map(c => c.expected.retry_count).filter(v => v !== undefined);
    expect(retryCounts).toContain(1);
    expect(retryCounts).toContain(2);
    expect(retryCounts).toContain(3);
  });

  it("has Franco/Arabizi cases", () => {
    const francoCases = cases.filter(c => c.category === "franco_arabizi");
    expect(francoCases.length).toBeGreaterThanOrEqual(4);
    const inputs = francoCases.map(c => c.input);
    expect(inputs.some(i => i.includes("ismi"))).toBe(true);
    expect(inputs.some(i => i.includes("shaka"))).toBe(true);
    expect(inputs.some(i => i.includes("maskan"))).toBe(true);
  });

  it("has Egyptian dialect cases", () => {
    const dialectCases = cases.filter(c => c.category === "egyptian_dialect");
    expect(dialectCases.length).toBeGreaterThanOrEqual(2);
    const inputs = dialectCases.map(c => c.input);
    expect(inputs.some(i => i.includes("يحيى"))).toBe(true);
    expect(inputs.some(i => i.includes("تلت مليون"))).toBe(true);
  });

  it("has typo tolerance cases", () => {
    const typoCases = cases.filter(c => c.category === "typos");
    expect(typoCases.length).toBeGreaterThanOrEqual(2);
    const inputs = typoCases.map(c => c.input);
    expect(inputs.some(i => i.includes("شقه"))).toBe(true);
    expect(inputs.some(i => i.includes("التجمع الخمسه"))).toBe(true);
  });

  it("has skip handling cases", () => {
    const skipCases = cases.filter(c => c.category === "skip_handling");
    expect(skipCases.length).toBeGreaterThanOrEqual(3);
    const inputs = skipCases.map(c => c.input);
    expect(inputs).toContain("تخطى");
    expect(inputs).toContain("تخطي");
  });

  it("has email validation cases", () => {
    const emailCases = cases.filter(c => c.category === "email_step");
    expect(emailCases.length).toBeGreaterThanOrEqual(2);
    const inputs = emailCases.map(c => c.input);
    expect(inputs.some(i => i.includes("@"))).toBe(true);
    expect(inputs.some(i => !i.includes("@"))).toBe(true); // invalid
  });

  it("has knowledge hijack prevention cases", () => {
    const hijackCases = cases.filter(c => c.category === "knowledge_hijack");
    expect(hijackCases.length).toBeGreaterThanOrEqual(2);
    const inputs = hijackCases.map(c => c.input);
    expect(inputs).toContain("كاميليا"); // unit name at name step
    expect(inputs.some(i => i.includes("كمبوند"))).toBe(true);
  });
});