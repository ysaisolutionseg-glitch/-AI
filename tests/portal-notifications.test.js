import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

// The channel handoff result is asserted, not performed: the writer keys off
// `triggered`, so the test controls it directly (no email/webhook traffic).
// The web writer is score-driven and unaffected by this stub.
const { handoffControl } = vi.hoisted(() => ({
  handoffControl: { result: { triggered: false, skipped: true, reason: "disabled" } },
}));

vi.mock("../lib/lead-automation.js", () => ({
  runLeadHandoff: vi.fn(async () => handoffControl.result),
  scheduleLeadFollowups: vi.fn(async () => ({ scheduled: 0, jobs: [] })),
}));

// Keep the real module (the server uses getPing/logSlowRequest); silence the
// logger so the deliberate notification-write-failure test does not pollute
// the output.
vi.mock("../lib/monitoring.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, logError: vi.fn() };
});

import { app } from "../src/server.js";
import { memoryStoreState } from "../lib/memory-store.js";
import {
  createNotification,
  createTenant,
  createTenantUser,
  getLeads,
  markNotificationRead,
  resetMockDb,
} from "./helpers/mock-db.js";
import { createSessionToken, getPortalCookieName } from "../lib/portal-auth.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

let server;
let baseUrl;
let cookieA;
let cookieB;
let cookieDemo;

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
  handoffControl.result = { triggered: false, skipped: true, reason: "disabled" };

  await createTenant({ id: TENANT_A, name: "Tenant A", slug: "tenant-a", templateId: "realestate" });
  await createTenant({ id: TENANT_B, name: "Tenant B", slug: "tenant-b", templateId: "realestate" });

  // Portal sessions are minted directly from the tenant users (the login
  // route itself is covered by tests/portal-login.test.js). requireTenantUser
  // only verifies the token and loads the active user. The "demo" tenant is
  // the seeded default and the one the web/channel flows below run against.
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
  const userDemo = await createTenantUser({
    tenantId: "demo",
    email: "owner@demo.com",
    passwordHash: "hash-demo",
  });
  cookieA = `${getPortalCookieName()}=${createSessionToken({ id: userA.id, tenantId: userA.tenantId })}`;
  cookieB = `${getPortalCookieName()}=${createSessionToken({ id: userB.id, tenantId: userB.tenantId })}`;
  cookieDemo = `${getPortalCookieName()}=${createSessionToken({ id: userDemo.id, tenantId: userDemo.tenantId })}`;
});

async function getApi(path, cookie) {
  const res = await fetch(`${baseUrl}${path}`, cookie ? { headers: { cookie } } : undefined);
  return { status: res.status, body: await res.json() };
}

async function patchApi(path, cookie) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: cookie ? { cookie } : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function postChat(body, headers = {}) {
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", ...headers },
    body: JSON.stringify(body),
  });
  return { response: res, json: await res.json().catch(() => ({})) };
}

// Completed summary state scoring 65 (budget.ready + location + propertyType
// + phone) — the same shape tests/chat-handler.test.js pins as Hot.
const summaryState = {
  step: "summary",
  data: {
    name: "Ahmed",
    propertyType: "شقة",
    purpose: "سكني",
    budget: { ready: true, amount: 3000000 },
    location: "التجمع الخامس",
    phone: "01008920677",
  },
  extractedData: {
    name: "Ahmed",
    propertyType: "شقة",
    purpose: "سكني",
    budget: { ready: true, amount: 3000000 },
    location: "التجمع الخامس",
    phone: "01008920677",
  },
};

// Same completed flow without a ready budget — score 45 (Warm), below the
// Hot threshold of 60.
const coolSummaryState = {
  step: "summary",
  data: {
    name: "Ahmed",
    propertyType: "شقة",
    purpose: "سكني",
    location: "التجمع الخامس",
    phone: "01008920677",
  },
  extractedData: {
    name: "Ahmed",
    propertyType: "شقة",
    purpose: "سكني",
    location: "التجمع الخامس",
    phone: "01008920677",
  },
};

