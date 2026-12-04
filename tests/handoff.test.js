import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb } from "./helpers/mock-db.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

beforeAll(async () => {
  resetMockDb();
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

describe("Phase 3 tenant handoff settings", () => {
  it("requires admin auth", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`);
    expect(res.status).toBe(401);
  });

  it("returns safe defaults", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff).toEqual({
      enabled: false,
      method: "email",
      email: "",
      webhookUrl: "",
      onStatus: "Hot",
    });
  });

  it("updates handoff email settings", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        method: "email",
        email: "sales@example.com",
        onStatus: "Hot",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff.enabled).toBe(true);
    expect(body.handoff.email).toBe("sales@example.com");

    const read = await fetch(`${baseUrl}/api/tenants/demo/handoff`, { headers: { Cookie: cookie } });
    const readBody = await read.json();
    expect(readBody.handoff.enabled).toBe(true);
  });

  it("accepts a public https webhook target", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        enabled: true,
        method: "webhook",
        webhookUrl: "https://93.184.216.34/hooks/lead",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.handoff.method).toBe("webhook");
    expect(body.handoff.webhookUrl).toBe("https://93.184.216.34/hooks/lead");
  });

  it("rejects an unknown method", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ method: "carrier-pigeon" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_HANDOFF_METHOD");
  });

  it("rejects private and non-https webhook targets", async () => {
    for (const webhookUrl of ["http://example.com/hook", "https://127.0.0.1/hook"]) {
      const res = await fetch(`${baseUrl}/api/tenants/demo/handoff`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ webhookUrl, method: "webhook" }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("INVALID_WEBHOOK_URL");
    }
  });

  it("returns 404 for an unknown tenant", async () => {
    const res = await fetch(`${baseUrl}/api/tenants/unknown/handoff`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("TENANT_NOT_FOUND");
  });
});
