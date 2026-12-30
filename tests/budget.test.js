import { describe, it, expect } from "vitest";
import { MAX_BUDGET_AMOUNT, parseBudget } from "../lib/budget.js";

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

  it.each([
    ["مليونين", 2_000_000],
    ["اتنين مليون", 2_000_000],
    ["مليونين ونص", 2_500_000],
    ["اتنين مليون ونص", 2_500_000],
    ["نص مليون", 500_000],
    ["نصف مليون", 500_000],
    ["تلاتة مليون", 3_000_000],
  ])("parses the Egyptian amount %s", (input, amount) => {
    const result = parseBudget(input);
    expect(result).toMatchObject({ ready: true, amount, min: amount, max: amount, currency: "EGP" });
  });

  it.each([
    ["اربعه مليون", 4_000_000],
    ["خمسة مليون", 5_000_000],
    ["ستة مليون", 6_000_000],
    ["سبعة مليون", 7_000_000],
    ["تمانية مليون", 8_000_000],
    ["تسعة مليون", 9_000_000],
    ["عشرة مليون", 10_000_000],
  ])("parses the word number in %s", (input, amount) => {
    expect(parseBudget(input).amount).toBe(amount);
  });

  it.each([
    ["2.5M", 2_500_000],
    ["2.5m", 2_500_000],
    ["500k", 500_000],
    ["500K", 500_000],
  ])("parses the Latin unit suffix in %s", (input, amount) => {
    expect(parseBudget(input)).toMatchObject({ ready: true, amount, currency: "EGP" });
  });

  it("parses a range made entirely of Egyptian words", () => {
    const result = parseBudget("من مليونين لتلاتة");
    expect(result).toMatchObject({
      ready: true,
      min: 2_000_000,
      max: 3_000_000,
      amount: 2_500_000,
      currency: "EGP",
    });
  });

  it("parses word numbers on both sides of a range", () => {
    const result = parseBudget("من اتنين لـ تلاتة مليون");
    expect(result.min).toBe(2_000_000);
    expect(result.max).toBe(3_000_000);
  });

  it("rejects a bare decimal below the floor without a unit", () => {
    const result = parseBudget("2.5");
    expect(result).toEqual({ ready: false, amount: null, min: null, max: null, currency: "EGP" });
  });

  it("keeps a bare amount above the floor ready", () => {
    expect(parseBudget("50000")).toMatchObject({ ready: true, amount: 50_000 });
  });
});

describe("lib/budget — Egyptian quarter qualifiers", () => {
  it.each([
    ["أربعة مليون وربع", 4_250_000],
    ["4 مليون وربع", 4_250_000],
    ["اربعه مليون وربع", 4_250_000],
    ["مليون وربع", 1_250_000],
    ["4 مليون إلا ربع", 3_750_000],
    ["4 مليون الا ربع", 3_750_000],
    ["مليون إلا ربع", 750_000],
  ])("parses the quarter qualifier in %s", (input, amount) => {
    expect(parseBudget(input)).toMatchObject({ ready: true, amount, min: amount, max: amount });
  });

  it("keeps the half qualifier working next to the quarter ones", () => {
    expect(parseBudget("3 مليون ونص")).toMatchObject({ ready: true, amount: 3_500_000 });
  });
});

describe("lib/budget — upper and lower bounds", () => {
  it.each([
    ["مش أكتر من 2 مليون", 2_000_000],
    ["ما يزيد عن 2 مليون", 2_000_000],
    ["لا يزيد عن 2 مليون", 2_000_000],
    ["حد أقصى 2 مليون", 2_000_000],
    ["تحت 3 مليون", 3_000_000],
    ["أقل من 3 مليون", 3_000_000],
    ["مش عايز أكتر من 2 مليون", 2_000_000],
  ])("reads %s as an upper bound (max only)", (input, max) => {
    expect(parseBudget(input)).toMatchObject({ ready: true, min: null, max, amount: max });
  });

  it.each([
    ["فوق الـ 4 مليون", 4_000_000],
    ["أكتر من 4 مليون", 4_000_000],
    ["اعلي من 4 مليون", 4_000_000],
    ["عندي أكتر من 2 مليون", 2_000_000],
  ])("reads %s as a lower bound (min only)", (input, min) => {
    expect(parseBudget(input)).toMatchObject({ ready: true, min, max: null, amount: min });
  });

  it("does not let a bound phrase revive a declined budget", () => {
    // Negation without a bound still means "no budget".
    expect(parseBudget("مش معايا فلوس")).toMatchObject({ ready: false });
    expect(parseBudget("مش عايز أعدي 5")).toMatchObject({ ready: false });
  });
});

describe("lib/budget — documented ceiling (Agent B F5)", () => {
  it("exports the 2-billion EGP ceiling", () => {
    // 2e9 is the highest range the repo's own pinned parse behavior treats as
    // legitimate (p2-fixes: "من 1 إلى 2 مليار"); Agent B's "عشرة مليار" bypass
    // (1e10) is far above it.
    expect(MAX_BUDGET_AMOUNT).toBe(2_000_000_000);
  });

  it("rejects word-form amounts above the ceiling as not ready", () => {
    expect(parseBudget("عشرة مليار جنيه").ready).toBe(false);
    expect(parseBudget("عشرة مليار جنيه").amount).toBeNull();
    expect(parseBudget("5 مليار جنيه").ready).toBe(false);
  });

  it("rejects digit-form amounts and ranges above the ceiling", () => {
    expect(parseBudget("10 مليار").ready).toBe(false);
    expect(parseBudget("3 مليار جنيه").ready).toBe(false);
    // Range whose top exceeds the ceiling is rejected wholesale.
    expect(parseBudget("من 2 لـ 3 مليار").ready).toBe(false);
  });

  it("keeps legitimate budgets (at or below the ceiling) ready", () => {
    expect(parseBudget("مليون").ready).toBe(true);
    expect(parseBudget("معايا 3 مليون").ready).toBe(true);
    expect(parseBudget("من 2 لـ 3 مليون").ready).toBe(true);
    expect(parseBudget("500 مليون").ready).toBe(true);
    expect(parseBudget("1 مليار").ready).toBe(true);
    expect(parseBudget("2 مليار").ready).toBe(true); // exactly at the ceiling
    expect(parseBudget("مليار ونص").ready).toBe(true); // below the ceiling
    // The repo's pinned range stays valid.
    expect(parseBudget("من 1 إلى 2 مليار")).toMatchObject({
      ready: true,
      min: 1_000_000_000,
      max: 2_000_000_000,
    });
  });
});
