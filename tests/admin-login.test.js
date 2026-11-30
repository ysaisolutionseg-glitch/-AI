import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/sheets.js", () => ({
  saveLead: vi.fn(async () => ({ success: true, row: 2 })),
  getLeads: vi.fn(async () => ({ leads: [], count: 0 })),
  getLead: vi.fn(async () => ({ lead: null })),
  updateLeadRow: vi.fn(async () => ({ success: true, lead: {} })),
  updateLeadStatus: vi.fn(async () => ({ success: true })),
  appendConversation: vi.fn(async () => ({ success: true })),
  LEADS_SHEET: "Leads",
  CONVERSATIONS_SHEET: "Conversations",
}));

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

describe("Phase 4 admin login", () => {
  it("rejects wrong password", async () => {
    const res = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong" }),
    });
    expect(res.status).toBe(401);
  });

  it("accepts correct password and sets session cookie", async () => {
    const res = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeTruthy();
  });
});
