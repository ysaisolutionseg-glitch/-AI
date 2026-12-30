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

describe("lib/phones — Egyptian copy-paste and operator-prefix handling", () => {
  it("accepts a 10-digit number missing the leading 0", () => {
    const result = validatePhone("1001234567");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01001234567");
    expect(result.error).toBeNull();
  });

  it("strips invisible Unicode direction marks (WhatsApp/iPhone copy-paste)", () => {
    // LRM-wrapped "+20 100 123 4567" — the exact shape pasted from WhatsApp.
    const result = validatePhone("\u200E+20 100 123 4567\u200E");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01001234567");

    expect(validatePhone("\u202A01001234567\u202E").valid).toBe(true);
    expect(validatePhone("\u206601001234567\u2069").normalized).toBe("01001234567");
    expect(validatePhone("\u00A001001234567\u00A0").normalized).toBe("01001234567");
  });

  it("accepts parentheses around the number", () => {
    const result = validatePhone("(01001234567)");
    expect(result.valid).toBe(true);
    expect(result.normalized).toBe("01001234567");
  });

  it.each(["01012345678", "01112345678", "01212345678", "01512345678"])(
    "accepts a real mobile operator prefix (%s)",
    (input) => {
      expect(validatePhone(input).valid).toBe(true);
    },
  );

  it.each(["01312345678", "01412345678", "01612345678", "01712345678", "01812345678", "01999999999"])(
    "rejects an unassigned operator prefix (%s)",
    (input) => {
      const result = validatePhone(input);
      expect(result.valid).toBe(false);
      expect(result.normalized).toBeNull();
    },
  );

  it("rejects a 10-digit number that cannot be normalized to a mobile prefix", () => {
    // "5001234567" + leading 0 → "05001234567" → 050 is not a mobile prefix.
    expect(validatePhone("5001234567").valid).toBe(false);
  });
});
