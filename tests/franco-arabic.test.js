import { describe, it, expect } from "vitest";
import {
  normalizeFranco,
  normalizeFrancoNamePrefixes,
  FRANCO_TO_ARABIC,
  FRANCO_NAME_PREFIXES,
} from "../lib/franco-arabic.js";

describe("lib/franco-arabic — normalizeFranco", () => {
  it("maps known franco words to their Arabic flow vocabulary", () => {
    expect(normalizeFranco("ismi Ahmed")).toBe("اسمي Ahmed");
    expect(normalizeFranco("shaka")).toBe("شقة");
    expect(normalizeFranco("maskan")).toBe("سكن");
    expect(normalizeFranco("tagamoa khamsa")).toBe("التجمع الخامس");
  });

  it("is case-insensitive for mapped words", () => {
    expect(normalizeFranco("Shaka")).toBe("شقة");
    expect(normalizeFranco("Ismi Ahmed")).toBe("اسمي Ahmed");
    expect(normalizeFranco("TAGAMOA KHAMSA")).toBe("التجمع الخامس");
  });

  it("keeps unknown Latin words and names untouched", () => {
    expect(normalizeFranco("Ahmed")).toBe("Ahmed");
    expect(normalizeFranco("maaya 3 million")).toBe("maaya 3 million");
    expect(normalizeFranco("John Smith")).toBe("John Smith");
  });

  it("returns Arabic and empty input unchanged", () => {
    expect(normalizeFranco("التجمع الخامس")).toBe("التجمع الخامس");
    expect(normalizeFranco("")).toBe("");
    expect(normalizeFranco(null)).toBe("");
    expect(normalizeFranco(undefined)).toBe("");
  });

  it("maps only the name prefixes on the name-step variant", () => {
    expect(normalizeFrancoNamePrefixes("ismi Ahmed")).toBe("اسمي Ahmed");
    expect(normalizeFrancoNamePrefixes("ana Ahmed")).toBe("أنا Ahmed");
    // The name itself is never translated, even when it looks like a word.
    expect(normalizeFrancoNamePrefixes("shaka")).toBe("shaka");
    expect(normalizeFrancoNamePrefixes("villa")).toBe("villa");
  });

  it("keeps the prefix subset inside the full map", () => {
    for (const [key, value] of Object.entries(FRANCO_NAME_PREFIXES)) {
      expect(FRANCO_TO_ARABIC[key]).toBe(value);
    }
  });

  it("only ships unambiguous flow vocabulary in the map", () => {
    // Every mapped Arabic target must be part of the qualification flow copy
    // (name prefixes, property types, purposes or locations) — never free words.
    const allowedTargets = new Set([
      "اسمي",
      "أنا",
      "شقة",
      "فيلا",
      "دوبلكس",
      "تاون هاوس",
      "استوديو",
      "سكن",
      "استثماري",
      "تجاري",
      "إيجار",
      "التجمع",
      "الخامس",
    ]);
    for (const target of Object.values(FRANCO_TO_ARABIC)) {
      expect(allowedTargets.has(target)).toBe(true);
    }
  });
});
