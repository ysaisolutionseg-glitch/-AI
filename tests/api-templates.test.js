import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";

let server;
let baseUrl;
let cookie;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  const raw = login.headers.get("set-cookie") || "";
  cookie = raw.split(";")[0];
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("Phase 2 template catalogue API", () => {
  it("GET /api/templates lists every industry template", async () => {
    const res = await fetch(`${baseUrl}/api/templates`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    const ids = body.map((template) => template.id);
    expect(ids).toEqual(
      expect.arrayContaining(["realestate", "clinic", "restaurant", "beauty", "education", "gym"]),
    );
    for (const template of body) {
      expect(template.industry).toBeTruthy();
      expect(template.name).toBeTruthy();
      expect(Array.isArray(template.steps)).toBe(true);
      expect(template.steps.length).toBeGreaterThan(0);
    }
  });

  it("GET /api/templates does not require authentication", async () => {
    const res = await fetch(`${baseUrl}/api/templates`);
    expect(res.status).toBe(200);
  });
});

describe("Phase 2 tenant origin management API", () => {
  it("rejects unauthenticated tenant listing", async () => {
    const res = await fetch(`${baseUrl}/api/tenants`);
    expect(res.status).toBe(401);
  });

  it("lists tenants for an authenticated admin", async () => {
    const res = await fetch(`${baseUrl}/api/tenants`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.tenants)).toBe(true);
    const demo = body.tenants.find((tenant) => tenant.id === "demo");
    expect(demo).toBeTruthy();
    expect(demo.templateId).toBe("realestate");
  });

  it("returns an empty origin list for a new tenant", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/origins`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tenantId).toBe("demo");
    expect(body.allowedOrigins).toEqual([]);
  });

  it("stores allowed origins and reads them back", async () => {
    const origins = ["https://agency.example", "https://shop.example"];
    const put = await fetch(`${baseUrl}/api/tenants/demo/origins`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ origins }),
    });
    expect(put.status).toBe(200);
    const updated = await put.json();
    expect(updated.allowedOrigins).toEqual(origins);

    const get = await fetch(`${baseUrl}/api/tenants/demo/origins`, { headers: { Cookie: cookie } });
    const body = await get.json();
    expect(body.allowedOrigins).toEqual(origins);
  });

  it("normalises an invalid origins payload to an empty list", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/origins`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ origins: "not-an-array" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.allowedOrigins).toEqual([]);
  });

  it("returns 404 for an unknown tenant", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/does-not-exist/origins`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("rejects origins that are not http(s) URLs", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/origins`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ origins: ["javascript:alert(1)"] }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("Phase 2 industry lead capture", () => {
  it("accepts a clinic lead with specialty instead of propertyType", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "demo",
        name: "Mona",
        specialty: "أسنان",
        concern: "ألم في الضرس",
        timePreference: "بكرة",
        phone: "01008920677",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.lead.topicKey).toBe("specialty");
    expect(body.lead.topicValue).toBe("أسنان");
    expect(body.lead.propertyType).toBe("أسنان");
    expect(body.lead.attributes.specialty).toBe("أسنان");
  });

  it("rejects a lead without any industry topic field", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: "demo", name: "Mona", phone: "01008920677" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.missing).toContain("topic");
  });

  it("exposes the tenant template on the widget config", async () => {
    const res = await fetch(`${baseUrl}/api/widget/demo`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.templateId).toBe("realestate");
    expect(body.industry).toBe("real-estate");
    expect(body.requiredLeadFields).toContain("propertyType");
  });
});

describe("Phase 2 tenant template selection API", () => {
  it("switches the tenant template and mirrors the industry", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ templateId: "clinic" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tenant.templateId).toBe("clinic");
    expect(body.tenant.industry).toBe("clinic");

    const config = await fetch(`${baseUrl}/api/widget/demo`);
    const configBody = await config.json();
    expect(configBody.templateId).toBe("clinic");
    expect(configBody.requiredLeadFields).toContain("specialty");
  });

  it("rejects an unknown template id", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ templateId: "spaceship" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_TEMPLATE");
  });

  it("rejects an empty patch", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});