async function runFlow(channel, externalUserId) {
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "مرحبا" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "Ahmed" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, quickReply: "شقة" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "سكني" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "معايا 3 مليون" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "التجمع الخامس" });
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "01008920677" });
  // The optional email step is skipped with one reply.
  await handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "تخطى" });
  return handleChannelMessage({ tenantId: "demo", channel, externalUserId, message: "صح" });
}

// The portal row contract (Task 7 UI): exactly these keys, no tenantId.
const NOTIFICATION_KEYS = [
  "body",
  "channel",
  "createdAt",
  "id",
  "leadId",
  "readAt",
  "title",
  "type",
];

describe("web completion writer — POST /api/chat", () => {
  it("(a) creates one hot_lead notification for a completed Hot lead", async () => {
    const { response, json } = await postChat({ message: "صح", clientId: "demo", state: summaryState });
    expect(response.status).toBe(200);
    expect(json.isComplete).toBe(true);
    expect(json.leadId).toBeTruthy();

    const { status, body } = await getApi("/api/portal/notifications", cookieDemo);
    expect(status).toBe(200);
    // Exact envelope — the portal UI (Task 7) consumes it verbatim.
    expect(Object.keys(body)).toEqual(["notifications"]);
    expect(body.notifications).toHaveLength(1);

    const notification = body.notifications[0];
    // Row key parity — no tenantId leakage in the portal shape.
    expect(Object.keys(notification).sort()).toEqual(NOTIFICATION_KEYS);
    expect(notification.type).toBe("hot_lead");
    expect(notification.leadId).toBe(json.leadId);
    expect(notification.channel).toBe("portal");
    expect(notification.readAt).toBeNull();
    expect(notification.createdAt).toBeTruthy();
    // User-facing copy is natural Egyptian Arabic, not English gibberish.
    expect(notification.title).toContain("عميل ساخن");
    expect(notification.body).toContain("Ahmed");
  });

  it("(a) creates no notification for a completed lead below the Hot threshold", async () => {
    const { response, json } = await postChat({ message: "صح", clientId: "demo", state: coolSummaryState });
    expect(response.status).toBe(200);
    expect(json.isComplete).toBe(true);
    expect(json.leadId).toBeTruthy();

    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(1);
    expect(leads[0].Score).toBeLessThan(60);

    const { body } = await getApi("/api/portal/notifications", cookieDemo);
    expect(body.notifications).toEqual([]);
  });

  it("(a) keeps the chat response intact when the notification write fails", async () => {
    createNotification.mockRejectedValueOnce(new Error("notification write failed"));

    const { response, json } = await postChat({ message: "صح", clientId: "demo", state: summaryState });
    expect(response.status).toBe(200);
    expect(json.isComplete).toBe(true);
    expect(json.leadId).toBeTruthy();

    // The lead itself is still saved ...
    const { leads } = await getLeads({ tenantId: "demo" });
    expect(leads).toHaveLength(1);
    // ... only the notification is missing.
    const { body } = await getApi("/api/portal/notifications", cookieDemo);
    expect(body.notifications).toEqual([]);
  });
});

describe("channel handoff writer — handleChannelMessage", () => {
  it("(b) creates a handoff notification when the handoff fires", async () => {
    handoffControl.result = { triggered: true, success: true };

    const result = await runFlow("telegram", "777");
    expect(result.isComplete).toBe(true);
    expect(result.lead).toBeTruthy();

    const { status, body } = await getApi("/api/portal/notifications", cookieDemo);
    expect(status).toBe(200);
    expect(body.notifications).toHaveLength(1);
    const notification = body.notifications[0];
    expect(notification.type).toBe("handoff");
    expect(notification.leadId).toBe(result.lead.id);
    expect(notification.channel).toBe("portal");
    expect(notification.title).toContain("تحويل");
    expect(notification.body).toContain("Ahmed");
  });

  it("(b) creates no notification when the handoff did not fire", async () => {
    handoffControl.result = { triggered: false, skipped: true, reason: "disabled" };

    const result = await runFlow("telegram", "888");
    expect(result.isComplete).toBe(true);
    expect(result.lead).toBeTruthy();

    const { body } = await getApi("/api/portal/notifications", cookieDemo);
    expect(body.notifications).toEqual([]);
  });
});

