import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

vi.mock("../lib/rate-limit-store.js", () => ({
  createRateLimitStore: vi.fn(() => ({
    localKeys: true,
    increment: vi.fn(async () => ({ totalHits: 1, resetTime: new Date() })),
    decrement: vi.fn(async () => 0),
    resetKey: vi.fn(async () => {}),
    assertReady: vi.fn(async () => {}),
  })),
  getSharedRedisClient: vi.fn(() => null),
  validateProductionRedisConfig: vi.fn(),
}));

import { app } from "../src/server.js";
import { getSharedRedisClient } from "../lib/rate-limit-store.js";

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
    const dbModule = await import("../lib/database.js");
    const testConnectionSpy = vi.spyOn(dbModule, "testConnection");

    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("uptime");
    expect(body).toHaveProperty("timestamp");
    expect(body).toHaveProperty("version");

    expect(body).not.toHaveProperty("database");
    expect(body).not.toHaveProperty("tenants");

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
    // Default: Redis is not configured in the test environment.
    getSharedRedisClient.mockReturnValue(null);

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

  it("reports redis connected when the shared client pings", async () => {
    getSharedRedisClient.mockReturnValue({ ping: async () => "PONG" });

    const res = await fetch(`${baseUrl}/api/admin/health`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.redis).toBe("connected");
  });

  it("reports redis disconnected when the ping fails", async () => {
    getSharedRedisClient.mockReturnValue({
      ping: async () => {
        throw new Error("redis is down");
      },
    });

    const res = await fetch(`${baseUrl}/api/admin/health`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.redis).toBe("disconnected");
  });

  it("reports not configured when no Redis client is initialized", async () => {
    getSharedRedisClient.mockReturnValue(null);

    const res = await fetch(`${baseUrl}/api/admin/health`, {
      headers: { cookie: adminCookie },
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.redis).toBe("not configured");
  });
});
