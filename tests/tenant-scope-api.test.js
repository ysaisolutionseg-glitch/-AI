import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { metric } from "@vercel/functions";
import { createSessionToken } from "../lib/admin.js";
import { resetMockDb, saveLead, createTenant, getLeads } from "./helpers/mock-db.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

async function seedLeads() {
  await createTenant({ id: "tenant-a", name: "Tenant A", slug: "tenant-a", templateId: "realestate" });
  await createTenant({ id: "tenant-b", name: "Tenant B", slug: "tenant-b", templateId: "realestate" });
  await saveLead({
    tenantId: "tenant-a",
    name: "A Hot",
    phone: "01000000001",
    classification: "Hot",
    status: "new",
    source: "chat",
    location: "القاهرة",
  });
  await saveLead({
    tenantId: "tenant-a",
    name: "A Warm",
    phone: "01000000002",
    classification: "Warm",
    status: "new",
    source: "widget",
    location: "الجيزة",
  });
  await saveLead({
    tenantId: "tenant-b",
    name: "B Hot",
    phone: "01000000003",
    classification: "Hot",
    status: "new",
    source: "chat",
    location: "الإسكندرية",
  });
  // Legacy lead captured before tenant scoping existed: no tenant requested.
  await saveLead({
    name: "Legacy Lead",
    phone: "01000000004",
    classification: "Cold",
    status: "new",
    source: "chat",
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
  resetMockDb();
  metric.mockClear();
  await seedLeads();
});

async function getJson(path) {
  const res = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /api/leads tenant scoping", () => {
  it("returns only leads of the requested tenant", async () => {
    const body = await getJson("/api/leads?tenantId=tenant-a");
    expect(body.leads).toHaveLength(2);
    expect(body.count).toBe(2);
    expect(body.filteredCount).toBe(2);
    for (const lead of body.leads) {
      expect(lead.tenantId).toBe("tenant-a");
    }
    expect(body.leads.map((lead) => lead.Name).sort()).toEqual(["A Hot", "A Warm"]);
    // The tenant scope is forwarded to the data layer as well.
    expect(getLeads).toHaveBeenCalledWith({ tenantId: "tenant-a" });
  });

  it("returns every lead including the tenant-less legacy one when no scope is requested", async () => {
    const body = await getJson("/api/leads");
    expect(body.leads).toHaveLength(4);
    expect(body.leads.map((lead) => lead.Name)).toContain("Legacy Lead");
    expect(getLeads).toHaveBeenCalledWith({});
  });

  it("keeps the existing classification filter working inside a tenant scope", async () => {
    const body = await getJson("/api/leads?tenantId=tenant-a&classification=Hot");
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Name).toBe("A Hot");
    expect(body.leads[0].Classification).toBe("Hot");
    expect(body.leads[0].tenantId).toBe("tenant-a");
  });

  it("keeps the existing classification filter working without a scope", async () => {
    const body = await getJson("/api/leads?classification=Hot");
    expect(body.leads).toHaveLength(2);
    expect(body.leads.map((lead) => lead.Name).sort()).toEqual(["A Hot", "B Hot"]);
  });

  it("excludes the tenant-less legacy lead when a scope is requested", async () => {
    const body = await getJson("/api/leads?tenantId=tenant-b");
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Name).toBe("B Hot");
    expect(body.leads.map((lead) => lead.Name)).not.toContain("Legacy Lead");
  });
});

describe("GET /api/analytics tenant scoping", () => {
  it("returns only the requested tenant's leads in body.leads and bySource", async () => {
    const body = await getJson("/api/analytics?tenantId=tenant-a");
    expect(body.leads).toHaveLength(2);
    expect(body.count).toBe(2);
    for (const lead of body.leads) {
      expect(lead.tenantId).toBe("tenant-a");
    }
    expect(body.analytics.bySource).toEqual({ chat: 1, widget: 1 });
    expect(body.analytics.funnel.saved).toBe(2);
    expect(getLeads).toHaveBeenCalledWith({ tenantId: "tenant-a" });
  });

  it("returns all leads including the legacy one when no scope is requested", async () => {
    const body = await getJson("/api/analytics");
    expect(body.leads).toHaveLength(4);
    expect(body.analytics.bySource).toEqual({ chat: 3, widget: 1 });
    expect(body.analytics.funnel.saved).toBe(4);
  });
});

