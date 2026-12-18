import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";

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

describe("public /health endpoint", () => {
  it("answers without touching the database", async () => {
    // Spy on the database module
    const dbModule = await import("../lib/database.js");
    const testConnectionSpy = vi.spyOn(dbModule, "testConnection");

    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("uptime");
    expect(body).toHaveProperty("timestamp");
    expect(body).toHaveProperty("version");

    // Should not have database, tenants, etc.
    expect(body).not.toHaveProperty("database");
    expect(body).not.toHaveProperty("tenants");

    // testConnection should not have been called
    expect(testConnectionSpy).not.toHaveBeenCalled();

    testConnectionSpy.mockRestore();
  });

  it("exposes no tenant count", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    expect(body).not.toHaveProperty("tenants");
  });
});

describe("admin-protected /api/admin/health endpoint", () => {
  let adminCookie;

  beforeEach(async () => {
    // Login as admin
    const res = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin" }),
    });
    const setCookie = res.headers.get("set-cookie");
    adminCookie = setCookie?.split(";")[0] || "";
  });

  it("requires admin authentication", async () => {
    const res = await fetch(`${baseUrl}/api/admin/health`);
    expect(res.status).toBe(401);
  });

  it("reports database, tenant and schema state", async () => {
    const res = await fetch(`${baseUrl}/api/admin/health`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("database");
    expect(body).toHaveProperty("tenants");
    expect(body).toHaveProperty("redis");
    expect(body).toHaveProperty("schemaVersion");
    expect(body).toHaveProperty("uptime");
    expect(body).toHaveProperty("version");
  });
});