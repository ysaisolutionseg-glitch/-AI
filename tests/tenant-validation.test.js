import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createTenant } from "../lib/tenant.js";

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

const validLead = {
  name: "Ahmed",
  propertyType: "شقة",
  phone: "01008920677",
};

describe("widget tenant validation", () => {
  it("returns a friendly 404 for an unknown tenant", async () => {
    const res = await fetch(`${baseUrl}/api/widget/not-a-tenant`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
    expect(body.error.message).toBeTruthy();
  });

  it("returns 404 for a suspended tenant config", async () => {
    const tenant = await createTenant({ name: "Suspended", slug: "suspended-widget", status: "suspended" });
    const res = await fetch(`${baseUrl}/api/widget/${tenant.id}`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("rejects leads for an unknown tenant with 404", async () => {
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...validLead, clientId: "not-a-tenant" }),
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("rejects leads for a suspended tenant with 404", async () => {
    const tenant = await createTenant({ name: "Suspended 2", slug: "suspended-widget-2", status: "suspended" });
    const res = await fetch(`${baseUrl}/api/widget/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...validLead, clientId: tenant.id }),
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe("TENANT_NOT_FOUND");
  });

  it("never exposes googleSheetId in the public widget config", async () => {
    const res = await fetch(`${baseUrl}/api/widget/demo`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).not.toHaveProperty("googleSheetId");
    expect(body).not.toHaveProperty("webhookSecret");
  });
});
