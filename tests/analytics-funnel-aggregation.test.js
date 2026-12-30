// /api/analytics funnel — count-weighted from the aggregated analytics rows.
//
// The funnel used to be computed from the 100-row-capped getLeads page, so
// past 100 leads `saved`/`startedChat`/`completed` silently undercounted. It
// is now derived from the uncapped getLeadsForAnalytics rows (count-weighted,
// with phone-presence aggregation), keeping the response JSON schema 100%
// backward compatible: { visitors, startedChat, completed, saved }.
//
// Real app + real db-service (memory fallback) — leads are seeded through the
// real saveLead, no handler mocks.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { saveLead } from "../lib/db-service.js";
import { resetMemoryStore, memoryStoreState } from "../lib/memory-store.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

// 120 leads (> the 100-row getLeads page cap):
//   80  source "chat"   + phone  -> startedChat, completed
//   25  source "widget" + phone  -> startedChat, completed
//   10  source ""       + phone  -> completed only (no source)
//    5  sources chat(4)/widget(1), no phone -> startedChat only
// => saved 120, visitors/startedChat 110, completed 115.
const TOTAL = 120;
const WITH_SOURCE = 110;
const WITH_PHONE = 115;

async function seedLeads() {
  for (let i = 0; i < 80; i += 1) {
    await saveLead({
      tenantId: "demo",
      name: `Chat Lead ${i}`,
      phone: `0100000${String(i).padStart(3, "0")}`,
      classification: "Hot",
      status: "new",
      source: "chat",
      location: "القاهرة",
    });
  }
  for (let i = 0; i < 25; i += 1) {
    await saveLead({
      tenantId: "demo",
      name: `Widget Lead ${i}`,
      phone: `0110000${String(i).padStart(3, "0")}`,
      classification: "Warm",
      status: "new",
      source: "widget",
      location: "الجيزة",
    });
  }
  for (let i = 0; i < 10; i += 1) {
    await saveLead({
      tenantId: "demo",
      name: `No Source ${i}`,
      phone: `0120000${String(i).padStart(3, "0")}`,
      classification: "Cold",
      status: "new",
      source: "", // empty stays empty (?? does not backfill); falsy -> not startedChat
      location: "الإسكندرية",
    });
  }
  for (let i = 0; i < 4; i += 1) {
    await saveLead({
      tenantId: "demo",
      name: `No Phone Chat ${i}`,
      phone: "",
      classification: "Cold",
      status: "new",
      source: "chat",
      location: "طنطا",
    });
  }
  await saveLead({
    tenantId: "demo",
    name: "No Phone Widget",
    phone: "   ", // whitespace trims to empty -> no phone
    classification: "Cold",
    status: "new",
    source: "widget",
    location: "طنطا",
  });
}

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

beforeEach(async () => {
  resetMemoryStore();
  await seedLeads();
  expect(memoryStoreState.leads.length).toBe(TOTAL);
});

async function getJson(path) {
  const res = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /api/analytics — funnel reflects ALL leads (no 100-row cap)", () => {
  it("counts every seeded lead in the funnel, past the getLeads page cap", async () => {
    const body = await getJson("/api/analytics");

    // The funnel keys stay EXACTLY the legacy shape, with numeric values.
    expect(Object.keys(body.analytics.funnel).sort()).toEqual([
      "completed",
      "saved",
      "startedChat",
      "visitors",
    ]);
    const funnel = body.analytics.funnel;
    for (const value of Object.values(funnel)) {
      expect(typeof value).toBe("number");
    }

    // All 120 leads — not the 100-row page.
    expect(funnel.saved).toBe(TOTAL);
    expect(funnel.startedChat).toBe(WITH_SOURCE);
    expect(funnel.visitors).toBe(WITH_SOURCE);
    expect(funnel.completed).toBe(WITH_PHONE);
  });

  it("keeps body.leads/body.count shape unchanged (count = total, leads = page array)", async () => {
    const body = await getJson("/api/analytics");

    expect(body.count).toBe(TOTAL);
    expect(Array.isArray(body.leads)).toBe(true);
    // The leads list remains the capped page; the funnel is what grew past it.
    expect(body.leads.length).toBeLessThanOrEqual(100);
    expect(body.leads.length).toBeGreaterThan(0);
  });

  it("tenant-scoped analytics carries the same uncapped funnel", async () => {
    const body = await getJson("/api/analytics?tenantId=demo");

    expect(body.count).toBe(TOTAL);
    expect(body.analytics.funnel).toEqual({
      visitors: WITH_SOURCE,
      startedChat: WITH_SOURCE,
      completed: WITH_PHONE,
      saved: TOTAL,
    });
  });
});