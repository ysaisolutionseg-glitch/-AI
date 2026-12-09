import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb, createTenant, getTenantById, updateTenant } from "./helpers/mock-db.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

async function request(path, { method = "GET", body, auth = true } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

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
});

describe("POST /api/tenants", () => {
  it("requires an admin session", async () => {
    const { response } = await request("/api/tenants", {
      method: "POST",
      auth: false,
      body: { name: "Cairo Dental Clinic" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a payload without a name", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: {},
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.missing).toEqual(["name"]);
  });

  it("creates a tenant, derives the slug and returns the embed code", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic" },
    });
    expect(response.status).toBe(201);
    expect(json.tenant.name).toBe("Cairo Dental Clinic");
    expect(json.tenant.slug).toBe("cairo-dental-clinic");
    expect(json.tenant.status).toBe("active");
    expect(json.tenant.subscription).toBe("trial");
    expect(json.tenant.templateId).toBe("realestate");
    expect(json.embedCode).toContain("/widget/embed.js");
    expect(json.embedCode).toContain(`data-bot-id="${json.tenant.slug}"`);
  });

  it("returns 409 when an explicitly supplied slug already exists", async () => {
    const first = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental", slug: "cairo-dental" },
    });
    expect(first.response.status).toBe(201);

    const second = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Branch", slug: "cairo-dental" },
    });
    expect(second.response.status).toBe(409);
    expect(second.json.error.code).toBe("SLUG_TAKEN");
    expect(second.json.error.slug).toBe("cairo-dental");
  });

  it("creates a non-empty slug for an Arabic-only name", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "عيادة القاهرة لطب الأسنان" },
    });
    expect(response.status).toBe(201);
    expect(typeof json.tenant.slug).toBe("string");
    expect(json.tenant.slug.length).toBeGreaterThan(0);
    expect(json.embedCode).toContain(json.tenant.slug);
  });

  it("rejects an unknown template id", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", templateId: "nope" },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("INVALID_TEMPLATE");
    expect(Array.isArray(json.error.available)).toBe(true);
    expect(json.error.available).toContain("realestate");
  });

  it("rejects a non-hex primary colour", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", config: { primaryColor: "red" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["primaryColor"]);
  });

  it("rejects a javascript: logo url", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", config: { logo: "javascript:alert(1)" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["logo"]);
  });

  it("rejects malformed allowed origins", async () => {
    const { response, json } = await request("/api/tenants", {
      method: "POST",
      body: { name: "Cairo Dental Clinic", allowedOrigins: ["not-a-url"] },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toContain("not-a-url");
  });
});

describe("PATCH /api/tenants/:id", () => {
  it("merges branding into the stored config without dropping secrets", async () => {
    const seeded = await createTenant({
      name: "Seeded",
      slug: "seeded",
      config: { webhookSecret: "s3cret", webhookUrl: "https://hook.test" },
    });
    const { response, json } = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { config: { primaryColor: "#112233" } },
    });
    expect(response.status).toBe(200);
    expect(json.tenant.config.webhookSecret).toBe("s3cret");
    expect(json.tenant.config.webhookUrl).toBe("https://hook.test");
    expect(json.tenant.config.primaryColor).toBe("#112233");

    // The route must send the complete merged config, not just the patch.
    const patchCall = updateTenant.mock.calls.find(
      ([id]) => id === seeded.id,
    );
    expect(patchCall).toBeTruthy();
    expect(patchCall[1].config.webhookSecret).toBe("s3cret");
    expect(patchCall[1].config.webhookUrl).toBe("https://hook.test");

    const stored = await getTenantById(seeded.id);
    expect(stored.config.webhookSecret).toBe("s3cret");
    expect(stored.config.webhookUrl).toBe("https://hook.test");
    expect(stored.config.primaryColor).toBe("#112233");
  });

  it("rejects unknown keys inside config", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const { response, json } = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { config: { unknownKey: "x" } },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.invalid).toEqual(["unknownKey"]);
  });

  it("returns 404 for an unknown tenant", async () => {
    const { response, json } = await request("/api/tenants/no-such-tenant", {
      method: "PATCH",
      body: { name: "Renamed" },
    });
    expect(response.status).toBe(404);
    expect(json.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("suspends a tenant and hides its widget config", async () => {
    const seeded = await createTenant({ name: "Seeded", slug: "seeded" });
    const patch = await request(`/api/tenants/${seeded.id}`, {
      method: "PATCH",
      body: { status: "suspended" },
    });
    expect(patch.response.status).toBe(200);
    expect(patch.json.tenant.status).toBe("suspended");

    const widget = await request(`/api/widget/${seeded.id}`, { auth: false });
    expect(widget.response.status).toBe(404);
    expect(widget.json.error.code).toBe("TENANT_NOT_FOUND");
  });
});
