import { describe, it, expect } from "vitest";
import { validatePhone, normalizeEgyptianPhone, isValidEgyptianPhone } from "../lib/phones.js";

describe("lib/phones — Egyptian phone validation", () => {
  it("accepts a valid national number starting with 01", () => {
    const result = validatePhone("01008920677");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01008920677");
    expect(result.error).toBeNull();
  });

  it("accepts +2010XXXXXXXXX format", () => {
    const result = validatePhone("+201008920677");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01008920677");
  });

  it("accepts 00201XXXXXXXXX format", () => {
    const result = validatePhone("00201008920677");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01008920677");
  });

  it("accepts formats with spaces and dashes", () => {
    const result = validatePhone("010-0892 0677");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01008920677");
  });

  it("rejects too-short numbers", () => {
    const result = validatePhone("0100892067");
    expect(result.valid).toBe(false);
    expect(result.normalized).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("rejects numbers with wrong prefix", () => {
    const result = validatePhone("05012345678");
    expect(result.valid).toBe(false);
  });

  it("rejects empty / missing numbers", () => {
    expect(validatePhone("").valid).toBe(false);
    expect(validatePhone(null).valid).toBe(false);
    expect(validatePhone(undefined).error).toBeTruthy();
  });

  it("exposes helper predicates", () => {
    expect(isValidEgyptianPhone("01008920677")).toBe(true);
    expect(normalizeEgyptianPhone("01008920677")).toBe("01008920677");
    expect(normalizeEgyptianPhone("bad")).toBeNull();
  });
});
