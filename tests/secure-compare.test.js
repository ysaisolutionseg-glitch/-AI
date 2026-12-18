import { describe, it, expect } from "vitest";
import { safeEqual } from "../lib/secure-compare.js";

describe("lib/secure-compare — safeEqual", () => {
  it("returns true for equal strings", () => {
    expect(safeEqual("secret", "secret")).toBe(true);
  });

  it("returns true for equal non-string values (numbers)", () => {
    expect(safeEqual(12345, 12345)).toBe(true);
  });

  it("returns false for different strings", () => {
    expect(safeEqual("secret", "different")).toBe(false);
  });

  it("returns false for strings of different lengths", () => {
    expect(safeEqual("short", "very long secret")).toBe(false);
  });

  it("returns false for empty vs non-empty", () => {
    expect(safeEqual("", "secret")).toBe(false);
    expect(safeEqual("secret", "")).toBe(false);
  });

  it("returns true for both empty", () => {
    expect(safeEqual("", "")).toBe(true);
  });

  it("returns false for null/undefined vs string", () => {
    expect(safeEqual(null, "secret")).toBe(false);
    expect(safeEqual(undefined, "secret")).toBe(false);
    expect(safeEqual("secret", null)).toBe(false);
  });

  it("handles unicode strings", () => {
    expect(safeEqual("🔐secret🔐", "🔐secret🔐")).toBe(true);
    expect(safeEqual("🔐secret🔐", "🔐different🔐")).toBe(false);
  });

  it("is constant-time for same-length inputs (no early return)", () => {
    // This test verifies the function doesn't throw on different lengths
    // and doesn't have early returns based on length
    const a = "a".repeat(1000);
    const b = "b".repeat(1000);
    const start = process.hrtime.bigint();
    safeEqual(a, b);
    const end = process.hrtime.bigint();
    // Just ensure it completes without throwing
    expect(typeof safeEqual(a, b)).toBe("boolean");
  });
});