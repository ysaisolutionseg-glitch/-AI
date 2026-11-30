import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/sheets.js", () => ({
  saveLead: vi.fn(async () => ({ success: true, row: 2 })),
  getLeads: vi.fn(async () => ({ leads: [], count: 0 })),
  getLead: vi.fn(async () => ({ lead: null })),
  updateLeadStatus: vi.fn(async () => ({ success: true })),
  appendConversation: vi.fn(async () => ({ success: true })),
  LEADS_SHEET: "Leads",
  CONVERSATIONS_SHEET: "Conversations",
}));

import { app } from "../src/server.js";
import { getLeads } from "../lib/sheets.js";
import { createSessionToken } from "../lib/admin.js";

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

describe("YS AI Solutions Phase 3 server", () => {
  it("GET /health returns ok", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("uptime");
    expect(body).toHaveProperty("timestamp");
    expect(body).toHaveProperty("version");
    expect(body).toHaveProperty("sheets");
    expect(body).toHaveProperty("tenants");
  });

  it("GET / serves the landing page", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  it("GET /chat-widget.css serves the widget stylesheet", async () => {
    const res = await fetch(`${baseUrl}/chat-widget.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
  });

  it("GET /chat-widget.js serves the widget script", async () => {
    const res = await fetch(`${baseUrl}/chat-widget.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
  });

  it("POST /api/chat runs the mock conversation engine", async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.reply).toBe("string");
    expect(body.state).toBeTruthy();
    expect(body.extracted).toBeTruthy();
    expect(typeof body.isComplete).toBe("boolean");
  });

  it("POST /api/lead rejects leads missing required fields", async () => {
    const res = await fetch(`${baseUrl}/api/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ahmed" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });

  it("POST /api/lead saves the lead and returns score", async () => {
    const res = await fetch(`${baseUrl}/api/lead`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ahmed",
        propertyType: "شقة",
        purpose: "سكني",
        budget: { ready: true, amount: 3000000 },
        location: "التجمع الخامس",
        phone: "01008920677",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.saved).toBe(true);
    expect(body.lead.name).toBe("Ahmed");
    expect(body.score).toBeGreaterThanOrEqual(0);
    expect(["Hot", "Warm", "Cold", "Unqualified"]).toContain(body.classification);
  });

  it("GET /api/leads requires admin auth", async () => {
    const res = await fetch(`${baseUrl}/api/leads`);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("ADMIN_AUTH_REQUIRED");
  });

  it("POST /api/admin/login rejects wrong password", async () => {
    const res = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong" }),
    });
    expect(res.status).toBe(401);
  });

  it("POST /api/admin/login accepts correct password", async () => {
    const res = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeTruthy();
  });

  it("GET /api/leads allows access with a valid admin session", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads`, {
      headers: { cookie: `ys_ai_admin=${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("leads");
    expect(body).toHaveProperty("count");
    expect(getLeads).toBeTruthy();
  });
});
