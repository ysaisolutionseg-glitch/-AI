import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { resetMockDb, createTenant } from "./helpers/mock-db.js";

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
});

async function getLeadsList(adminCookie, options = {}) {
  const response = await fetch(`${baseUrl}/api/leads`, {
    headers: { Cookie: adminCookie },
    ...options,
  });
  const json = await response.json().catch(() => null);
  return { response, json };
}

async function seedAdminAndTenant() {
  const tenant = await createTenant({
    name: "Test Tenant",
    slug: "test-tenant",
    templateId: "realestate",
  });
  
  // Create a couple of leads
  await fetch(`${baseUrl}/api/lead`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `tenant=${tenant.id}` },
    body: JSON.stringify({ name: "Lead 1", phone: "0100000001", propertyType: "apartment", purpose: "buy" }),
  });
  await fetch(`${baseUrl}/api/lead`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `tenant=${tenant.id}` },
    body: JSON.stringify({ name: "Lead 2", phone: "0100000002", propertyType: "villa", purpose: "rent" }),
  });
  
  return tenant;
}

async function loginAdmin() {
  const res = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "admin" }),
  });
  const cookie = res.headers.get("set-cookie");
  return cookie;
}

describe("GET /api/leads — rate limiting", () => {
  it("rate limits excessive requests to the leads list and returns JSON", async () => {
    const tenant = await seedAdminAndTenant();
    const adminCookie = await loginAdmin();
    
    // The leads rate limiter allows 60 requests per minute by default.
    // We make 61 rapid requests and expect the 61st to be rate limited.
    const limit = 60;
    let rateLimited = false;
    for (let i = 0; i <= limit; i += 1) {
      const { response, json } = await getLeadsList(adminCookie, { expectJson: i === limit });
      if (response.status === 429) {
        rateLimited = true;
        expect(response.headers.get("content-type") || "").toContain("application/json");
        expect(json.error.code).toBe("RATE_LIMITED");
        expect(json.message).toBe("أرسلت طلبات كثيرة — انتظر قليلاً وحاول مرة أخرى");
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(rateLimited).toBe(true);
  });
});