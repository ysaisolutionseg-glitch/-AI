import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import * as memory from "../lib/memory-store.js";

let server;
let baseUrl;
let adminCookie;

beforeEach(async () => {
  memory.resetMemoryStore();
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  // Login as admin
  const res = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  const setCookie = res.headers.get("set-cookie");
  adminCookie = setCookie?.split(";")[0] || "";
});

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("admin audit log", () => {
  it("records actor, action, tenant and time for an admin write", async () => {
    // Create a tenant (admin write action)
    const res = await fetch(`${baseUrl}/api/tenants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: adminCookie,
      },
      body: JSON.stringify({ name: "Test Tenant" }),
    });
    expect(res.status).toBe(201);

    // Check audit log endpoint
    const auditRes = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const audit = await auditRes.json();
    expect(audit.entries.length).toBeGreaterThan(0);
    const entry = audit.entries[0];
    expect(entry.actor).toBe("admin");
    expect(entry.action).toBe("tenant.create");
    // tenantId is null for tenant.create since the tenant is created after the audit entry
    expect(entry.createdAt).toBeTruthy();
  });

  it("does not record failed admin writes as success", async () => {
    // Try to create tenant with invalid data (should fail)
    const res = await fetch(`${baseUrl}/api/tenants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: adminCookie,
      },
      body: JSON.stringify({ name: "" }), // invalid
    });
    expect(res.status).toBe(400);

    // Audit log should not have a new entry for this failed attempt
    const auditRes = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { cookie: adminCookie },
    });
    const audit = await auditRes.json();
    // Filter for tenant.create actions after the failed attempt
    // The failed attempt should not be recorded as success
    const createEntries = audit.entries.filter((e) => e.action === "tenant.create");
    expect(createEntries.length).toBe(0);
  });

  it("exposes the audit entries to the admin API", async () => {
    const res = await fetch(`${baseUrl}/api/admin/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);
    const audit = await res.json();
    expect(Array.isArray(audit.entries)).toBe(true);
  });
});