describe("GET /api/portal/notifications — tenant-scoped list", () => {
  it("(c) lists newest-first and only the session tenant's rows", async () => {
    const a1 = await createNotification({ tenantId: TENANT_A, type: "system", title: "أول" });
    const a2 = await createNotification({ tenantId: TENANT_A, type: "system", title: "تاني" });
    const a3 = await createNotification({ tenantId: TENANT_A, type: "system", title: "تالت" });
    const b1 = await createNotification({ tenantId: TENANT_B, type: "system", title: "Beta" });

    // Pin distinct creation times so the newest-first assertion is
    // deterministic (same-millisecond inserts have no guaranteed order).
    const rows = new Map(memoryStoreState.notifications.map((row) => [row.id, row]));
    rows.get(a1.id).created_at = new Date("2026-12-01T10:00:00Z");
    rows.get(a2.id).created_at = new Date("2026-12-01T10:01:00Z");
    rows.get(a3.id).created_at = new Date("2026-12-01T10:02:00Z");
    rows.get(b1.id).created_at = new Date("2026-12-01T10:03:00Z");

    // A crafted tenantId query param must not cross the tenant line.
    const { status, body } = await getApi(`/api/portal/notifications?tenantId=${TENANT_B}`, cookieA);

    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["notifications"]);
    expect(body.notifications.map((notification) => notification.id)).toEqual([a3.id, a2.id, a1.id]);
    for (const notification of body.notifications) {
      expect(Object.keys(notification).sort()).toEqual(NOTIFICATION_KEYS);
    }
    expect(body.notifications.map((notification) => notification.id)).not.toContain(b1.id);

    // The same scoping from B's side: B's session sees only B's row.
    const fromB = await getApi("/api/portal/notifications", cookieB);
    expect(fromB.status).toBe(200);
    expect(fromB.body.notifications.map((notification) => notification.id)).toEqual([b1.id]);
  });

  it("(c) honors unreadOnly", async () => {
    const a1 = await createNotification({ tenantId: TENANT_A, type: "system", title: "أول" });
    const a2 = await createNotification({ tenantId: TENANT_A, type: "system", title: "تاني" });
    await markNotificationRead(TENANT_A, a1.id);

    // One unread row left — the order is unambiguous.
    const one = await getApi("/api/portal/notifications?unreadOnly=1", cookieA);
    expect(one.status).toBe(200);
    expect(one.body.notifications.map((n) => n.id)).toEqual([a2.id]);

    const truthy = await getApi("/api/portal/notifications?unreadOnly=true", cookieA);
    expect(truthy.body.notifications.map((n) => n.id)).toEqual([a2.id]);

    const falsy = await getApi("/api/portal/notifications?unreadOnly=0", cookieA);
    expect(falsy.body.notifications).toHaveLength(2);
  });

  it("(c) clamps limit and offset", async () => {
    for (let index = 0; index < 3; index += 1) {
      await createNotification({ tenantId: TENANT_A, type: "system", title: `إشعار ${index}` });
    }

    const limited = await getApi("/api/portal/notifications?limit=2", cookieA);
    expect(limited.body.notifications).toHaveLength(2);

    // Garbage values fall back to the defaults.
    const garbage = await getApi("/api/portal/notifications?limit=abc&offset=abc", cookieA);
    expect(garbage.body.notifications).toHaveLength(3);

    const zeroLimit = await getApi("/api/portal/notifications?limit=0", cookieA);
    expect(zeroLimit.body.notifications).toHaveLength(1);

    const offset = await getApi("/api/portal/notifications?offset=2", cookieA);
    expect(offset.body.notifications).toHaveLength(1);

    const negativeOffset = await getApi("/api/portal/notifications?offset=-5", cookieA);
    expect(negativeOffset.body.notifications).toHaveLength(3);

    const beyond = await getApi("/api/portal/notifications?offset=99", cookieA);
    expect(beyond.body.notifications).toEqual([]);
  });

  it("(c) caps limit at 100", async () => {
    for (let index = 0; index < 105; index += 1) {
      await createNotification({ tenantId: TENANT_A, type: "system", title: `إشعار ${index}` });
    }

    const { body } = await getApi("/api/portal/notifications?limit=500", cookieA);
    expect(body.notifications).toHaveLength(100);
  });
});

