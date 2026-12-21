import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { memoryStoreState } from "../lib/memory-store.js";
import {
  createTenant,
  createTenantUser,
  resetMockDb,
  saveConversation,
  saveLead,
} from "./helpers/mock-db.js";
import { createSessionToken, getPortalCookieName } from "../lib/portal-auth.js";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

let server;
let baseUrl;
let cookieA;
let cookieB;
let hotLeadAId;
let contactedLeadAId;
let coldLeadAId;
let hotLeadBId;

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

  await createTenant({ id: TENANT_A, name: "Tenant A", slug: "tenant-a", templateId: "realestate" });
  await createTenant({ id: TENANT_B, name: "Tenant B", slug: "tenant-b", templateId: "realestate" });

  // Portal sessions are minted directly from the tenant users (the login
  // route itself is covered by tests/portal-login.test.js). requireTenantUser
  // only verifies the token and loads the active user.
  const userA = await createTenantUser({
    tenantId: TENANT_A,
    email: "owner@a.com",
    passwordHash: "hash-a",
  });
  const userB = await createTenantUser({
    tenantId: TENANT_B,
    email: "owner@b.com",
    passwordHash: "hash-b",
  });
  cookieA = `${getPortalCookieName()}=${createSessionToken({ id: userA.id, tenantId: userA.tenantId })}`;
  cookieB = `${getPortalCookieName()}=${createSessionToken({ id: userB.id, tenantId: userB.tenantId })}`;

  const a1 = await saveLead({
    tenantId: TENANT_A,
    name: "A Hot Lead",
    phone: "01000000001",
    classification: "Hot",
    status: "new",
    score: 80,
    source: "chat",
    location: "القاهرة",
  });
  hotLeadAId = a1.id;

  const a2 = await saveLead({
    tenantId: TENANT_A,
    name: "A Contacted Lead",
    phone: "01000000002",
    classification: "Warm",
    status: "contacted",
    score: 40,
    source: "widget",
    location: "الجيزة",
  });
  contactedLeadAId = a2.id;

  const a3 = await saveLead({
    tenantId: TENANT_A,
    name: "A Cold Lead",
    phone: "01000000003",
    classification: "Cold",
    status: "new",
    score: 20,
    source: "chat",
    location: "طنطا",
  });
  coldLeadAId = a3.id;

  const b1 = await saveLead({
    tenantId: TENANT_B,
    name: "B Hot Lead",
    phone: "01000000004",
    classification: "Hot",
    status: "new",
    score: 90,
    source: "chat",
    location: "الإسكندرية",
  });
  hotLeadBId = b1.id;
});

async function getApi(path, cookie) {
  const res = await fetch(`${baseUrl}${path}`, cookie ? { headers: { cookie } } : undefined);
  return { status: res.status, body: await res.json() };
}

