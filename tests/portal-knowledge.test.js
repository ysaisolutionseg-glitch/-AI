import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import {
  createTenant,
  createTenantUser,
  getTenantById,
  getUnitByExternalId,
  resetMockDb,
} from "./helpers/mock-db.js";
import { createSessionToken, getPortalCookieName } from "../lib/portal-auth.js";
import { createSessionToken as createAdminSessionToken } from "../lib/admin.js";
import { executeKnowledgeTool } from "../lib/knowledge/answer.js";
import { config } from "../lib/config.js";
import { buildEmbedCode } from "../lib/tenant-onboarding.js";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";
const MANUAL_FILE_NAME = "أسئلة وأجوبة يدوية";

let server;
let baseUrl;
let cookieA;
let cookieB;
const adminCookie = `ys_ai_admin=${createAdminSessionToken()}`;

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
});

async function getApi(path, cookie) {
  const res = await fetch(`${baseUrl}${path}`, cookie ? { headers: { cookie } } : undefined);
  return { status: res.status, body: await res.json() };
}

async function sendApi(method, path, { cookie, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, body: json };
}

async function uploadPortal(buffer, filename, type, fields = {}, cookie) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type }), filename);
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const res = await fetch(`${baseUrl}/api/portal/knowledge/upload`, {
    method: "POST",
    headers: cookie ? { cookie } : {},
    body: form,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, body: json };
}

describe("GET /api/portal/knowledge — tenant-scoped list", () => {
  it("(a) returns only the session tenant's files and rows", async () => {
    // Tenant A: one catalogue upload + one manual Q&A entry.
    const uploadA = await uploadPortal(
      Buffer.from("name,availability\nشقة A,محجوز\n", "utf8"),
      "a-catalogue.csv",
      "text/csv",
      {},
      cookieA,
    );
    expect(uploadA.status).toBe(201);
    const qaA = await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "إيه مواعيد العمل؟", answer: "من 9 الصبح لـ 5 مساءً" },
    });
    expect(qaA.status).toBe(201);

    // Tenant B: a different catalogue + a different Q&A entry.
    const uploadB = await uploadPortal(
      Buffer.from("name,availability\nشقة B,متاح\n", "utf8"),
      "b-catalogue.csv",
      "text/csv",
      {},
      cookieB,
    );
    expect(uploadB.status).toBe(201);
    await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieB,
      body: { question: "إيه مواعيد الدليفري؟", answer: "مفيش" },
    });

    const listA = await getApi("/api/portal/knowledge", cookieA);
    expect(listA.status).toBe(200);
    // Exact response shape — the portal UI (Task 7) consumes it verbatim.
    expect(Object.keys(listA.body).sort()).toEqual(["files", "rows"]);

    expect(listA.body.files.every((file) => file.tenantId === TENANT_A)).toBe(true);
    const namesA = listA.body.files.map((file) => file.name);
    expect(namesA).toContain("a-catalogue.csv");
    expect(namesA).toContain(MANUAL_FILE_NAME);
    expect(namesA).not.toContain("b-catalogue.csv");

    expect(listA.body.rows.every((row) => row.tenantId === TENANT_A)).toBe(true);
    const rowNames = listA.body.rows.map((row) => row.data?.name);
    const rowQuestions = listA.body.rows.map((row) => row.data?.question);
    expect(rowNames).toContain("شقة A");
    expect(rowNames).not.toContain("شقة B");
    expect(rowQuestions).toContain("إيه مواعيد العمل؟");
    expect(rowQuestions).not.toContain("إيه مواعيد الدليفري؟");

    // The other tenant's session sees only its own rows.
    const listB = await getApi("/api/portal/knowledge", cookieB);
    expect(listB.status).toBe(200);
    expect(listB.body.files.every((file) => file.tenantId === TENANT_B)).toBe(true);
    expect(listB.body.rows.some((row) => row.data?.name === "شقة A")).toBe(false);
    expect(listB.body.rows.some((row) => row.data?.question === "إيه مواعيد العمل؟")).toBe(false);
  });
});

