import { describe, it, expect } from "vitest";
import { parseBudget } from "../lib/budget.js";

describe("lib/budget — Arabic budget parsing", () => {
  it("parses 'معايا 3 مليون'", () => {
    const result = parseBudget("معايا 3 مليون");
    expect(result.ready).toBe(true);
    expect(result.amount).toBe(3000000);
  });

  it("parses range 'من 2 لـ 3 مليون'", () => {
    const result = parseBudget("من 2 لـ 3 مليون");
    expect(result.ready).toBe(true);
    expect(result.min).toBe(2000000);
    expect(result.max).toBe(3000000);
  });

  it("parses 'مليون ونص'", () => {
    const result = parseBudget("مليون ونص");
    expect(result.ready).toBe(true);
    expect(result.amount).toBe(1500000);
  });

  it("parses '500 ألف'", () => {
    const result = parseBudget("500 ألف");
    expect(result.ready).toBe(true);
    expect(result.amount).toBe(500000);
  });

  it("marks declined budgets as not ready", () => {
    const result = parseBudget("مش عايز أعدي 5");
    expect(result.ready).toBe(false);
  });
});
