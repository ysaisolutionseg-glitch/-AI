import { describe, it, expect } from "vitest";
import { buildLeadsCSV } from "../public/csv.js";

describe("public/csv — leads CSV export", () => {
  it("returns a header row followed by one row per lead", () => {
    const leads = [
      { Timestamp: "2026-11-29T10:00:00.000Z", Name: "Ahmed", Phone: "01008920677", PropertyType: "شقة", Purpose: "سكني", Budget: 3000000, Location: "التجمع الخامس", Score: 90, Classification: "Hot", Status: "New Lead", Summary: "مميز" },
    ];
    const csv = buildLeadsCSV(leads);
    expect(csv).toContain("Timestamp,Name,Phone,PropertyType,Purpose,Budget,Location,Score,Classification,Status,Summary");
    expect(csv).toContain("2026-11-29T10:00:00.000Z,Ahmed,01008920677");
  });

  it("escapes cells containing commas or quotes", () => {
    const leads = [
      { Timestamp: "2026-11-29T10:00:00.000Z", Name: 'Ahmed "The Best" Ali', Phone: "01008920677", PropertyType: "شقة", Purpose: "سكني", Budget: 3000000, Location: "التجمع الخامس", Score: 90, Classification: "Hot", Status: "New Lead", Summary: "hello, world" },
    ];
    const csv = buildLeadsCSV(leads);
    expect(csv).toContain('"Ahmed ""The Best"" Ali"');
    expect(csv).toContain('"hello, world"');
  });

  it("prepends a UTF-8 BOM for Excel Arabic support", () => {
    const csv = buildLeadsCSV([]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });
});
