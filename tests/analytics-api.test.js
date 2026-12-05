import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb, saveLead } from "./helpers/mock-db.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

beforeAll(async () => {
  resetMockDb();
  const leads = [
    { name: "New Hot", phone: "01000000001", classification: "Hot", status: "new", source: "chat", location: "التجمع" },
    { name: "Contacted Warm", phone: "01000000002", classification: "Warm", status: "contacted", source: "widget", location: "زايد" },
    { name: "Qualified Cold", phone: "01000000003", classification: "Cold", status: "qualified", source: "chat", location: "المعادي" },
    { name: "Won Hot", phone: "01000000004", classification: "Hot", status: "won", source: "widget", location: "التجمع" },
    { name: "Lost", phone: "01000000005", classification: "Unqualified", status: "lost", source: "chat", location: "6 أكتوبر" },
  ];
  for (const lead of leads) {
    await saveLead(lead);
  }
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

async function getJson(path) {
  const res = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return res.json();
}

describe("Phase 3 analytics APIs", () => {
  it("requires admin auth", async () => {
    for (const path of [
      "/api/analytics/overview",
      "/api/analytics/leads-by-day",
      "/api/analytics/leads-by-source",
      "/api/analytics/conversion-funnel",
      "/api/analytics/export",
    ]) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(401);
    }
  });

  it("returns an overview with totals, statuses, sources and a filled daily series", async () => {
    const body = await getJson("/api/analytics/overview?days=7");
    expect(body.totals.leads).toBe(5);
    expect(body.totals.hot).toBe(2);
    expect(body.totals.won).toBe(1);
    expect(body.totals.conversionRate).toBe(20);
    expect(body.byStatus).toEqual({ new: 1, contacted: 1, qualified: 1, won: 1, lost: 1 });
    expect(body.bySource).toEqual({ chat: 3, widget: 2 });
    expect(body.byDay).toHaveLength(7);
    expect(body.byDay.at(-1).count).toBe(5);
    expect(body.range.days).toBe(7);
  });

  it("returns a zero-filled leads-by-day series", async () => {
    const body = await getJson("/api/analytics/leads-by-day?days=7");
    expect(body.series).toHaveLength(7);
    expect(body.series.reduce((sum, item) => sum + item.count, 0)).toBe(5);
  });

  it("returns a sorted source breakdown with percentages", async () => {
    const body = await getJson("/api/analytics/leads-by-source?days=7");
    expect(body.total).toBe(5);
    expect(body.sources[0]).toEqual({ source: "chat", count: 3, percentage: 60 });
    expect(body.sources[1]).toEqual({ source: "widget", count: 2, percentage: 40 });
  });

  it("returns a cumulative conversion funnel", async () => {
    const body = await getJson("/api/analytics/conversion-funnel?days=7");
    const byStage = Object.fromEntries(body.funnel.map((item) => [item.stage, item.count]));
    expect(byStage.leads).toBe(5);
    expect(byStage.contacted).toBe(4);
    expect(byStage.qualified).toBe(2);
    expect(byStage.won).toBe(1);
    expect(body.funnel[0].rate).toBe(100);
  });

  it("exports filtered leads as a BOM-prefixed CSV attachment", async () => {
    const res = await fetch(`${baseUrl}/api/analytics/export?days=7`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(bytes);
    expect(csv).toContain("Timestamp,Name,Phone");
    expect(csv).toContain("ContactedAt,StatusChangedAt,HandoffStatus,HandoffSentAt");
    expect(csv).toContain("Won Hot");
    expect(csv).toContain("Lost");
  });

  it("filters the overview by tenant", async () => {
    const body = await getJson("/api/analytics/overview?days=7&tenantId=demo");
    expect(body.totals.leads).toBe(5);
  });
});
