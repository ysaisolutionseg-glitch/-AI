import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/sheets.js", () => ({
  saveLead: vi.fn(async () => ({ success: true, row: 2 })),
  getLeads: vi.fn(async () => ({
    leads: [
      { rowNumber: 3, Timestamp: "2026-11-29T10:00:00.000Z", Name: "Ahmed", Phone: "01008920677", PropertyType: "شقة", Purpose: "سكني", Budget: 3000000, Location: "التجمع الخامس", Score: 90, Classification: "Hot", Status: "New Lead" },
      { rowNumber: 2, Timestamp: "2026-11-28T10:00:00.000Z", Name: "Sara", Phone: "01011122233", PropertyType: "فيلا", Purpose: "استثماري", Budget: 5000000, Location: "الشيخ زايد", Score: 70, Classification: "Warm", Status: "Contacted" },
    ],
    count: 2,
  })),
  getLead: vi.fn(async () => ({ lead: null })),
  updateLeadRow: vi.fn(async () => ({ success: true, lead: {} })),
  updateLeadStatus: vi.fn(async () => ({ success: true })),
  appendConversation: vi.fn(async () => ({ success: true })),
  LEADS_SHEET: "Leads",
  CONVERSATIONS_SHEET: "Conversations",
}));

import { app } from "../src/server.js";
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

describe("Phase 4 admin dashboard data", () => {
  it("GET /api/leads returns leads with auth cookie", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(2);
    expect(body.count).toBe(2);
    expect(body).toHaveProperty("filteredCount");
  });

  it("GET /api/leads filters by classification", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?classification=Hot`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Classification).toBe("Hot");
  });

  it("GET /api/leads filters by status", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?status=Contacted`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Status).toBe("Contacted");
  });

  it("GET /api/leads filters by search", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?search=sara`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Name).toBe("Sara");
  });
});
