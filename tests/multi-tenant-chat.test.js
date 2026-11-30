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

describe("Phase 6 multi-tenant chat", () => {
  it("applies default greeting for demo tenant chat", async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "مرحبا", clientId: "demo", state: { step: "intro", data: {}, extractedData: {} } }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.reply).toBe("string");
    expect(body.state.step).toBe("name");
  });

  it("applies custom greeting from created tenant", async () => {
    const tenant = createTenant({
      name: "Custom Agency",
      slug: "custom-agency-phase6",
      config: { greeting: "مرحباً في وكالة العقار!" },
      status: "active",
      subscription: "trial",
    });
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "مرحبا", clientId: tenant.id, state: { step: "intro", data: {}, extractedData: {} } }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reply).toBe("مرحباً في وكالة العقار!");
  });
});
