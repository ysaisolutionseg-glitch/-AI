import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { metric } from "@vercel/functions";
import { resetMockDb, createTenant, updateTenant } from "./helpers/mock-db.js";
import { LANDING_COPY, getLandingCopy } from "../lib/landing/copy.js";
import { renderLandingPage } from "../lib/landing/render.js";

let server;
let baseUrl;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

beforeEach(() => {
  resetMockDb();
  metric.mockClear();
});

async function getLanding(slug) {
  const response = await fetch(`${baseUrl}/landing/${slug}`);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { response, text, json };
}

async function seedClinic(overrides = {}) {
  return createTenant({
    name: "Cairo Clinic",
    slug: "cairo-clinic",
    templateId: "clinic",
    config: {
      primaryColor: "#0EA5E9",
      accentColor: "#F59E0B",
      logo: "https://cdn.example.com/logo.png",
      phone: "01001234567",
      email: "hello@cairo-clinic.test",
      webhookSecret: "super-secret-value",
      webhookUrl: "https://hook.example.com/secret",
    },
    ...overrides,
  });
}

describe("GET /landing/:slug", () => {
  it("serves a branded HTML landing page for an active tenant", async () => {
    await seedClinic();
    const { response, text } = await getLanding("cairo-clinic");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") || "").toContain("text/html");
    expect(text).toContain("Cairo Clinic");
    expect(text).toContain("#0EA5E9");
    expect(text).toContain(getLandingCopy("clinic", "Cairo Clinic").headline);
    expect(text).toContain('id="ysa-landing-open"');
    expect(text).toContain("/landing.js");
    expect(text).toContain('data-bot-id="cairo-clinic"');
    expect(text).toContain("/widget/embed.js");
    // Contact block and logo come from the tenant config.
    expect(text).toContain("01001234567");
    expect(text).toContain("hello@cairo-clinic.test");
    expect(text).toContain("https://cdn.example.com/logo.png");
    // The public page must not expose stored secrets.
    expect(text).not.toContain("super-secret-value");
    expect(text).not.toContain("https://hook.example.com/secret");
    // The app-level CSP allows remote brand logos now.
    expect(response.headers.get("content-security-policy") || "").toContain(
      "img-src 'self' data: https:",
    );
  });

  it("returns 404 TENANT_NOT_FOUND for an unknown slug", async () => {
    const { response, json } = await getLanding("unknown-slug");
    expect(response.status).toBe(404);
    expect(json.error.code).toBe("TENANT_NOT_FOUND");
    expect(json.error.message).toBe("عميل غير موجود");
  });

  it("returns 404 for a suspended tenant", async () => {
    const tenant = await seedClinic();
    await updateTenant(tenant.id, { status: "suspended" });
    const { response, json } = await getLanding("cairo-clinic");
    expect(response.status).toBe(404);
    expect(json.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("omits the logo and contact rows when the config values are empty", async () => {
    await createTenant({ name: "Bare Co", slug: "bare-co", templateId: "gym" });
    const { response, text } = await getLanding("bare-co");
    expect(response.status).toBe(200);
    expect(text).not.toMatch(/<img/);
    expect(text).not.toContain("tel:");
    expect(text).toContain(getLandingCopy("gym", "Bare Co").headline);
  });

  it("escapes tenant-supplied values in the HTML", async () => {
    await createTenant({
      name: '<script>alert("x")</script>',
      slug: "evil-co",
      templateId: "beauty",
      config: { phone: '"><img src=x>', email: "" },
    });
    const { response, text } = await getLanding("evil-co");
    expect(response.status).toBe(200);
    expect(text).not.toContain('<script>alert("x")</script>');
    expect(text).toContain("&lt;script&gt;");
    expect(text).not.toContain('"><img src=x>');
  });
});

describe("landing copy", () => {
  it("replaces {name} in the headline", () => {
    const copy = getLandingCopy("clinic", "عيادة");
    expect(copy.headline).toBe("احجز موعدك في عيادة");
    expect(copy.features).toHaveLength(3);
  });

  it("falls back to the realestate entry for an unknown template id", () => {
    expect(getLandingCopy("nope", "X")).toEqual(getLandingCopy("realestate", "X"));
  });

  it("has exactly headline/subheadline/features for every template", () => {
    for (const entry of Object.values(LANDING_COPY)) {
      expect(Object.keys(entry).sort()).toEqual(["features", "headline", "subheadline"]);
      expect(entry.features).toHaveLength(3);
    }
  });
});

describe("renderLandingPage", () => {
  it("renders a full RTL Arabic document driven by brand custom properties", () => {
    const tenant = {
      name: "Test Co",
      slug: "test-co",
      config: { primaryColor: "#123456", accentColor: "#ABCDEF", logo: "", phone: "", email: "" },
    };
    const html = renderLandingPage({
      tenant,
      copy: getLandingCopy("realestate", tenant.name),
      baseUrl: "https://app.example.com",
    });
    expect(html.startsWith('<!DOCTYPE html><html lang="ar" dir="rtl">')).toBe(true);
    expect(html).toContain("--brand-primary: #123456");
    expect(html).toContain("--brand-accent: #ABCDEF");
    expect(html).toContain("تواصل معنا");
    expect(html).toContain('src="https://app.example.com/widget/embed.js"');
    expect(html).toContain('data-bot-id="test-co"');
    expect(html).toContain('src="/landing.js"');
  });
});

describe("landing render validation boundaries", () => {
  const INVALID_LOGOS = [
    "//evil.example.com/logo.png", // protocol-relative
    "/logo.png", // relative
    "logo.png", // bare relative
    "javascript:alert(1)",
    "data:image/png;base64,iVBORw0KGgo=",
    "ftp://example.com/logo.png",
  ];

  it.each(INVALID_LOGOS)("omits the logo <img> for unsafe logo %j", async (logo) => {
    await createTenant({ name: "Logo Co", slug: "logo-co", config: { logo } });
    const { response, text } = await getLanding("logo-co");
    expect(response.status).toBe(200);
    expect(text).not.toMatch(/<img/);
    expect(text).not.toContain(logo);
  });

  it("keeps the logo <img> for an absolute https URL", async () => {
    await createTenant({
      name: "Logo Co",
      slug: "logo-co",
      config: { logo: "https://cdn.example.com/logo.png" },
    });
    const { text } = await getLanding("logo-co");
    expect(text).toContain('<img class="landing-logo" src="https://cdn.example.com/logo.png"');
  });

  it("HTML-escapes special characters in an otherwise valid https logo URL", async () => {
    const logo = 'https://ok.example.com/logo.png"><script>alert(1)</script>';
    await createTenant({ name: "Logo Co", slug: "logo-co", config: { logo } });
    const { response, text } = await getLanding("logo-co");
    expect(response.status).toBe(200);
    // isValidLogoUrl accepts it (absolute https), so it is rendered escaped:
    // the raw attribute breakout must never appear.
    expect(text).not.toContain('"><script>alert(1)</script>');
    expect(text).toContain("&quot;&gt;&lt;script&gt;");
  });

  const INVALID_COLORS = ["#12345", "#1234567", "#12345678", "red", "#fff; background:url(https://evil)", "javascript:alert(1)"];

  it.each(INVALID_COLORS)("falls back to the default primary for %j without CSS injection", (color) => {
    const html = renderLandingPage({
      tenant: { name: "C", slug: "c", config: { primaryColor: color, accentColor: "#F59E0B" } },
      copy: getLandingCopy("realestate", "C"),
      baseUrl: "https://app.example.com",
    });
    expect(html).toContain("--brand-primary: #14b8a6");
    expect(html).not.toContain(color);
  });

  it.each(INVALID_COLORS)("falls back to the default accent for %j", (color) => {
    const html = renderLandingPage({
      tenant: { name: "C", slug: "c", config: { primaryColor: "#0EA5E9", accentColor: color } },
      copy: getLandingCopy("realestate", "C"),
      baseUrl: "https://app.example.com",
    });
    expect(html).toContain("--brand-accent: #f59e0b");
    expect(html).not.toContain(color);
  });

  it("accepts #rgb and #rrggbb colors verbatim", () => {
    const html = renderLandingPage({
      tenant: { name: "C", slug: "c", config: { primaryColor: "#AbC", accentColor: "#0ea5e9" } },
      copy: getLandingCopy("realestate", "C"),
      baseUrl: "https://app.example.com",
    });
    expect(html).toContain("--brand-primary: #AbC");
    expect(html).toContain("--brand-accent: #0ea5e9");
  });
});

describe("landing metrics", () => {
  it("emits landing.view and landing.duration_ms once with a success outcome", async () => {
    await seedClinic();
    const { response } = await getLanding("cairo-clinic");
    expect(response.status).toBe(200);

    expect(metric).toHaveBeenCalledWith("landing.view", 1, { outcome: "success" });
    const viewCalls = metric.mock.calls.filter(([name]) => name === "landing.view");
    expect(viewCalls).toHaveLength(1);

    const durationCalls = metric.mock.calls.filter(([name]) => name === "landing.duration_ms");
    expect(durationCalls).toHaveLength(1);
    const [, value, tags] = durationCalls[0];
    expect(value).toBeTypeOf("number");
    expect(value).toBeGreaterThanOrEqual(0);
    // Exactly one tag; no tenant id/name/slug or other high-cardinality data.
    expect(tags).toEqual({ outcome: "success" });
  });

  it("emits an error outcome for a 404", async () => {
    const { response } = await getLanding("missing-slug");
    expect(response.status).toBe(404);

    expect(metric).toHaveBeenCalledWith("landing.view", 1, { outcome: "error" });
    expect(metric).toHaveBeenCalledWith("landing.duration_ms", expect.any(Number), {
      outcome: "error",
    });
    const viewCalls = metric.mock.calls.filter(([name]) => name === "landing.view");
    expect(viewCalls).toHaveLength(1);
  });
});
