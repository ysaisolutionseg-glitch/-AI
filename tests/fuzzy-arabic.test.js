import { describe, it, expect } from "vitest";
import {
  normalizeArabic,
  levenshtein,
  fuzzyMatch,
  fuzzyMatchWords,
  propertyTypes,
  purposes,
} from "../lib/fuzzy-arabic.js";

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

describe("lib/fuzzy-arabic — fuzzyMatchWords (word-level location matching)", () => {
  const locations = [
    "التجمع الخامس",
    "الشيخ زايد",
    "العاصمة الإدارية",
    "مدينة نصر",
    "المعادي",
    "المهندسين",
    "أكتوبر",
    "حدائق أكتوبر",
    "غير ذلك",
  ];

  it("canonicalizes a misspelled word inside a multi-word location", () => {
    expect(fuzzyMatchWords("التجمع الخمسه", locations)).toBe("التجمع الخامس");
  });

  it("canonicalizes hamza and ta-marbuta spelling variants", () => {
    expect(fuzzyMatchWords("اكتوبر", locations)).toBe("أكتوبر");
  });

  it("does not fuzzy-match words shorter than 4 characters", () => {
    // "شيخ" (3 chars) is below the fuzzy floor, so the article-less writing
    // stays unmatched rather than guessed.
    expect(fuzzyMatchWords("شيخ زايد", locations)).toBeNull();
  });

  it("prefers the longest fully matched option", () => {
    expect(fuzzyMatchWords("حدائق اكتوبر", locations)).toBe("حدائق أكتوبر");
  });

  it("never canonicalizes a partial mention of an option", () => {
    expect(fuzzyMatchWords("الخمسه", locations)).toBeNull();
    expect(fuzzyMatchWords("مدينة", ["مدينة نصر", "غير ذلك"])).toBeNull();
  });

  it("keeps loose short-word typos unmatched", () => {
    expect(fuzzyMatchWords("غير ده", locations)).toBeNull();
  });

  it("returns null for empty input or no options", () => {
    expect(fuzzyMatchWords("", locations)).toBeNull();
    expect(fuzzyMatchWords("التجمع الخمسه", [])).toBeNull();
    expect(fuzzyMatchWords("التجمع الخمسه", null)).toBeNull();
  });
});
