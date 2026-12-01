import { describe, it, expect } from "vitest";
import { TEMPLATES, getTemplate, listTemplateIds } from "../lib/templates/index.js";

describe("lib/templates — registry", () => {
  it("registers all six industry templates", () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual([
      "beauty",
      "clinic",
      "education",
      "gym",
      "realestate",
      "restaurant",
    ]);
  });

  it("exposes the real-estate template as the default (golden) template", () => {
    expect(getTemplate("realestate")).toBeTruthy();
    expect(listTemplateIds()).toContain("realestate");
  });

  it("returns null for unknown template ids", () => {
    expect(getTemplate("does-not-exist")).toBeNull();
  });

  it("gives every template a greeting and question script", () => {
    for (const template of Object.values(TEMPLATES)) {
      expect(template.greeting).toBeTruthy();
      expect(Array.isArray(template.steps)).toBe(true);
      expect(template.steps.length).toBeGreaterThan(0);
    }
  });
});