describe("POST /api/portal/knowledge/upload — dry-run then confirm", () => {
  it("(b) dry-run reports per-row counts and persists nothing; confirm persists canonicalized availability", async () => {
    const csv = Buffer.from("name,availability\nشقة الاختبار,محجوز\n,متاح\n", "utf8");

    const dry = await uploadPortal(csv, "catalogue.csv", "text/csv", { dryRun: "true" }, cookieA);
    expect(dry.status).toBe(200);
    expect(dry.body.dryRun).toBe(true);
    // Same per-row {accepted, rejected} contract as the admin import.
    expect(dry.body.accepted).toHaveLength(1);
    expect(dry.body.rejected).toHaveLength(1);
    expect(dry.body.columns).toEqual(["name", "availability"]);
    expect(dry.body.mapping).toEqual({ name: "name", availability: "availability" });
    // Availability is canonicalized in the dry-run contract (محجوز → reserved).
    expect(dry.body.accepted[0]).toMatchObject({
      row: 2,
      name: "شقة الاختبار",
      availability: "reserved",
    });
    expect(typeof dry.body.accepted[0].external_id).toBe("string");
    expect(dry.body.rejected[0].row).toBe(3);
    expect(dry.body.rejected[0].reason).toBeTruthy();

    // The dry run persisted nothing.
    const afterDry = await getApi("/api/portal/knowledge", cookieA);
    expect(afterDry.body.files).toHaveLength(0);
    expect(afterDry.body.rows).toHaveLength(0);

    // Confirming the same upload persists the file and its rows.
    const done = await uploadPortal(csv, "catalogue.csv", "text/csv", {}, cookieA);
    expect(done.status).toBe(201);
    expect(done.body.created).toBe(true);
    // The file keeps the pipeline's status: one rejected row makes it partial.
    expect(done.body.file).toMatchObject({ name: "catalogue.csv", rowCount: 1, status: "partial" });

    const after = await getApi("/api/portal/knowledge", cookieA);
    expect(after.body.files).toHaveLength(1);
    expect(after.body.rows).toHaveLength(1);
    expect(after.body.rows[0].data).toMatchObject({ name: "شقة الاختبار", availability: "محجوز" });

    // The canonicalized availability is what the catalog sync stored for the unit.
    const unit = await getUnitByExternalId(TENANT_A, dry.body.accepted[0].external_id);
    expect(unit).toMatchObject({ name: "شقة الاختبار", availability: "reserved" });
  });
});

describe("POST /api/portal/knowledge/qa — protected manual Q&A file", () => {
  it("(c) creates the manual file exactly once and the rows are searchable in the grounded-answers path", async () => {
    const first = await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "إيه مواعيد العمل؟", answer: "من 9 الصبح لـ 5 مساءً" },
    });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.row.data).toMatchObject({
      question: "إيه مواعيد العمل؟",
      answer: "من 9 الصبح لـ 5 مساءً",
    });

    // The same question again updates the existing row instead of duplicating.
    const second = await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "إيه مواعيد العمل؟", answer: "من 10 الصبح لـ 6 مساءً" },
    });
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.row.data.answer).toBe("من 10 الصبح لـ 6 مساءً");

    // A different question adds a second row.
    const third = await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "هل بتقبلوا تقسيط؟", answer: "أيوه، لحد 8 سنين" },
    });
    expect(third.status).toBe(201);

    const list = await getApi("/api/portal/knowledge", cookieA);
    const manualFiles = list.body.files.filter((file) => file.metadata?.source === "manual");
    expect(manualFiles).toHaveLength(1);
    expect(manualFiles[0]).toMatchObject({
      name: MANUAL_FILE_NAME,
      rowCount: 2,
      status: "ready",
    });
    expect(manualFiles[0].metadata).toEqual({ name: MANUAL_FILE_NAME, source: "manual" });
    const manualRows = list.body.rows.filter((row) => row.fileId === manualFiles[0].id);
    expect(manualRows).toHaveLength(2);
    expect(manualRows.map((row) => row.data.question).sort()).toEqual(
      ["إيه مواعيد العمل؟", "هل بتقبلوا تقسيط؟"].sort(),
    );

    // The helper is idempotent: one manual file per tenant, ever.
    const { ensureManualKnowledgeFile } = await import("../lib/knowledge/service.js");
    const ensuredA1 = await ensureManualKnowledgeFile(TENANT_A);
    const ensuredA2 = await ensureManualKnowledgeFile(TENANT_A);
    expect(ensuredA2.id).toBe(ensuredA1.id);
    expect(ensuredA1.id).toBe(manualFiles[0].id);
    const ensuredB = await ensureManualKnowledgeFile(TENANT_B);
    expect(ensuredB.id).not.toBe(ensuredA1.id);
    expect(ensuredB.tenantId).toBe(TENANT_B);

    // The rows are retrievable by the grounded-answers search — the exact
    // service call lib/knowledge/answer.js uses.
    const search = await executeKnowledgeTool({ tenantId: TENANT_A, query: "إيه مواعيد العمل؟" });
    expect(search.matched).toBe(true);
    const answered = search.results.find(
      (result) => result.type === "row" && result.data?.question === "إيه مواعيد العمل؟",
    );
    expect(answered).toBeTruthy();
    expect(answered.data.answer).toBe("من 10 الصبح لـ 6 مساءً");

    // Another tenant's grounded search never sees them.
    const searchB = await executeKnowledgeTool({ tenantId: TENANT_B, query: "إيه مواعيد العمل؟" });
    expect(searchB.matched).toBe(false);
  });
});

