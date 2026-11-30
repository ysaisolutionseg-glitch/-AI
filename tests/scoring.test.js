import { describe, it, expect } from "vitest";
import { computeLeadScore, classifyScore } from "../lib/scoring.js";

describe("lib/scoring — lead scoring", () => {
  it("computes a perfect lead as Hot (100)", () => {
    const result = computeLeadScore({
      budget: { ready: true, amount: 3000000 },
      timelineMentioned: true,
      location: "التجمع الخامس",
      propertyType: "شقة",
      paymentMethod: "كاش",
      phone: "01008920677",
      isComplete: true,
    });
    expect(result.score).toBe(100);
    expect(result.classification).toBe("Hot");
  });

  it("classifies scores with thresholds aligned to the 65-point flow", () => {
    expect(classifyScore(80)).toBe("Hot");
    expect(classifyScore(60)).toBe("Hot");
    expect(classifyScore(59)).toBe("Warm");
    expect(classifyScore(45)).toBe("Warm");
    expect(classifyScore(44)).toBe("Cold");
    expect(classifyScore(30)).toBe("Cold");
    expect(classifyScore(29)).toBe("Unqualified");
    expect(classifyScore(5)).toBe("Unqualified");
  });

  it("classifies a realistic complete lead (max 65) as Hot", () => {
    const result = computeLeadScore({
      budget: { ready: true, amount: 3000000 },
      location: "التجمع الخامس",
      propertyType: "شقة",
      phone: "01008920677",
      isComplete: true,
    });
    expect(result.score).toBe(65);
    expect(result.classification).toBe("Hot");
  });

  it("computes a low score for an incomplete lead", () => {
    const result = computeLeadScore({ isComplete: false });
    expect(result.score).toBe(0);
    expect(result.classification).toBe("Unqualified");
  });
});
