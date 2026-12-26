// Task 11 — GET /api/portal/value-snapshot?month=YYYY-MM (spec §5.7).
//
// The session tenant's learning-loop value snapshot:
//   { month, answeredInstantlyPct, gapsOpened, gapsClosed, hotLeads }
//
// Pinned here:
//   - 401 without a portal session (requireTenantUser);
//   - a ?tenantId= of another tenant is ignored (session tenant only —
//     Review Focus #5 tenant binding on the new read surface);
//   - the four numbers over seeded gaps + leads + llm_usage rows, with the
//     month bounds computed exactly like the admin usage handler (Date.UTC
//     day-0 arithmetic — leap February and short months are exact);
//   - month validation identical to the admin handler (400 VALIDATION_FAILED
//     invalid: ["month"], default = current month);
//   - answeredInstantlyPct = 100 when the tenant has zero in-month LLM
//     messages, else max(0, round(100 * (1 - gapsOpened / messages))).

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import {
  closeKnowledgeGap,
  createKnowledgeGap,
  createTenant,
  createTenantUser,
  resetMockDb,
  saveLead,
} from "./helpers/mock-db.js";
import { memoryStoreState } from "../lib/memory-store.js";
import {
  createSessionToken,
  getPortalCookieName,
} from "../lib/portal-auth.js";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

let server;
let baseUrl;
let cookieA;
let cookieB;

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
});