describe("scoped request metrics", () => {
  it("emits leads.list and leads.list.duration_ms once with tenant scope tags", async () => {
    const res = await fetch(`${baseUrl}/api/leads?tenantId=tenant-a`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);

    expect(metric).toHaveBeenCalledWith("leads.list", 1, { outcome: "success", scope: "tenant" });
    const listCalls = metric.mock.calls.filter(([name]) => name === "leads.list");
    expect(listCalls).toHaveLength(1);

    const durationCalls = metric.mock.calls.filter(([name]) => name === "leads.list.duration_ms");
    expect(durationCalls).toHaveLength(1);
    const [, value, tags] = durationCalls[0];
    expect(value).toBeTypeOf("number");
    expect(value).toBeGreaterThanOrEqual(0);
    // Exactly two low-cardinality tags; no tenant id or lead data.
    expect(tags).toEqual({ outcome: "success", scope: "tenant" });
  });

  it("emits leads.list with the all scope when no tenantId is requested", async () => {
    const res = await fetch(`${baseUrl}/api/leads`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(metric).toHaveBeenCalledWith("leads.list", 1, { outcome: "success", scope: "all" });
    expect(metric).toHaveBeenCalledWith("leads.list.duration_ms", expect.any(Number), {
      outcome: "success",
      scope: "all",
    });
    expect(metric.mock.calls.filter(([name]) => name === "leads.list")).toHaveLength(1);
  });

  it("emits leads.list with an error outcome when the handler fails", async () => {
    getLeads.mockRejectedValueOnce(new Error("store unavailable"));
    const res = await fetch(`${baseUrl}/api/leads?tenantId=tenant-a`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(500);
    expect(metric).toHaveBeenCalledWith("leads.list", 1, { outcome: "error", scope: "tenant" });
    expect(metric).toHaveBeenCalledWith("leads.list.duration_ms", expect.any(Number), {
      outcome: "error",
      scope: "tenant",
    });
    expect(metric.mock.calls.filter(([name]) => name === "leads.list")).toHaveLength(1);
  });

  it("emits analytics.view and analytics.view.duration_ms once with tenant scope tags", async () => {
    const res = await fetch(`${baseUrl}/api/analytics?tenantId=tenant-a`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);

    expect(metric).toHaveBeenCalledWith("analytics.view", 1, { outcome: "success", scope: "tenant" });
    const viewCalls = metric.mock.calls.filter(([name]) => name === "analytics.view");
    expect(viewCalls).toHaveLength(1);

    const durationCalls = metric.mock.calls.filter(([name]) => name === "analytics.view.duration_ms");
    expect(durationCalls).toHaveLength(1);
    const [, value, tags] = durationCalls[0];
    expect(value).toBeTypeOf("number");
    expect(tags).toEqual({ outcome: "success", scope: "tenant" });
  });

  it("emits analytics.view with the all scope when no tenantId is requested", async () => {
    const res = await fetch(`${baseUrl}/api/analytics`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(metric).toHaveBeenCalledWith("analytics.view", 1, { outcome: "success", scope: "all" });
    expect(metric).toHaveBeenCalledWith("analytics.view.duration_ms", expect.any(Number), {
      outcome: "success",
      scope: "all",
    });
    expect(metric.mock.calls.filter(([name]) => name === "analytics.view")).toHaveLength(1);
  });

  it("emits analytics.view with an error outcome when the handler fails", async () => {
    getLeads.mockRejectedValueOnce(new Error("store unavailable"));
    const res = await fetch(`${baseUrl}/api/analytics`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(500);
    expect(metric).toHaveBeenCalledWith("analytics.view", 1, { outcome: "error", scope: "all" });
    expect(metric).toHaveBeenCalledWith("analytics.view.duration_ms", expect.any(Number), {
      outcome: "error",
      scope: "all",
    });
    expect(metric.mock.calls.filter(([name]) => name === "analytics.view")).toHaveLength(1);
  });

  it("legacy leads have tenantId=null in Postgres but DEFAULT_TENANT_ID in memory; scoped queries exclude both", async () => {
    // This test documents the storage-layer distinction. The mock delegates to
    // memory store which backfills DEFAULT_TENANT_ID, but the mapper contract
    // allows null for Postgres legacy rows. Scoped queries filter them out.
    const body = await getJson("/api/leads?tenantId=tenant-a");
    expect(body.leads).toHaveLength(2);
    for (const lead of body.leads) {
      expect(lead.tenantId).toBe("tenant-a");
    }
    // Unscoped query includes the legacy lead (tenantId backfilled in memory,
    // would be null in Postgres).
    const allBody = await getJson("/api/leads");
    const legacyLead = allBody.leads.find((l) => l.Name === "Legacy Lead");
    expect(legacyLead).toBeTruthy();
    // Scoped query excludes it regardless of tenantId value.
    const scopedBody = await getJson("/api/leads?tenantId=tenant-a");
    expect(scopedBody.leads.find((l) => l.Name === "Legacy Lead")).toBeFalsy();
  });
});