describe("DELETE /api/portal/knowledge/files/:fileId — manual file protection", () => {
  it("(d) refuses the manual file with 409 from the portal route and the admin delete path", async () => {
    // A catalogue file A can delete freely.
    const upload = await uploadPortal(
      Buffer.from("name,availability\nشقة A,متاح\n", "utf8"),
      "a-catalogue.csv",
      "text/csv",
      {},
      cookieA,
    );
    expect(upload.status).toBe(201);
    const catalogueId = upload.body.file.id;

    // The manual file appears once the first Q&A entry is added.
    await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "إيه مواعيد العمل؟", answer: "من 9 الصبح لـ 5 مساءً" },
    });
    const list = await getApi("/api/portal/knowledge", cookieA);
    const manualFile = list.body.files.find((file) => file.metadata?.source === "manual");
    expect(manualFile).toBeTruthy();

    // Portal delete refuses it.
    const portalDelete = await sendApi("DELETE", `/api/portal/knowledge/files/${manualFile.id}`, {
      cookie: cookieA,
    });
    expect(portalDelete.status).toBe(409);
    expect(portalDelete.body.error.code).toBe("MANUAL_FILE_PROTECTED");

    // The admin delete path refuses it too (plan ruling: both paths).
    const adminDelete = await fetch(
      `${baseUrl}/api/knowledge/files/${manualFile.id}?tenantId=${TENANT_A}`,
      { method: "DELETE", headers: { cookie: adminCookie } },
    );
    expect(adminDelete.status).toBe(409);
    const adminBody = await adminDelete.json();
    expect(adminBody.error.code).toBe("MANUAL_FILE_PROTECTED");

    // The manual file and its rows survived both attempts.
    const afterRefusals = await getApi("/api/portal/knowledge", cookieA);
    expect(afterRefusals.body.files.some((file) => file.id === manualFile.id)).toBe(true);
    expect(afterRefusals.body.rows.some((row) => row.fileId === manualFile.id)).toBe(true);

    // Another tenant cannot even see it: its delete answers 404 like a missing id.
    const crossDelete = await sendApi("DELETE", `/api/portal/knowledge/files/${manualFile.id}`, {
      cookie: cookieB,
    });
    expect(crossDelete.status).toBe(404);

    // A normal file is still deletable from the portal...
    const portalDeleted = await sendApi("DELETE", `/api/portal/knowledge/files/${catalogueId}`, {
      cookie: cookieA,
    });
    expect(portalDeleted.status).toBe(200);
    expect(portalDeleted.body).toEqual({ deleted: true });

    // ...and from the admin path.
    const upload2 = await uploadPortal(
      Buffer.from("name,availability\nشقة A2,متاح\n", "utf8"),
      "a-catalogue-2.csv",
      "text/csv",
      {},
      cookieA,
    );
    expect(upload2.status).toBe(201);
    const adminDeleted = await fetch(
      `${baseUrl}/api/knowledge/files/${upload2.body.file.id}?tenantId=${TENANT_A}`,
      { method: "DELETE", headers: { cookie: adminCookie } },
    );
    expect(adminDeleted.status).toBe(200);
    expect(await adminDeleted.json()).toEqual({ deleted: true });
  });
});

