import { describe, it, expect } from "vitest";
import {
  MAX_TENANT_NAME_LENGTH,
  MAX_SLUG_LENGTH,
  BRANDING_CONFIG_KEYS,
  deriveSlug,
  findAvailableSlug,
  isValidHexColor,
  isValidLogoUrl,
  isValidOrigin,
  validateBrandingConfig,
  validateAllowedOrigins,
  mergeBrandingConfig,
  buildEmbedCode,
  normalizeCreateTenantInput,
  normalizeUpdateTenantInput,
} from "../lib/tenant-onboarding.js";

describe("lib/tenant-onboarding — constants", () => {
  it("exposes the tenant name and slug limits", () => {
    expect(MAX_TENANT_NAME_LENGTH).toBe(120);
    expect(MAX_SLUG_LENGTH).toBe(60);
  });

  it("exposes the branding allowlist", () => {
    expect(BRANDING_CONFIG_KEYS).toEqual([
      "primaryColor",
      "accentColor",
      "greeting",
      "logo",
      "phone",
      "email",
    ]);
  });
});

describe("lib/tenant-onboarding — deriveSlug", () => {
  it("derives a kebab-case slug from a Latin name", () => {
    expect(deriveSlug("Cairo Dental")).toBe("cairo-dental");
  });

  it("joins every word of the name with a dash", () => {
    // The rule is "lowercase → whitespace runs become dashes → strip
    // everything outside [a-z0-9-] → collapse dashes → trim dashes", so a
    // three-word name keeps all three words.
    expect(deriveSlug("Cairo Dental Clinic")).toBe("cairo-dental-clinic");
  });

  it("falls back to \"client\" when the name has no Latin characters", () => {
    expect(deriveSlug("عيادة القاهرة")).toBe("client");
  });

  it("collapses whitespace runs and trims dashes", () => {
    expect(deriveSlug("  A  B  ")).toBe("a-b");
  });

  it("strips punctuation and collapses repeated dashes", () => {
    expect(deriveSlug("Cairo!  Dental -- Clinic")).toBe("cairo-dental-clinic");
  });

  it("truncates a long name to the slug limit", () => {
    const slug = deriveSlug("A".repeat(100));
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
  });

  it("never leaves a dangling dash after truncation", () => {
    const slug = deriveSlug(`${"a".repeat(MAX_SLUG_LENGTH - 1)} clinic`);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("falls back to \"client\" for an empty name", () => {
    expect(deriveSlug("")).toBe("client");
    expect(deriveSlug("   ")).toBe("client");
    expect(deriveSlug(undefined)).toBe("client");
  });
});

describe("lib/tenant-onboarding — findAvailableSlug", () => {
  it("returns the base slug when it is free", () => {
    expect(findAvailableSlug("x", [])).toBe("x");
  });

  it("suffixes the base slug until it is free", () => {
    expect(findAvailableSlug("x", ["x"])).toBe("x-2");
    expect(findAvailableSlug("x", ["x", "x-2"])).toBe("x-3");
  });

  it("accepts a Set of taken slugs", () => {
    expect(findAvailableSlug("x", new Set(["x"]))).toBe("x-2");
  });

  it("keeps a suffixed slug within the length limit", () => {
    const base = "a".repeat(MAX_SLUG_LENGTH);
    const taken = [base];
    const slug = findAvailableSlug(base, taken);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.length).toBeGreaterThan(0);
    expect(slug.startsWith("-")).toBe(false);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug.endsWith("-2")).toBe(true);
    expect(taken).not.toContain(slug);
  });

  it("composes the Arabic fallback with the numeric suffix", () => {
    expect(findAvailableSlug(deriveSlug("عيادة القاهرة"), ["client"])).toBe("client-2");
  });

  it("normalizes dirty input (whitespace, case, special chars) like deriveSlug", () => {
    // Dirty input with spaces, uppercase, punctuation should be normalized
    expect(findAvailableSlug("  CAIRO DENTAL  ", [])).toBe("cairo-dental");
    expect(findAvailableSlug("Cairo!  Dental -- Clinic", [])).toBe("cairo-dental-clinic");
    expect(findAvailableSlug("CLINIC", ["clinic"])).toBe("clinic-2");
    // Length limit still applies after normalization
    const longDirty = "  " + "A".repeat(70) + "  ";
    const slug = findAvailableSlug(longDirty, []);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.startsWith("-")).toBe(false);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("lib/tenant-onboarding — value validators", () => {
  it("accepts only #rgb and #rrggbb colours", () => {
    expect(isValidHexColor("#fff")).toBe(true);
    expect(isValidHexColor("#A1B2C3")).toBe(true);
    expect(isValidHexColor("red")).toBe(false);
    expect(isValidHexColor("#12345")).toBe(false);
    expect(isValidHexColor("#12345678")).toBe(false);
  });

  it("rejects a colour written as an rgb() function", () => {
    expect(isValidHexColor("rgb(0,0,0)")).toBe(false);
    expect(validateBrandingConfig({ primaryColor: "rgb(0,0,0)" }).invalid).toEqual(["primaryColor"]);
  });

  it("accepts an empty logo or an absolute http(s) URL", () => {
    expect(isValidLogoUrl("")).toBe(true);
    expect(isValidLogoUrl("https://x.test/a.svg")).toBe(true);
    expect(isValidLogoUrl("http://x.test/a.svg")).toBe(true);
    expect(isValidLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isValidLogoUrl("data:image/svg+xml;base64,AAA")).toBe(false);
    expect(isValidLogoUrl("/logo.svg")).toBe(false);
  });

  it("accepts only http(s) origins", () => {
    expect(isValidOrigin("https://a.test")).toBe(true);
    expect(isValidOrigin("http://a.test")).toBe(true);
    expect(isValidOrigin("ftp://a.test")).toBe(false);
    expect(isValidOrigin("not-a-url")).toBe(false);
  });

  it("rejects non-string values", () => {
    expect(isValidHexColor(undefined)).toBe(false);
    expect(isValidHexColor(123)).toBe(false);
    expect(isValidLogoUrl(null)).toBe(false);
    expect(isValidLogoUrl({})).toBe(false);
    expect(isValidOrigin(null)).toBe(false);
    expect(isValidOrigin(42)).toBe(false);
  });
});

describe("lib/tenant-onboarding — validateBrandingConfig", () => {
  it("reports an invalid colour", () => {
    expect(validateBrandingConfig({ primaryColor: "red" })).toEqual({
      valid: false,
      invalid: ["primaryColor"],
    });
  });

  it("reports an unknown config key", () => {
    expect(validateBrandingConfig({ nope: 1 })).toEqual({
      valid: false,
      invalid: ["nope"],
    });
  });

  it("accepts a complete valid branding config", () => {
    expect(
      validateBrandingConfig({
        primaryColor: "#0EA5E9",
        accentColor: "#F97316",
        greeting: "أهلاً بيك",
        logo: "https://cdn.test/logo.svg",
        phone: "01001234567",
        email: "info@example.com",
      }),
    ).toEqual({ valid: true, invalid: [] });
  });

  it("reports an invalid logo URL", () => {
    expect(validateBrandingConfig({ logo: "javascript:alert(1)" }).invalid).toEqual(["logo"]);
  });

  it("accepts empty string values for the optional branding fields", () => {
    expect(
      validateBrandingConfig({ greeting: "", logo: "", phone: "", email: "" }),
    ).toEqual({ valid: true, invalid: [] });
  });

  it("reports a non-string branding value", () => {
    expect(validateBrandingConfig({ primaryColor: 123 }).invalid).toEqual(["primaryColor"]);
  });

  it("treats a missing config as an empty, valid config", () => {
    expect(validateBrandingConfig(undefined)).toEqual({ valid: true, invalid: [] });
  });

  it("reports over-long greeting, phone and email values", () => {
    expect(validateBrandingConfig({ greeting: "a".repeat(301) }).invalid).toEqual(["greeting"]);
    expect(validateBrandingConfig({ phone: "a".repeat(41) }).invalid).toEqual(["phone"]);
    expect(validateBrandingConfig({ email: "a".repeat(121) }).invalid).toEqual(["email"]);
  });
});

describe("lib/tenant-onboarding — validateAllowedOrigins", () => {
  it("accepts a list of http(s) origins", () => {
    expect(validateAllowedOrigins(["https://a.test", "http://b.test"])).toEqual({
      valid: true,
      invalid: [],
    });
  });

  it("reports every origin that is not http(s)", () => {
    expect(validateAllowedOrigins(["https://a.test", "ftp://b.test"]).invalid).toEqual(["ftp://b.test"]);
  });

  it("rejects a non-array list of origins", () => {
    expect(validateAllowedOrigins("https://a.test")).toEqual({
      valid: false,
      invalid: ["allowedOrigins"],
    });
  });
});

describe("lib/tenant-onboarding — mergeBrandingConfig", () => {
  it("keeps the stored keys that are not branding keys", () => {
    const merged = mergeBrandingConfig(
      { primaryColor: "#111111", webhookSecret: "s" },
      { accentColor: "#222222" },
    );
    expect(merged.webhookSecret).toBe("s");
    expect(merged.primaryColor).toBe("#111111");
    expect(merged.accentColor).toBe("#222222");
  });

  it("never copies a key that is not a branding key", () => {
    const merged = mergeBrandingConfig({ webhookSecret: "s" }, { unknown: 1 });
    expect(merged.webhookSecret).toBe("s");
    expect(merged).not.toHaveProperty("unknown");
  });
});

describe("lib/tenant-onboarding — buildEmbedCode", () => {
  it("builds the widget snippet without brand attributes", () => {
    const code = buildEmbedCode({ slug: "cairo-dental", baseUrl: "https://x.test" });
    expect(code).toContain('data-bot-id="cairo-dental"');
    expect(code).toContain("/widget/embed.js");
    expect(code).not.toContain("data-primary-color");
    expect(code).not.toContain("data-accent-color");
    expect(code).toBe('<script src="https://x.test/widget/embed.js" data-bot-id="cairo-dental"></script>');
  });
});

describe("lib/tenant-onboarding — normalizeCreateTenantInput", () => {
  it("reports a missing name", () => {
    const result = normalizeCreateTenantInput({});
    expect(result.ok).toBe(false);
    expect(result.errors.missing).toEqual(["name"]);
    expect(result.errors.invalid).toEqual([]);
  });

  it("reports an invalid logo URL", () => {
    const result = normalizeCreateTenantInput({ name: "A", config: { logo: "javascript:x" } });
    expect(result.ok).toBe(false);
    expect(result.errors.invalid).toEqual(["logo"]);
  });

  it("rejects an unknown config key on create, like on update", () => {
    const result = normalizeCreateTenantInput({ name: "A", config: { webhookUrl: "x" } });
    expect(result.ok).toBe(false);
    expect(result.errors.invalid).toEqual(["webhookUrl"]);
  });

  it("returns a filtered config and the defaults on the happy path", () => {
    const result = normalizeCreateTenantInput({
      name: "Cairo Dental",
      config: { primaryColor: "#0EA5E9", greeting: "أهلاً بيك" },
    });
    expect(result.ok).toBe(true);
    expect(result.value.name).toBe("Cairo Dental");
    expect(result.value.templateId).toBe("realestate");
    expect(result.value.status).toBe("active");
    expect(result.value.allowedOrigins).toEqual([]);
    expect(result.value.config).toEqual({ primaryColor: "#0EA5E9", greeting: "أهلاً بيك" });
    expect(result.value).not.toHaveProperty("slug");
  });

  it("keeps an operator supplied slug in lower case", () => {
    const result = normalizeCreateTenantInput({ name: "Cairo Dental", slug: "Cairo-Dental" });
    expect(result.ok).toBe(true);
    expect(result.value.slug).toBe("cairo-dental");
  });

  it("treats whitespace-only slug as omitted (auto-derivation)", () => {
    const result = normalizeCreateTenantInput({ name: "Cairo Dental", slug: "   " });
    expect(result.ok).toBe(true);
    expect(result.value).not.toHaveProperty("slug");
  });

  it("treats empty string slug as omitted (auto-derivation)", () => {
    const result = normalizeCreateTenantInput({ name: "Cairo Dental", slug: "" });
    expect(result.ok).toBe(true);
    expect(result.value).not.toHaveProperty("slug");
  });

  it("rejects a name longer than the limit", () => {
    const result = normalizeCreateTenantInput({ name: "a".repeat(MAX_TENANT_NAME_LENGTH + 1) });
    expect(result.ok).toBe(false);
    expect(result.errors.invalid).toEqual(["name"]);
  });

  it("rejects an invalid origin and an unknown status", () => {
    const origins = normalizeCreateTenantInput({ name: "A", allowedOrigins: ["not-a-url"] });
    expect(origins.ok).toBe(false);
    expect(origins.errors.invalid).toContain("not-a-url");

    const status = normalizeCreateTenantInput({ name: "A", status: "paused" });
    expect(status.ok).toBe(false);
    expect(status.errors.invalid).toContain("status");
  });
});

describe("lib/tenant-onboarding — normalizeUpdateTenantInput", () => {
  it("reports an unknown config key", () => {
    const result = normalizeUpdateTenantInput({ config: { webhookUrl: "x" } });
    expect(result.ok).toBe(false);
    expect(result.errors.invalid).toEqual(["webhookUrl"]);
  });

  it("returns only the provided fields", () => {
    const result = normalizeUpdateTenantInput({ name: "New Name", status: "suspended" });
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ name: "New Name", status: "suspended" });
  });

  it("ignores unknown top-level keys", () => {
    const result = normalizeUpdateTenantInput({ name: "New Name", slug: "new-slug" });
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ name: "New Name" });
  });

  it("rejects an invalid branding value", () => {
    const result = normalizeUpdateTenantInput({ config: { primaryColor: "red" } });
    expect(result.ok).toBe(false);
    expect(result.errors.invalid).toEqual(["primaryColor"]);
  });
});