describe("GET /api/portal/notifications/unread-count + PATCH read", () => {
  it("(d) counts only unread rows of the session tenant", async () => {
    await createNotification({ tenantId: TENANT_A, type: "system", title: "أول" });
    await createNotification({ tenantId: TENANT_A, type: "system", title: "تاني" });
    const read = await createNotification({ tenantId: TENANT_A, type: "system", title: "تالت" });
    await markNotificationRead(TENANT_A, read.id);
    // Another tenant's unread row must never count here.
    await createNotification({ tenantId: TENANT_B, type: "system", title: "Beta" });

    const { status, body } = await getApi("/api/portal/notifications/unread-count", cookieA);
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["count"]);
    expect(body.count).toBe(2);
  });

  it("(d) marks read idempotently and never touches another tenant's row", async () => {
    const own = await createNotification({ tenantId: TENANT_A, type: "system", title: "أول" });
    const foreign = await createNotification({ tenantId: TENANT_B, type: "system", title: "Beta" });

    const first = await patchApi(`/api/portal/notifications/${own.id}/read`, cookieA);
    expect(first.status).toBe(200);
    expect(Object.keys(first.body)).toEqual(["notification"]);
    expect(first.body.notification.id).toBe(own.id);
    expect(first.body.notification.readAt).toBeTruthy();

    const count = await getApi("/api/portal/notifications/unread-count", cookieA);
    expect(count.body.count).toBe(0);

    // Idempotent: a second PATCH still answers 200 and keeps the read time.
    const second = await patchApi(`/api/portal/notifications/${own.id}/read`, cookieA);
    expect(second.status).toBe(200);
    expect(second.body.notification.id).toBe(own.id);
    expect(second.body.notification.readAt).toBe(first.body.notification.readAt);

    // The foreign row stays unread.
    const foreignRow = memoryStoreState.notifications.find((row) => row.id === foreign.id);
    expect(foreignRow.read_at).toBeNull();
  });

  it("(d) answers 404 for another tenant's id and for an unknown id, identically", async () => {
    const foreign = await createNotification({ tenantId: TENANT_B, type: "system", title: "Beta" });

    const cross = await patchApi(`/api/portal/notifications/${foreign.id}/read`, cookieA);
    const missing = await patchApi(
      "/api/portal/notifications/00000000-0000-0000-0000-000000000000/read",
      cookieA,
    );

    expect(cross.status).toBe(404);
    expect(missing.status).toBe(404);
    // No "exists elsewhere" distinction: byte-identical error bodies.
    expect(JSON.stringify(cross.body)).toBe(JSON.stringify(missing.body));
    expect(cross.body.error.code).toBe("NOTIFICATION_NOT_FOUND");

    // The foreign row was not marked read by the refused attempt.
    const foreignRow = memoryStoreState.notifications.find((row) => row.id === foreign.id);
    expect(foreignRow.read_at).toBeNull();
  });

  it("(e) requires a portal session on all three routes", async () => {
    const list = await getApi("/api/portal/notifications");
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("PORTAL_AUTH_REQUIRED");

    const count = await getApi("/api/portal/notifications/unread-count");
    expect(count.status).toBe(401);
    expect(count.body.error.code).toBe("PORTAL_AUTH_REQUIRED");

    const patch = await patchApi("/api/portal/notifications/00000000-0000-0000-0000-000000000000/read");
    expect(patch.status).toBe(401);
    expect(patch.body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });
});