describe("PATCH /api/portal/knowledge/rows/:rowId — own rows only", () => {
  it("(e) edits an own row and answers 404 for another tenant's row", async () => {
    const qa = await sendApi("POST", "/api/portal/knowledge/qa", {
      cookie: cookieA,
      body: { question: "إيه مواعيد العمل؟", answer: "من 9 الصبح لـ 5 مساءً" },
    });
    expect(qa.status).toBe(201);
    const rowId = qa.body.row.id;

    // Tenant B cannot edit tenant A's row — it looks exactly like a missing row.
    const cross = await sendApi("PATCH", `/api/portal/knowledge/rows/${rowId}`, {
      cookie: cookieB,
      body: { answer: "اختراق" },
    });
    expect(cross.status).toBe(404);
    expect(cross.body.error.code).toBe("ROW_NOT_FOUND");
    const missing = await sendApi("PATCH", "/api/portal/knowledge/rows/00000000-0000-0000-0000-000000000000", {
      cookie: cookieA,
      body: { answer: "اختراق" },
    });
    expect(missing.status).toBe(404);
    // No "exists elsewhere" distinction: byte-identical error bodies.
    expect(missing.body).toEqual(cross.body);

    // The owner edits its own row.
    const own = await sendApi("PATCH", `/api/portal/knowledge/rows/${rowId}`, {
      cookie: cookieA,
      body: { answer: "من 10 الصبح لـ 6 مساءً" },
    });
    expect(own.status).toBe(200);
    expect(own.body.row.data).toMatchObject({
      question: "إيه مواعيد العمل؟",
      answer: "من 10 الصبح لـ 6 مساءً",
    });

    // The edit is visible in the tenant's list...
    const list = await getApi("/api/portal/knowledge", cookieA);
    const row = list.body.rows.find((candidate) => candidate.data?.question === "إيه مواعيد العمل؟");
    expect(row).toBeTruthy();
    expect(row.data.answer).toBe("من 10 الصبح لـ 6 مساءً");

    // ...and in the grounded-answers search.
    const search = await executeKnowledgeTool({ tenantId: TENANT_A, query: "مواعيد العمل" });
    expect(search.matched).toBe(true);
    expect(search.results.find((result) => result.type === "row").data.answer).toBe(
      "من 10 الصبح لـ 6 مساءً",
    );

    // An empty answer is rejected before anything is touched.
    const empty = await sendApi("PATCH", `/api/portal/knowledge/rows/${own.body.row.id}`, {
      cookie: cookieA,
      body: { answer: "   " },
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe("VALIDATION_FAILED");
    expect(empty.body.error.missing).toEqual(["answer"]);
  });
});

describe("GET /api/portal/widget + PUT /api/portal/origins", () => {
  it("(f) returns the tenant's widget snippet and validates origins strictly", async () => {
    const widget = await getApi("/api/portal/widget", cookieA);
    expect(widget.status).toBe(200);
    // Exact response shape — the portal UI (Task 7) consumes it verbatim.
    expect(Object.keys(widget.body).sort()).toEqual(["clientId", "origins", "snippet"]);
    expect(widget.body.clientId).toBe(TENANT_A);
    expect(widget.body.origins).toEqual([]);
    // The snippet is the exact embed string, carrying the tenant's clientId.
    expect(widget.body.snippet).toBe(
      buildEmbedCode({ slug: TENANT_A, baseUrl: config.appUrl }),
    );
    expect(widget.body.snippet).toMatch(
      /^<script src="https?:\/\/[^"]+\/widget\/embed\.js" data-bot-id="tenant-a"><\/script>$/,
    );

    // Tenant B's widget is its own.
    const widgetB = await getApi("/api/portal/widget", cookieB);
    expect(widgetB.body.clientId).toBe(TENANT_B);
    expect(widgetB.body.snippet).toContain(`data-bot-id="${TENANT_B}"`);

    // Saving public https origins works and persists for the session tenant only.
    const saved = await sendApi("PUT", "/api/portal/origins", {
      cookie: cookieA,
      body: { origins: ["https://8.8.8.8", "https://93.184.216.34"] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.allowedOrigins).toEqual(["https://8.8.8.8", "https://93.184.216.34"]);
    const tenantA = await getTenantById(TENANT_A);
    expect(tenantA.allowedOrigins).toEqual(["https://8.8.8.8", "https://93.184.216.34"]);
    const tenantB = await getTenantById(TENANT_B);
    expect(tenantB.allowedOrigins).toEqual([]);

    // http:// is rejected (portal-saved widget origins are https-only).
    const http = await sendApi("PUT", "/api/portal/origins", {
      cookie: cookieA,
      body: { origins: ["http://app.example.com"] },
    });
    expect(http.status).toBe(400);
    expect(http.body.error.code).toBe("VALIDATION_FAILED");
    expect(http.body.error.invalid).toEqual(["http://app.example.com"]);

    // Private-range and loopback origins are rejected too.
    const priv = await sendApi("PUT", "/api/portal/origins", {
      cookie: cookieA,
      body: { origins: ["https://127.0.0.1", "https://192.168.1.10", "https://10.0.0.5", "https://localhost"] },
    });
    expect(priv.status).toBe(400);
    expect(priv.body.error.code).toBe("VALIDATION_FAILED");
    expect(priv.body.error.invalid).toEqual([
      "https://127.0.0.1",
      "https://192.168.1.10",
      "https://10.0.0.5",
      "https://localhost",
    ]);

    // Failed saves change nothing.
    const afterFailure = await getTenantById(TENANT_A);
    expect(afterFailure.allowedOrigins).toEqual(["https://8.8.8.8", "https://93.184.216.34"]);

    // Tenant B saving its own origins never touches tenant A's.
    const savedB = await sendApi("PUT", "/api/portal/origins", {
      cookie: cookieB,
      body: { origins: ["https://1.1.1.1"] },
    });
    expect(savedB.status).toBe(200);
    expect((await getTenantById(TENANT_A)).allowedOrigins).toEqual([
      "https://8.8.8.8",
      "https://93.184.216.34",
    ]);
    expect((await getTenantById(TENANT_B)).allowedOrigins).toEqual(["https://1.1.1.1"]);

    // The saved origins show up in the widget response.
    const widgetAfter = await getApi("/api/portal/widget", cookieA);
    expect(widgetAfter.body.origins).toEqual(["https://8.8.8.8", "https://93.184.216.34"]);
  });
});

describe("portal authentication", () => {
  it("(g) rejects every new route without a portal session with 401", async () => {
    const routes = [
      ["GET", "/api/portal/knowledge"],
      ["POST", "/api/portal/knowledge/upload"],
      ["DELETE", "/api/portal/knowledge/files/some-file-id"],
      ["POST", "/api/portal/knowledge/qa"],
      ["PATCH", "/api/portal/knowledge/rows/some-row-id"],
      ["GET", "/api/portal/widget"],
      ["PUT", "/api/portal/origins"],
    ];
    for (const [method, path] of routes) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "GET" || method === "DELETE" ? undefined : "{}",
      });
      expect(res.status, `${method} ${path}`).toBe(401);
      const body = await res.json();
      expect(body.error.code, `${method} ${path}`).toBe("PORTAL_AUTH_REQUIRED");
    }

    // An admin session never satisfies the portal namespace either.
    const adminOnPortal = await fetch(`${baseUrl}/api/portal/knowledge`, {
      headers: { cookie: adminCookie },
    });
    expect(adminOnPortal.status).toBe(401);
    const adminBody = await adminOnPortal.json();
    expect(adminBody.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });
});