describe("GET /api/portal/leads — tenant-scoped list", () => {
  it("(a) lists only the session tenant's leads with the documented envelope", async () => {
    const { status, body } = await getApi("/api/portal/leads", cookieA);

    expect(status).toBe(200);
    // Exact response shape — the portal UI (Task 7) consumes it verbatim.
    expect(Object.keys(body).sort()).toEqual(["leads", "page", "pageSize", "total"]);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(20);
    expect(body.total).toBe(3);
    expect(body.leads.map((lead) => lead.Name).sort()).toEqual([
      "A Cold Lead",
      "A Contacted Lead",
      "A Hot Lead",
    ]);
    for (const lead of body.leads) {
      expect(lead.tenantId).toBe(TENANT_A);
    }
    expect(body.leads.map((lead) => lead.Name)).not.toContain("B Hot Lead");
    // Same lead shape the admin endpoint returns (mapped lead fields).
    const hot = body.leads.find((lead) => lead.Name === "A Hot Lead");
    expect(hot).toMatchObject({
      id: hotLeadAId,
      tenantId: TENANT_A,
      Name: "A Hot Lead",
      Status: "new",
      Classification: "Hot",
      Score: 80,
      Source: "chat",
    });
  });

  it("scopes tenant B's session to tenant B's leads", async () => {
    const { status, body } = await getApi("/api/portal/leads", cookieB);

    expect(status).toBe(200);
    expect(body.total).toBe(1);
    expect(body.leads.map((lead) => lead.Name)).toEqual(["B Hot Lead"]);
  });

  it("(b) ignores a tenantId query parameter — the session tenant always wins", async () => {
    const { status, body } = await getApi(`/api/portal/leads?tenantId=${TENANT_B}`, cookieA);

    expect(status).toBe(200);
    expect(body.total).toBe(3);
    expect(body.leads.map((lead) => lead.Name).sort()).toEqual([
      "A Cold Lead",
      "A Contacted Lead",
      "A Hot Lead",
    ]);
    for (const lead of body.leads) {
      expect(lead.tenantId).toBe(TENANT_A);
    }
  });

  it("(e) filters by status, minScore and source", async () => {
    // "Hot" is a heat classification — like lib/handoff.js's trigger, the
    // status filter accepts a lifecycle status or a classification.
    const hot = await getApi("/api/portal/leads?status=Hot", cookieA);
    expect(hot.status).toBe(200);
    expect(hot.body.total).toBe(1);
    expect(hot.body.leads.map((lead) => lead.Name)).toEqual(["A Hot Lead"]);

    const contacted = await getApi("/api/portal/leads?status=contacted", cookieA);
    expect(contacted.body.total).toBe(1);
    expect(contacted.body.leads.map((lead) => lead.Name)).toEqual(["A Contacted Lead"]);

    const minScore = await getApi("/api/portal/leads?minScore=60", cookieA);
    expect(minScore.body.total).toBe(1);
    expect(minScore.body.leads.map((lead) => lead.Name)).toEqual(["A Hot Lead"]);

    const source = await getApi("/api/portal/leads?source=widget", cookieA);
    expect(source.body.total).toBe(1);
    expect(source.body.leads.map((lead) => lead.Name)).toEqual(["A Contacted Lead"]);

    const combined = await getApi("/api/portal/leads?status=Hot&minScore=50&source=chat", cookieA);
    expect(combined.body.total).toBe(1);
    expect(combined.body.leads.map((lead) => lead.Name)).toEqual(["A Hot Lead"]);

    // Filters never cross the tenant line: B's Hot lead stays hidden.
    expect(combined.body.leads.map((lead) => lead.Name)).not.toContain("B Hot Lead");
  });

  it("(g) paginates: default 20, clamped to 100, floored at 1, page starts at 1", async () => {
    const page1 = await getApi("/api/portal/leads?pageSize=2&page=1", cookieA);
    expect(page1.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(page1.body.leads).toHaveLength(2);

    const page2 = await getApi("/api/portal/leads?pageSize=2&page=2", cookieA);
    expect(page2.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page2.body.leads).toHaveLength(1);

    // The pages together cover every filtered lead exactly once.
    const names = [...page1.body.leads, ...page2.body.leads].map((lead) => lead.Name).sort();
    expect(names).toEqual(["A Cold Lead", "A Contacted Lead", "A Hot Lead"]);

    // Larger values clamp to the max; smaller values floor at 1.
    const clamped = await getApi("/api/portal/leads?pageSize=500", cookieA);
    expect(clamped.body.pageSize).toBe(100);
    expect(clamped.body.leads).toHaveLength(3);

    const floored = await getApi("/api/portal/leads?pageSize=0", cookieA);
    expect(floored.body.pageSize).toBe(1);
    expect(floored.body.leads).toHaveLength(1);

    const pageZero = await getApi("/api/portal/leads?page=0", cookieA);
    expect(pageZero.body.page).toBe(1);

    const beyond = await getApi("/api/portal/leads?page=99", cookieA);
    expect(beyond.body).toMatchObject({ total: 3, page: 99 });
    expect(beyond.body.leads).toEqual([]);

    // Garbage values fall back to the defaults.
    const invalid = await getApi("/api/portal/leads?pageSize=abc&page=abc", cookieA);
    expect(invalid.body.page).toBe(1);
    expect(invalid.body.pageSize).toBe(20);
  });

  it("(f) rejects requests without a portal session with 401", async () => {
    const list = await getApi("/api/portal/leads");
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("PORTAL_AUTH_REQUIRED");

    const detail = await getApi(`/api/portal/leads/${hotLeadAId}`);
    expect(detail.status).toBe(401);
    expect(detail.body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });
});

describe("GET /api/portal/leads/:id — lead detail + transcript", () => {
  it("(c) returns 404 for another tenant's lead, identical to an unknown id", async () => {
    const cross = await getApi(`/api/portal/leads/${hotLeadBId}`, cookieA);
    const missing = await getApi("/api/portal/leads/00000000-0000-0000-0000-000000000000", cookieA);

    expect(cross.status).toBe(404);
    expect(missing.status).toBe(404);
    // No "exists elsewhere" distinction: byte-identical error bodies.
    expect(cross.body).toEqual(missing.body);
    expect(cross.body.error.code).toBe("LEAD_NOT_FOUND");

    // The same lead is reachable by its own tenant — the 404 is tenant-based.
    const own = await getApi(`/api/portal/leads/${hotLeadBId}`, cookieB);
    expect(own.status).toBe(200);
    expect(own.body.lead.id).toBe(hotLeadBId);
    expect(own.body.lead.tenantId).toBe(TENANT_B);
  });

  it("(d) returns the lead with its conversations ordered by created_at", async () => {
    await saveConversation(hotLeadAId, TENANT_A, "user", "مرحبا");
    await saveConversation(hotLeadAId, TENANT_A, "assistant", "أهلاً بيك");
    await saveConversation(hotLeadAId, TENANT_A, "user", "عايز شقة في التجمع");

    // saveConversation stamps created_at with new Date() at insert time, so
    // pin distinct timestamps in reverse insertion order to make the ordering
    // assertion deterministic (a handler that does not sort fails it).
    const rows = memoryStoreState.conversations.filter((row) => row.lead_id === hotLeadAId);
    rows[0].created_at = new Date("2026-12-01T10:02:00Z");
    rows[1].created_at = new Date("2026-12-01T10:01:00Z");
    rows[2].created_at = new Date("2026-12-01T10:00:00Z");

    // Defense in depth: a transcript row that ever carried another tenant's
    // id must never leave the handler, even hanging off this lead.
    memoryStoreState.conversations.push({
      id: "conv-foreign",
      lead_id: hotLeadAId,
      tenant_id: TENANT_B,
      role: "user",
      message: "foreign row",
      channel: "web",
      external_user_id: null,
      external_message_id: null,
      state: {},
      created_at: new Date("2026-12-01T10:03:00Z"),
    });

    const { status, body } = await getApi(`/api/portal/leads/${hotLeadAId}`, cookieA);

    expect(status).toBe(200);
    // Exact response shape — the portal UI (Task 7) consumes it verbatim.
    expect(Object.keys(body).sort()).toEqual(["conversations", "lead"]);
    expect(body.lead).toMatchObject({ id: hotLeadAId, tenantId: TENANT_A, Name: "A Hot Lead" });
    expect(body.conversations.map((conversation) => conversation.message)).toEqual([
      "عايز شقة في التجمع",
      "أهلاً بيك",
      "مرحبا",
    ]);
    // The foreign-tenant row is excluded.
    expect(body.conversations).toHaveLength(3);
    expect(body.conversations.every((conversation) => conversation.tenantId === TENANT_A)).toBe(true);
    const times = body.conversations.map((conversation) => new Date(conversation.createdAt).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("returns 404 for a lead that does not exist", async () => {
    const { status, body } = await getApi("/api/portal/leads/11111111-1111-1111-1111-111111111111", cookieA);

    expect(status).toBe(404);
    expect(body.error.code).toBe("LEAD_NOT_FOUND");
  });
});