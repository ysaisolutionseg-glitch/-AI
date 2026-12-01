import { describe, it, expect } from "vitest";
import { normalizeArabic, levenshtein, fuzzyMatch, propertyTypes, purposes } from "../lib/fuzzy-arabic.js";

describe("lib/fuzzy-arabic — normalization", () => {
  it("normalizes alef variants to bare alef", () => {
    expect(normalizeArabic("أحمد")).toBe("احمد");
    expect(normalizeArabic("إبراهيم")).toBe("ابراهيم");
    expect(normalizeArabic("آمنة")).toBe("امنه");
  });

  it("normalizes ta marbuta and alef maqsura", () => {
    expect(normalizeArabic("شقة")).toBe("شقه");
    expect(normalizeArabic("سكنى")).toBe("سكني");
  });

  it("removes diacritics and collapses whitespace", () => {
    expect(normalizeArabic("  شَقَّةٌ  ")).toBe("شقه");
    expect(normalizeArabic("تاون   هاوس")).toBe("تاون هاوس");
  });

  it("handles empty and non-string input", () => {
    expect(normalizeArabic("")).toBe("");
    expect(normalizeArabic(null)).toBe("");
    expect(normalizeArabic(undefined)).toBe("");
  });
});

describe("lib/fuzzy-arabic — levenshtein", () => {
  it("computes edit distance", () => {
    expect(levenshtein("شقة", "شقة")).toBe(0);
    expect(levenshtein("شقة", "شقه")).toBe(1);
    expect(levenshtein("شقة", "فيلا")).toBeGreaterThan(2);
    expect(levenshtein("", "abc")).toBe(3);
  });
});

describe("lib/fuzzy-arabic — fuzzyMatch", () => {
  it("matches exact and typo variants of property types", () => {
    expect(fuzzyMatch("شقة", propertyTypes)).toBe("شقة");
    expect(fuzzyMatch("شقه", propertyTypes)).toBe("شقة");
    expect(fuzzyMatch("شقا", propertyTypes)).toBe("شقة");
    expect(fuzzyMatch("فيله", propertyTypes)).toBe("فيلا");
  });

  it("matches a type embedded in a sentence", () => {
    expect(fuzzyMatch("عايز شقة في التجمع", propertyTypes)).toBe("شقة");
    expect(fuzzyMatch("محتاج فيلا كبيرة", propertyTypes)).toBe("فيلا");
  });

  it("matches purposes with spelling variants", () => {
    expect(fuzzyMatch("سكنى", purposes)).toBe("سكني");
    expect(fuzzyMatch("ايجار", purposes)).toBe("إيجار");
    expect(fuzzyMatch("استثمارى", purposes)).toBe("استثماري");
  });

  it("returns null when nothing is close enough", () => {
    expect(fuzzyMatch("كلام عشوائي جدا", propertyTypes, 2)).toBeNull();
    expect(fuzzyMatch("", propertyTypes)).toBeNull();
  });
});
