// Task 8 — admin usage/overview APIs (monthly llm_usage aggregation + platform
// overview). Review Focus #5: a month's totals include every llm_usage row
// dated inside that month (stored UTC YYYY-MM-DD string comparison) and no
// others — rows on the 1st and last day count, adjacent-month rows do not.

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { createSessionToken as createPortalSessionToken, getPortalCookieName } from "../lib/portal-auth.js";
import {
  createTenant,
  getProviderCounts,
  resetMockDb,
  saveLead,
} from "./helpers/mock-db.js";
import { memoryStoreState } from "../lib/memory-store.js";
import { config } from "../lib/config.js";

let server;
let baseUrl;

function adminHeaders() {
  return { cookie: `ys_ai_admin=${createSessionToken()}` };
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

describe("admin usage/overview routes — authentication", () => {
  beforeEach(() => {
    resetMockDb();
  });

  it("rejects GET /api/admin/usage/monthly without an admin cookie", async () => {
    const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=2026-12`);
    expect(res.status).toBe(401);
  });

  it("rejects GET /api/admin/overview without an admin cookie", async () => {
    const res = await fetch(`${baseUrl}/api/admin/overview`);
    expect(res.status).toBe(401);
  });

  it("does not accept a portal session cookie on either admin route", async () => {
    const portalCookie = `${getPortalCookieName()}=${createPortalSessionToken({
      id: "user-1",
      tenantId: "tenant-a",
    })}`;
    const monthly = await fetch(`${baseUrl}/api/admin/usage/monthly`, {
      headers: { cookie: portalCookie },
    });
    expect(monthly.status).toBe(401);
    const overview = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { cookie: portalCookie },
    });
    expect(overview.status).toBe(401);
  });
});

describe("GET /api/admin/usage/monthly", () => {
  beforeEach(async () => {
    resetMockDb();
    getProviderCounts.mockImplementation(async () => ({ total: 0, enabled: 0 }));
    await createTenant({ id: "tenant-a", name: "Tenant A", slug: "tenant-a" });
    await createTenant({ id: "tenant-b", name: "Tenant B", slug: "tenant-b" });
    // tenant-a: three in-month rows (first day, mid month, last day) plus two
    // adjacent-month rows that must never be counted for 2026-12.
    memoryStoreState.llmUsage.set("tenant-a:2026-12-01", {
      tenantId: "tenant-a",
      date: "2026-12-01",
      tokens: 100,
      messages: 2,
      cost: 0.5,
      byProvider: { openai: 100 },
    });
    memoryStoreState.llmUsage.set("tenant-a:2026-12-15", {
      tenantId: "tenant-a",
      date: "2026-12-15",
      tokens: 50,
      messages: 1,
      cost: 0.25,
      byProvider: { openai: 30, groq: 20 },
    });
    memoryStoreState.llmUsage.set("tenant-a:2026-12-31", {
      tenantId: "tenant-a",
      date: "2026-12-31",
      tokens: 10,
      messages: 1,
      cost: 0.05,
      byProvider: { groq: 10 },
    });
    memoryStoreState.llmUsage.set("tenant-a:2026-11-30", {
      tenantId: "tenant-a",
      date: "2026-11-30",
      tokens: 999,
      messages: 99,
      cost: 9.99,
      byProvider: { openai: 999 },
    });
    memoryStoreState.llmUsage.set("tenant-a:2027-01-01", {
      tenantId: "tenant-a",
      date: "2027-01-01",
      tokens: 888,
      messages: 88,
      cost: 8.88,
      byProvider: { groq: 888 },
    });
    // A tenant with usage rows but no tenants row still renders (name "—").
    memoryStoreState.llmUsage.set("tenant-ghost:2026-12-10", {
      tenantId: "tenant-ghost",
      date: "2026-12-10",
      tokens: 7,
      messages: 1,
      cost: 0.01,
      byProvider: {},
    });
  });

  it("aggregates only in-month rows per tenant with merged byProvider and daily caps", async () => {
    const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=2026-12`, {
      headers: adminHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.month).toBe("2026-12");
    expect(body.tenants).toHaveLength(2);
    // Sorted by tenantId ascending: tenant-a before tenant-ghost.
    expect(body.tenants.map((row) => row.tenantId)).toEqual(["tenant-a", "tenant-ghost"]);

    const tenantA = body.tenants[0];
    expect(tenantA.tenantName).toBe("Tenant A");
    expect(tenantA.tokens).toBe(160); // 100 + 50 + 10, adjacent-month rows excluded
    expect(tenantA.messages).toBe(4); // 2 + 1 + 1
    expect(tenantA.cost).toBeCloseTo(0.8, 6); // 0.5 + 0.25 + 0.05
    expect(tenantA.byProvider).toEqual({ openai: 130, groq: 30 });
    expect(tenantA.dailyCap).toEqual({
      tokensLimit: config.ai.maxTokensPerTenantPerDay,
      messagesLimit: config.ai.maxMessagesPerTenantPerDay,
    });

    const ghost = body.tenants[1];
    expect(ghost.tenantName).toBe("—");
    expect(ghost.tokens).toBe(7);

    // Adjacent-month magnitudes never leak into the response.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("999");
    expect(serialized).not.toContain("888");
  });

  it("handles February leap year and short months via the month string only", async () => {
    memoryStoreState.llmUsage.set("tenant-b:2024-02-29", {
      tenantId: "tenant-b",
      date: "2024-02-29",
      tokens: 5,
      messages: 1,
      cost: 0.02,
      byProvider: { openai: 5 },
    });
    memoryStoreState.llmUsage.set("tenant-b:2024-03-01", {
      tenantId: "tenant-b",
      date: "2024-03-01",
      tokens: 6,
      messages: 1,
      cost: 0.03,
      byProvider: { openai: 6 },
    });
    const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=2024-02`, {
      headers: adminHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.month).toBe("2024-02");
    const tenantB = body.tenants.find((row) => row.tenantId === "tenant-b");
    expect(tenantB).toBeTruthy();
    expect(tenantB.tokens).toBe(5); // only 2024-02-29; 2024-03-01 is out of month
  });

  it("rejects an invalid month with 400 VALIDATION_FAILED invalid [month]", async () => {
    for (const month of ["2026-13", "2026-00", "2026-1", "abc", "2026-12-01"]) {
      const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=${encodeURIComponent(month)}`, {
        headers: adminHeaders(),
      });
      expect(res.status, `month=${month}`).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION_FAILED");
      expect(body.error.invalid).toEqual(["month"]);
    }
  });

  it("defaults to the current UTC month when month is missing", async () => {
    resetMockDb();
    await createTenant({ id: "tenant-a", name: "Tenant A", slug: "tenant-a" });
    const thisMonth = new Date().toISOString().slice(0, 7);
    memoryStoreState.llmUsage.set(`tenant-a:${thisMonth}-05`, {
      tenantId: "tenant-a",
      date: `${thisMonth}-05`,
      tokens: 42,
      messages: 3,
      cost: 0.1,
      byProvider: { openai: 42 },
    });
    const res = await fetch(`${baseUrl}/api/admin/usage/monthly`, { headers: adminHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.month).toBe(thisMonth);
    expect(body.tenants).toHaveLength(1);
    expect(body.tenants[0].tokens).toBe(42);
  });

  it("includes a tenant whose in-month rows sum to zero", async () => {
    memoryStoreState.llmUsage.set("tenant-b:2026-12-20", {
      tenantId: "tenant-b",
      date: "2026-12-20",
      tokens: 0,
      messages: 0,
      cost: 0,
      byProvider: {},
    });
    const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=2026-12`, {
      headers: adminHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tenants.map((row) => row.tenantId)).toEqual(["tenant-a", "tenant-b", "tenant-ghost"]);
    const tenantB = body.tenants[1];
    expect(tenantB.tenantName).toBe("Tenant B");
    expect(tenantB.tokens).toBe(0);
    expect(tenantB.messages).toBe(0);
    expect(tenantB.cost).toBe(0);
    expect(tenantB.byProvider).toEqual({});
  });

  it("reports rateLimitedEvents per tenant for in-month events only", async () => {
    // Task 6 (Review Focus #4): the monthly report surfaces how often each
    // tenant hit its daily cap. Only rate_limit_exceeded events dated inside
    // the queried month count — adjacent-month rows and other event types
    // never leak in, and tenants without events still appear with 0.
    const seedEvent = (id, tenantId, eventType, createdAtIso) => {
      memoryStoreState.llmEvents.push({
        id,
        tenant_id: tenantId,
        provider_id: null,
        provider_name: null,
        model: null,
        event_type: eventType,
        detail: "TOKEN_LIMIT_EXCEEDED",
        created_at: new Date(createdAtIso),
      });
    };
    // tenant-a: mid-month plus both inclusive bounds of 2026-12.
    seedEvent("evt-1", "tenant-a", "rate_limit_exceeded", "2026-12-15T12:00:00.000Z");
    seedEvent("evt-2", "tenant-a", "rate_limit_exceeded", "2026-12-01T00:00:00.000Z");
    seedEvent("evt-3", "tenant-a", "rate_limit_exceeded", "2026-12-31T23:59:59.999Z");
    // Never counted: adjacent months, and a different event type in-month.
    seedEvent("evt-before", "tenant-a", "rate_limit_exceeded", "2026-11-30T23:59:59.999Z");
    seedEvent("evt-after", "tenant-a", "rate_limit_exceeded", "2027-01-01T00:00:00.000Z");
    seedEvent("evt-other", "tenant-a", "provider_failure", "2026-12-10T00:00:00.000Z");

    const res = await fetch(`${baseUrl}/api/admin/usage/monthly?month=2026-12`, {
      headers: adminHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const tenantA = body.tenants.find((row) => row.tenantId === "tenant-a");
    expect(tenantA.rateLimitedEvents).toBe(3);
    // tenant-ghost has usage rows but zero events — still appears with 0.
    const ghost = body.tenants.find((row) => row.tenantId === "tenant-ghost");
    expect(ghost.rateLimitedEvents).toBe(0);
  });
});

describe("GET /api/admin/overview", () => {
  beforeEach(async () => {
    resetMockDb();
    getProviderCounts.mockImplementation(async () => ({ total: 0, enabled: 0 }));
    // resetMockDb keeps the seeded default tenant (active); tenant-b is paused.
    await createTenant({ id: "tenant-a", name: "Tenant A", slug: "tenant-a", status: "active" });
    await createTenant({ id: "tenant-b", name: "Tenant B", slug: "tenant-b", status: "paused" });

    // Leads: two today (one Hot ≥60, one Warm <60) and one yesterday.
    const todayKey = new Date().toISOString().slice(0, 10);
    const yesterdayKey = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { id: hotId } = await saveLead({
      tenantId: "tenant-a",
      name: "Hot today",
      phone: "01000000001",
      score: 75,
    });
    const { id: warmId } = await saveLead({
      tenantId: "tenant-a",
      name: "Warm today",
      phone: "01000000002",
      score: 50,
    });
    const { id: oldId } = await saveLead({
      tenantId: "tenant-b",
      name: "Old lead",
      phone: "01000000003",
      score: 95,
    });
    // memory.saveLead stamps created_at = now; pin explicit UTC instants so the
    // today/yesterday split is deterministic (mirrors src/server.js lead date
    // filtering on the stored timestamp string).
    for (const [id, iso] of [
      [hotId, `${todayKey}T08:00:00.000Z`],
      [warmId, `${todayKey}T09:30:00.000Z`],
      [oldId, `${yesterdayKey}T23:30:00.000Z`],
    ]) {
      const row = memoryStoreState.leads.find((lead) => lead.id === id);
      expect(row, `seeded lead ${id}`).toBeTruthy();
      row.created_at = new Date(iso);
    }
  });

  it("returns the exact overview payload in memory mode", async () => {
    const res = await fetch(`${baseUrl}/api/admin/overview`, { headers: adminHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual([
      "activeTenants",
      "dbConnected",
      "hotLeadsToday",
      "leadsToday",
      "providers",
      "schemaVersion",
    ]);
    // Seeded default tenant (active) + tenant-a; tenant-b is paused.
    expect(body.activeTenants).toBe(2);
    expect(body.leadsToday).toBe(2);
    expect(body.hotLeadsToday).toBe(1);
    expect(body.providers).toEqual({ total: 0, enabled: 0 });
    expect(body.dbConnected).toBe(false);
    expect(body.schemaVersion).toBe(0);
  });

  it("reports provider counts from the data layer", async () => {
    getProviderCounts.mockResolvedValue({ total: 3, enabled: 2 });
    const res = await fetch(`${baseUrl}/api/admin/overview`, { headers: adminHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.providers).toEqual({ total: 3, enabled: 2 });
  });

  it("counts only active tenants and hot leads dated today (UTC)", async () => {
    // A second hot lead today and one more warm today shift the counts.
    const todayKey = new Date().toISOString().slice(0, 10);
    const { id: extraId } = await saveLead({
      tenantId: "tenant-a",
      name: "Extra hot",
      phone: "01000000004",
      score: 100,
    });
    const row = memoryStoreState.leads.find((lead) => lead.id === extraId);
    row.created_at = new Date(`${todayKey}T23:59:59.000Z`);

    const res = await fetch(`${baseUrl}/api/admin/overview`, { headers: adminHeaders() });
    const body = await res.json();
    expect(body.leadsToday).toBe(3);
    expect(body.hotLeadsToday).toBe(2);
    expect(body.activeTenants).toBe(2);
  });
});
