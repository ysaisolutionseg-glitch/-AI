import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { app } from "../src/server.js";

let server;
let baseUrl;
let adminCookie;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;

  // Seed an admin session cookie (state-changing routes require an authenticated
  // browser-like session; the cookie is what a CSRF attacker would rely on).
  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  expect(login.status).toBe(200);
  adminCookie = login.headers.get("set-cookie") || "";
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("admin CSRF / split-CORS origin check", () => {
  // POST /api/admin/logout is state-changing and mounted under /api/admin, so
  // it runs through adminOriginCheck without touching the database.
  async function logout(origin) {
    const headers = { cookie: adminCookie };
    if (origin) headers.origin = origin;
    return fetch(`${baseUrl}/api/admin/logout`, { method: "POST", headers });
  }

  it("rejects a tenant-registered origin on a state-changing admin route (403, no credentials)", async () => {
    const res = await logout("https://tenant-registered.example");
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("ORIGIN_FORBIDDEN");
    // No Access-Control-Allow-Credentials: a cross-origin tenant origin must
    // not be treated as a credentialed platform client.
    expect(res.headers.get("access-control-allow-credentials")).not.toBe("true");
  });

  it("allows a platform origin on a state-changing admin route with credentials", async () => {
    const res = await logout("http://localhost:3000");
    expect(res.status).not.toBe(403);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("allows an absent Origin (server-to-server / curl) on admin routes", async () => {
    const res = await logout(undefined);
    expect(res.status).not.toBe(403);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  // /api/channels is a state-changing admin surface (channel test POST), so
  // it runs through adminOriginCheck like /api/admin, /api/portal, etc.
  it("rejects a cross-origin POST on /api/channels (403 ORIGIN_FORBIDDEN)", async () => {
    const res = await fetch(`${baseUrl}/api/channels/telegram/test`, {
      method: "POST",
      headers: {
        cookie: adminCookie,
        origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("ORIGIN_FORBIDDEN");
  });

  it("GET /api/channels still succeeds even with a foreign Origin", async () => {
    // Safe-method GETs skip the origin check (read-only registry listing).
    const res = await fetch(`${baseUrl}/api/channels`, {
      headers: { cookie: adminCookie, origin: "https://evil.example.com" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.channels)).toBe(true);
  });
});