async function getSnapshot(query, cookie) {
  const url = `${baseUrl}/api/portal/value-snapshot${query || ""}`;
  const res = await fetch(url, cookie ? { headers: { cookie } } : undefined);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

// Pin a stored lead's created_at (the handler reads the stored timestamp's
// first 10 characters — the same date string the admin handlers filter on).
function pinLeadCreated(id, createdAt) {
  const row = memoryStoreState.leads.find((lead) => lead.id === id);
  expect(row).toBeTruthy();
  row.created_at = new Date(createdAt);
}

function pinGapTimes(id, { createdAt, closedAt }) {
  const row = memoryStoreState.knowledgeGaps.find((gap) => gap.id === id);
  expect(row).toBeTruthy();
  if (createdAt) row.created_at = new Date(createdAt);
  if (closedAt !== undefined) row.closed_at = closedAt === null ? null : new Date(closedAt);
}

async function seedDecember2026() {
  // Tenant A gaps: three opened inside 2026-12 (one of them closed inside
  // the month) plus one opened in November that must never count.
  const a1 = await createKnowledgeGap({ tenantId: TENANT_A, question: "A1" });
  const a2 = await createKnowledgeGap({ tenantId: TENANT_A, question: "A2" });
  const a3 = await createKnowledgeGap({ tenantId: TENANT_A, question: "A3" });
  const aNovember = await createKnowledgeGap({ tenantId: TENANT_A, question: "A-Nov" });
  const b1 = await createKnowledgeGap({ tenantId: TENANT_B, question: "B1" });
  pinGapTimes(a1.id, { createdAt: "2026-12-05T10:00:00.000Z" });
  pinGapTimes(a2.id, { createdAt: "2026-12-10T10:00:00.000Z" });
  pinGapTimes(a3.id, { createdAt: "2026-12-20T10:00:00.000Z" });
  pinGapTimes(aNovember.id, { createdAt: "2026-11-15T10:00:00.000Z" });
  pinGapTimes(b1.id, { createdAt: "2026-12-12T10:00:00.000Z" });
  await closeKnowledgeGap({ tenantId: TENANT_A, gapId: a1.id, answer: "جاوب" });
  pinGapTimes(a1.id, { closedAt: "2026-12-21T10:00:00.000Z" });

  // Tenant A leads: one Hot inside the month, one Cold inside, one Hot from
  // November (out of range). Tenant B keeps one in-month Hot of its own.
  const aHot = await saveLead({
    tenantId: TENANT_A,
    name: "A Hot",
    phone: "01000000101",
    classification: "Hot",
    status: "new",
    score: 80,
    source: "chat",
  });
  const aCold = await saveLead({
    tenantId: TENANT_A,
    name: "A Cold",
    phone: "01000000102",
    classification: "Cold",
    status: "new",
    score: 20,
    source: "chat",
  });
  const aNovemberHot = await saveLead({
    tenantId: TENANT_A,
    name: "A November Hot",
    phone: "01000000103",
    classification: "Hot",
    status: "new",
    score: 95,
    source: "chat",
  });
  const bHot = await saveLead({
    tenantId: TENANT_B,
    name: "B Hot",
    phone: "01000000104",
    classification: "Hot",
    status: "new",
    score: 90,
    source: "chat",
  });
  pinLeadCreated(aHot.id, "2026-12-01T09:00:00.000Z");
  pinLeadCreated(aCold.id, "2026-12-15T09:00:00.000Z");
  pinLeadCreated(aNovemberHot.id, "2026-11-30T23:59:59.000Z");
  pinLeadCreated(bHot.id, "2026-12-20T09:00:00.000Z");

  // LLM usage: tenant A sums 2 + 2 in-month messages; the November row and
  // tenant B's December row must never leak into tenant A's snapshot.
  memoryStoreState.llmUsage.set("tenant-a:2026-12-01", {
    tenantId: TENANT_A,
    date: "2026-12-01",
    tokens: 100,
    messages: 2,
    cost: 0.5,
    byProvider: { openai: 100 },
  });
  memoryStoreState.llmUsage.set("tenant-a:2026-12-15", {
    tenantId: TENANT_A,
    date: "2026-12-15",
    tokens: 50,
    messages: 2,
    cost: 0.25,
    byProvider: {},
  });
  memoryStoreState.llmUsage.set("tenant-a:2026-11-30", {
    tenantId: TENANT_A,
    date: "2026-11-30",
    tokens: 999,
    messages: 99,
    cost: 9.99,
    byProvider: {},
  });
  memoryStoreState.llmUsage.set("tenant-b:2026-12-20", {
    tenantId: TENANT_B,
    date: "2026-12-20",
    tokens: 70,
    messages: 50,
    cost: 0.7,
    byProvider: {},
  });
}

describe("GET /api/portal/value-snapshot — authentication and tenant binding", () => {
  it("answers 401 PORTAL_AUTH_REQUIRED without a portal session", async () => {
    const { status, body } = await getSnapshot("?month=2026-12");
    expect(status).toBe(401);
    expect(body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });

  it("does not accept an admin session cookie", async () => {
    const { createSessionToken: createAdminToken } = await import("../lib/admin.js");
    const res = await fetch(`${baseUrl}/api/portal/value-snapshot?month=2026-12`, {
      headers: { cookie: `ys_ai_admin=${createAdminToken()}` },
    });
    expect(res.status).toBe(401);
  });

  it("scopes to the session tenant and ignores a ?tenantId= override", async () => {
    await seedDecember2026();

    const clean = await getSnapshot("?month=2026-12", cookieA);
    expect(clean.status).toBe(200);
    expect(clean.body).toEqual({
      month: "2026-12",
      answeredInstantlyPct: 25,
      gapsOpened: 3,
      gapsClosed: 1,
      hotLeads: 1,
    });

    // The crafted override changes nothing: tenant A's numbers either way.
    const overridden = await getSnapshot(`?month=2026-12&tenantId=${TENANT_B}`, cookieA);
    expect(overridden.status).toBe(200);
    expect(overridden.body).toEqual(clean.body);

    // Tenant B's own session sees only its own data: one gap opened, none
    // closed, 50 in-month messages → round(100 × (1 − 1/50)) = 98, one Hot
    // lead. Tenant A's gaps/usage never leak in.
    const fromB = await getSnapshot("?month=2026-12", cookieB);
    expect(fromB.status).toBe(200);
    expect(fromB.body).toEqual({
      month: "2026-12",
      answeredInstantlyPct: 98,
      gapsOpened: 1,
      gapsClosed: 0,
      hotLeads: 1,
    });
  });
});

describe("GET /api/portal/value-snapshot — the four numbers", () => {
  it("reports 100% instantly-answered when the tenant has zero in-month LLM messages", async () => {
    // No gaps, leads or usage dated in 2025-01 for either tenant.
    const { status, body } = await getSnapshot("?month=2025-01", cookieA);
    expect(status).toBe(200);
    expect(body).toEqual({
      month: "2025-01",
      answeredInstantlyPct: 100,
      gapsOpened: 0,
      gapsClosed: 0,
      hotLeads: 0,
    });
  });

  it("clamps answeredInstantlyPct at 0 when gaps opened exceed the month's messages", async () => {
    // Five gaps opened against a single in-month message → negative raw
    // percentage clamped to 0, never a negative number.
    for (let index = 0; index < 5; index += 1) {
      const gap = await createKnowledgeGap({ tenantId: TENANT_A, question: `Q${index}` });
      pinGapTimes(gap.id, { createdAt: "2026-12-08T10:00:00.000Z" });
    }
    memoryStoreState.llmUsage.set("tenant-a:2026-12-08", {
      tenantId: TENANT_A,
      date: "2026-12-08",
      tokens: 10,
      messages: 1,
      cost: 0.01,
      byProvider: {},
    });

    const { status, body } = await getSnapshot("?month=2026-12", cookieA);
    expect(status).toBe(200);
    expect(body).toMatchObject({ month: "2026-12", answeredInstantlyPct: 0, gapsOpened: 5 });
  });
});

describe("GET /api/portal/value-snapshot — month validation and bounds", () => {
  it("defaults to the current month", async () => {
    const { status, body } = await getSnapshot("", cookieA);
    expect(status).toBe(200);
    expect(body.month).toBe(new Date().toISOString().slice(0, 7));
  });

  it("rejects an invalid month with 400 VALIDATION_FAILED exactly like the admin handler", async () => {
    for (const month of ["2026-13", "2026-00", "13-2026", "2026-1", "abc", "202612"]) {
      const { status, body } = await getSnapshot(`?month=${encodeURIComponent(month)}`, cookieA);
      expect(status, month).toBe(400);
      expect(body.error.code, month).toBe("VALIDATION_FAILED");
      expect(body.error.invalid, month).toEqual(["month"]);
    }
  });

  it("counts leap-day and month-boundary rows with the admin handler's Date.UTC bounds", async () => {
    // February 2024 has 29 days: the 29th counts for 2024-02, never for
    // 2024-03 (and vice versa for the March 1st row).
    const februaryGap = await createKnowledgeGap({ tenantId: TENANT_A, question: "Feb gap" });
    pinGapTimes(februaryGap.id, { createdAt: "2024-02-29T23:59:59.000Z" });
    const februaryLead = await saveLead({
      tenantId: TENANT_A,
      name: "Feb Hot",
      phone: "01000000201",
      classification: "Hot",
      status: "new",
      score: 90,
      source: "chat",
    });
    pinLeadCreated(februaryLead.id, "2024-02-29T23:00:00.000Z");
    memoryStoreState.llmUsage.set("tenant-a:2024-02-29", {
      tenantId: TENANT_A,
      date: "2024-02-29",
      tokens: 60,
      messages: 6,
      cost: 0.6,
      byProvider: {},
    });
    memoryStoreState.llmUsage.set("tenant-a:2024-03-01", {
      tenantId: TENANT_A,
      date: "2024-03-01",
      tokens: 30,
      messages: 3,
      cost: 0.3,
      byProvider: {},
    });

    const february = await getSnapshot("?month=2024-02", cookieA);
    expect(february.status).toBe(200);
    // round(100 * (1 - 1/6)) = 83 — the Feb 29 row is inside the bounds.
    expect(february.body).toEqual({
      month: "2024-02",
      answeredInstantlyPct: 83,
      gapsOpened: 1,
      gapsClosed: 0,
      hotLeads: 1,
    });

    const march = await getSnapshot("?month=2024-03", cookieA);
    expect(march.body).toEqual({
      month: "2024-03",
      answeredInstantlyPct: 100,
      gapsOpened: 0,
      gapsClosed: 0,
      hotLeads: 0,
    });
  });
});