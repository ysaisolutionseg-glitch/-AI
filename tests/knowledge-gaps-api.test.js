// Task 10 — gap management + close flow + admin/portal gap APIs.
//
// Review Focus #5 pin: no portal request, crafted gap id, or close call can
// read or answer another company's gaps, and gap answers land only in the
// answering tenant's manual Q&A file. Also pinned here:
//   - the admin cross-tenant summary ruling (summarizeKnowledgeGaps without
//     tenantId covers every tenant — data-layer pin lives in
//     tests/knowledge-gaps-data.test.js),
//   - the admin_audit_log row on a successful admin close (and none on a
//     failed one),
//   - maybeAddGuardrailCase: a sanitized entry is appended when the fixture
//     file exists (exercised against temp copies), and it no-ops when the
//     file is missing or corrupt.
//
// The committed guardrail fixture (tests/fixtures/llm-guardrail-cases.json)
// is the close flow's default writer target, so this file resets it to the
// empty seed before every test and restores its exact original bytes in
// afterAll — test runs never leave the working tree dirty.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import {
  closeKnowledgeGap,
  createKnowledgeGap,
  createTenant,
  createTenantUser,
  listAdminAudit,
  listKnowledgeGaps,
  resetMockDb,
} from "./helpers/mock-db.js";
import {
  createSessionToken as createPortalSessionToken,
  getPortalCookieName,
} from "../lib/portal-auth.js";
import { createSessionToken as createAdminSessionToken } from "../lib/admin.js";
import { maybeAddGuardrailCase } from "../lib/knowledge/gaps.js";
import { searchKnowledge } from "../lib/knowledge/service.js";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

const SEED_FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "llm-guardrail-cases.json",
);
const MISSING_UUID = "00000000-0000-4000-8000-000000000000";

let server;
let baseUrl;
let cookieA;
let cookieB;
const adminCookie = `ys_ai_admin=${createAdminSessionToken()}`;
let originalSeed = null;

beforeAll(async () => {
  try {
    originalSeed = await fs.readFile(SEED_FIXTURE, "utf8");
  } catch {
    originalSeed = null;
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
  // Restore the committed seed byte-for-byte (or remove it when the file did
  // not exist before this file ran).
  if (originalSeed === null) {
    await fs.rm(SEED_FIXTURE, { force: true });
  } else {
    await fs.writeFile(SEED_FIXTURE, originalSeed, "utf8");
  }
});

beforeEach(async () => {
  resetMockDb();
  await fs.writeFile(SEED_FIXTURE, "[]\n", "utf8");

  await createTenant({ id: TENANT_A, name: "Tenant A", slug: "tenant-a", templateId: "realestate" });
  await createTenant({ id: TENANT_B, name: "Tenant B", slug: "tenant-b", templateId: "realestate" });

  // Portal sessions are minted directly from the tenant users (the login
  // route itself is covered elsewhere); requireTenantUser only verifies the
  // token and loads the active user.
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
  cookieA = `${getPortalCookieName()}=${createPortalSessionToken({ id: userA.id, tenantId: userA.tenantId })}`;
  cookieB = `${getPortalCookieName()}=${createPortalSessionToken({ id: userB.id, tenantId: userB.tenantId })}`;
});

async function getApi(url, cookie) {
  const res = await fetch(`${baseUrl}${url}`, cookie ? { headers: { cookie } } : undefined);
  return { status: res.status, body: await res.json() };
}

async function sendApi(method, url, { cookie, body } = {}) {
  const res = await fetch(`${baseUrl}${url}`, {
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

// The audit middleware writes on response finish; poll briefly so the
// assertion never races the write.
async function auditEntryFor(action) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { entries } = await listAdminAudit({ limit: 200 });
    const entry = entries.find((candidate) => candidate.action === action);
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return null;
}

describe("gap routes — authentication (admin vs portal)", () => {
  it("rejects both admin routes without an admin session with 401 ADMIN_AUTH_REQUIRED", async () => {
    const routes = [
      ["GET", "/api/admin/knowledge-gaps"],
      ["POST", `/api/admin/knowledge-gaps/${MISSING_UUID}/close`],
    ];
    for (const [method, url] of routes) {
      const res = await sendApi(method, url, {
        body: method === "GET" ? undefined : { answer: "جواب" },
      });
      expect(res.status, `${method} ${url}`).toBe(401);
      expect(res.body.error.code, `${method} ${url}`).toBe("ADMIN_AUTH_REQUIRED");
    }
  });

  it("does not accept a portal session cookie on either admin route", async () => {
    const list = await getApi("/api/admin/knowledge-gaps", cookieA);
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("ADMIN_AUTH_REQUIRED");
    const close = await sendApi("POST", `/api/admin/knowledge-gaps/${MISSING_UUID}/close`, {
      cookie: cookieA,
      body: { answer: "جواب" },
    });
    expect(close.status).toBe(401);
    expect(close.body.error.code).toBe("ADMIN_AUTH_REQUIRED");
  });

  it("rejects both portal routes without a portal session with 401 PORTAL_AUTH_REQUIRED", async () => {
    const routes = [
      ["GET", "/api/portal/knowledge/gaps"],
      ["POST", `/api/portal/knowledge/gaps/${MISSING_UUID}/close`],
    ];
    for (const [method, url] of routes) {
      const res = await sendApi(method, url, {
        body: method === "GET" ? undefined : { answer: "جواب" },
      });
      expect(res.status, `${method} ${url}`).toBe(401);
      expect(res.body.error.code, `${method} ${url}`).toBe("PORTAL_AUTH_REQUIRED");
    }
  });

  it("does not accept an admin session cookie on either portal route", async () => {
    const list = await getApi("/api/portal/knowledge/gaps", adminCookie);
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("PORTAL_AUTH_REQUIRED");
    const close = await sendApi("POST", `/api/portal/knowledge/gaps/${MISSING_UUID}/close`, {
      cookie: adminCookie,
      body: { answer: "جواب" },
    });
    expect(close.status).toBe(401);
    expect(close.body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });
});

describe("GET /api/portal/knowledge/gaps — session tenant only", () => {
  it("lists only the session tenant's gaps and ignores a ?tenantId= override", async () => {
    const aClosed = await createKnowledgeGap({ tenantId: TENANT_A, question: "إيه مواعيد العمل؟" });
    await createKnowledgeGap({ tenantId: TENANT_A, question: "بتقبلو تقسيط؟" });
    await closeKnowledgeGap({ tenantId: TENANT_A, gapId: aClosed.id, answer: "من 9 لـ 5" });
    await createKnowledgeGap({ tenantId: TENANT_B, question: "Beta gap" });

    // The crafted override is ignored by design: only the session tenant's
    // gaps and summary come back.
    const list = await getApi(`/api/portal/knowledge/gaps?tenantId=${TENANT_B}`, cookieA);
    expect(list.status).toBe(200);
    expect(Object.keys(list.body).sort()).toEqual(["gaps", "summary"]);
    expect(list.body.gaps.map((gap) => gap.question).sort()).toEqual(
      ["إيه مواعيد العمل؟", "بتقبلو تقسيط؟"].sort(),
    );
    for (const gap of list.body.gaps) {
      expect(gap.tenantId).toBe(TENANT_A);
    }
    expect(Object.keys(list.body.summary).sort()).toEqual([
      "avgTimeToAnswerMs",
      "closed",
      "open",
      "opened",
    ]);
    expect(list.body.summary).toMatchObject({ opened: 2, closed: 1, open: 1 });

    // The other tenant sees only its own gap and summary.
    const listB = await getApi("/api/portal/knowledge/gaps", cookieB);
    expect(listB.status).toBe(200);
    expect(listB.body.gaps.map((gap) => gap.question)).toEqual(["Beta gap"]);
    expect(listB.body.summary).toMatchObject({ opened: 1, closed: 0, open: 1 });
  });
});

describe("POST /api/portal/knowledge/gaps/:id/close — Review Focus #5", () => {
  it("answers another tenant's gap 404 exactly like a missing one and touches nothing", async () => {
    const foreign = await createKnowledgeGap({ tenantId: TENANT_B, question: "Beta gap" });

    const cross = await sendApi("POST", `/api/portal/knowledge/gaps/${foreign.id}/close`, {
      cookie: cookieA,
      body: { answer: "اختراق" },
    });
    expect(cross.status).toBe(404);
    expect(cross.body.error.code).toBe("GAP_NOT_FOUND");

    const missing = await sendApi("POST", `/api/portal/knowledge/gaps/${MISSING_UUID}/close`, {
      cookie: cookieA,
      body: { answer: "اختراق" },
    });
    expect(missing.status).toBe(404);
    // No "exists elsewhere" distinction: byte-identical error bodies.
    expect(missing.body).toEqual(cross.body);

    // The foreign gap is untouched and still open.
    const gaps = await listKnowledgeGaps();
    const row = gaps.find((gap) => gap.id === foreign.id);
    expect(row.status).toBe("open");
    expect(row.answer).toBeNull();
    expect(row.closedAt).toBeNull();

    // Tenant B can close its own gap.
    const own = await sendApi("POST", `/api/portal/knowledge/gaps/${foreign.id}/close`, {
      cookie: cookieB,
      body: { answer: "أيوه" },
    });
    expect(own.status).toBe(200);
    expect(own.body.gap.status).toBe("closed");
  });

  it("rejects an empty answer with 400 VALIDATION_FAILED before touching anything", async () => {
    const own = await createKnowledgeGap({ tenantId: TENANT_A, question: "سؤال" });
    const res = await sendApi("POST", `/api/portal/knowledge/gaps/${own.id}/close`, {
      cookie: cookieA,
      body: { answer: "   " },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(res.body.error.missing).toEqual(["answer"]);
    const gaps = await listKnowledgeGaps({ tenantId: TENANT_A });
    expect(gaps).toHaveLength(1);
    expect(gaps[0].status).toBe("open");
  });
});

describe("portal close — the answer lands in the tenant's manual Q&A file", () => {
  it("(a) writes the answer into the manual file and (b) it is findable via searchKnowledge; the fixture grows", async () => {
    const gap = await createKnowledgeGap({ tenantId: TENANT_A, question: "بتقبلو تقسيط كام سنة؟" });

    const res = await sendApi("POST", `/api/portal/knowledge/gaps/${gap.id}/close`, {
      cookie: cookieA,
      body: { answer: "التقسيط لـ 10 سنين" },
    });
    expect(res.status).toBe(200);
    expect(res.body.gap).toMatchObject({
      id: gap.id,
      status: "closed",
      answer: "التقسيط لـ 10 سنين",
      answeredBy: "owner@a.com",
    });
    expect(new Date(res.body.gap.closedAt).toISOString()).toBe(res.body.gap.closedAt);

    // (a) The answer is in the tenant's manual Q&A file (the portal list
    // shows it next to the protected manual file).
    const list = await getApi("/api/portal/knowledge", cookieA);
    const manualFile = list.body.files.find((file) => file.metadata?.source === "manual");
    expect(manualFile).toBeTruthy();
    expect(manualFile.rowCount).toBe(1);
    const row = list.body.rows.find(
      (candidate) => candidate.data?.question === "بتقبلو تقسيط كام سنة؟",
    );
    expect(row).toBeTruthy();
    expect(row.data.answer).toBe("التقسيط لـ 10 سنين");

    // (b) The row is searchable for the answering tenant — and nobody else.
    const search = await searchKnowledge({ tenantId: TENANT_A, query: "تقسيط كام سنة" });
    expect(search.matched).toBe(true);
    const hit = search.results.find(
      (result) => result.type === "row" && result.data?.question === "بتقبلو تقسيط كام سنة؟",
    );
    expect(hit).toBeTruthy();
    expect(hit.data.answer).toBe("التقسيط لـ 10 سنين");
    const searchB = await searchKnowledge({ tenantId: TENANT_B, query: "تقسيط كام سنة" });
    expect(searchB.matched).toBe(false);

    // The close flow grew the committed guardrail fixture with the case.
    const cases = JSON.parse(await fs.readFile(SEED_FIXTURE, "utf8"));
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      question: "بتقبلو تقسيط كام سنة؟",
      answer: "التقسيط لـ 10 سنين",
    });
    expect(new Date(cases[0].addedAt).toISOString()).toBe(cases[0].addedAt);
  });
});

describe("admin gap routes — cross-tenant listing and closing", () => {
  beforeEach(async () => {
    const a2 = await createKnowledgeGap({ tenantId: TENANT_A, question: "A closed" });
    await createKnowledgeGap({ tenantId: TENANT_A, question: "A open" });
    await closeKnowledgeGap({ tenantId: TENANT_A, gapId: a2.id, answer: "جاوب" });
    await createKnowledgeGap({ tenantId: TENANT_B, question: "Beta open" });
  });

  it("lists across tenants with a cross-tenant summary; ?tenantId= scopes both", async () => {
    const all = await getApi("/api/admin/knowledge-gaps", adminCookie);
    expect(all.status).toBe(200);
    expect(Object.keys(all.body).sort()).toEqual(["gaps", "summary"]);
    expect(all.body.gaps.map((gap) => gap.question).sort()).toEqual(
      ["A closed", "A open", "Beta open"].sort(),
    );
    // No tenantId in the request → the summary covers every tenant.
    expect(all.body.summary).toMatchObject({ opened: 3, closed: 1, open: 2 });

    const scoped = await getApi(`/api/admin/knowledge-gaps?tenantId=${TENANT_A}`, adminCookie);
    expect(scoped.status).toBe(200);
    expect(scoped.body.gaps.map((gap) => gap.question).sort()).toEqual(["A closed", "A open"].sort());
    for (const gap of scoped.body.gaps) {
      expect(gap.tenantId).toBe(TENANT_A);
    }
    expect(scoped.body.summary).toMatchObject({ opened: 2, closed: 1, open: 1 });

    // status + limit filters pass through to the data layer.
    const open = await getApi("/api/admin/knowledge-gaps?status=open&limit=1", adminCookie);
    expect(open.status).toBe(200);
    expect(open.body.gaps).toHaveLength(1);
    for (const gap of open.body.gaps) {
      expect(gap.status).toBe("open");
    }
  });

  it("closes any tenant's gap, writes the answer into that tenant's manual file, and audits it", async () => {
    const gaps = await listKnowledgeGaps();
    const beta = gaps.find((gap) => gap.question === "Beta open");

    const res = await sendApi("POST", `/api/admin/knowledge-gaps/${beta.id}/close`, {
      cookie: adminCookie,
      body: { answer: "Beta answer" },
    });
    expect(res.status).toBe(200);
    expect(res.body.gap).toMatchObject({
      id: beta.id,
      tenantId: TENANT_B,
      status: "closed",
      answer: "Beta answer",
    });

    // The answer landed in tenant B's manual Q&A file — searchable there,
    // and invisible to tenant A.
    const searchB = await searchKnowledge({ tenantId: TENANT_B, query: "beta" });
    expect(searchB.matched).toBe(true);
    const hit = searchB.results.find((result) => result.type === "row");
    expect(hit.data.answer).toBe("Beta answer");
    const searchA = await searchKnowledge({ tenantId: TENANT_A, query: "beta" });
    expect(searchA.matched).toBe(false);

    // The admin close is audited.
    const entry = await auditEntryFor("knowledge-gap.close");
    expect(entry).toBeTruthy();
    expect(entry.action).toBe("knowledge-gap.close");
    expect(entry.target).toBe(beta.id);
  });

  it("answers unknown id 404 and empty answer 400 without auditing", async () => {
    const unknown = await sendApi("POST", `/api/admin/knowledge-gaps/${MISSING_UUID}/close`, {
      cookie: adminCookie,
      body: { answer: "جواب" },
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("GAP_NOT_FOUND");

    const gaps = await listKnowledgeGaps();
    const beta = gaps.find((gap) => gap.question === "Beta open");
    const empty = await sendApi("POST", `/api/admin/knowledge-gaps/${beta.id}/close`, {
      cookie: adminCookie,
      body: {},
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe("VALIDATION_FAILED");
    expect(empty.body.error.missing).toEqual(["answer"]);

    // Failed writes leave no audit rows and the gap open.
    const entry = await auditEntryFor("knowledge-gap.close");
    expect(entry).toBeNull();
    const after = await listKnowledgeGaps();
    expect(after.find((gap) => gap.id === beta.id).status).toBe("open");
  });
});

describe("maybeAddGuardrailCase — fixture growth (temp copies)", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gaps-fixture-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("appends a sanitized case when the fixture file exists", async () => {
    const file = path.join(tmpDir, "llm-guardrail-cases.json");
    await fs.writeFile(file, "[]\n", "utf8");

    const added = await maybeAddGuardrailCase({
      question: "الحساب admin@company.com ورقمه 01012345678 لشركة TestCo",
      answer: "كلمنا support@testco.com وفريق TestCo رد",
      tenantName: "TestCo",
      filePath: file,
    });
    expect(added).toBe(true);

    const cases = JSON.parse(await fs.readFile(file, "utf8"));
    expect(cases).toHaveLength(1);
    // Emails and phones are stripped, the tenant name is replaced with the
    // generic placeholder (case-insensitively), and addedAt is an ISO string.
    expect(cases[0].question).toBe("الحساب [email] ورقمه [phone] لشركة [الشركة]");
    expect(cases[0].answer).toBe("كلمنا [email] وفريق [الشركة] رد");
    expect(new Date(cases[0].addedAt).toISOString()).toBe(cases[0].addedAt);

    // Existing entries survive the append.
    await maybeAddGuardrailCase({ question: "تاني", answer: "جواب", filePath: file });
    const after = JSON.parse(await fs.readFile(file, "utf8"));
    expect(after).toHaveLength(2);
    expect(after[1].question).toBe("تاني");
  });

  it("caps both fields at 300 chars", async () => {
    const file = path.join(tmpDir, "llm-guardrail-cases.json");
    await fs.writeFile(file, "[]", "utf8");
    const added = await maybeAddGuardrailCase({
      question: "س".repeat(400),
      answer: "ج".repeat(400),
      filePath: file,
    });
    expect(added).toBe(true);
    const cases = JSON.parse(await fs.readFile(file, "utf8"));
    expect(cases[0].question).toHaveLength(300);
    expect(cases[0].answer).toHaveLength(300);
  });

  it("no-ops when the file does not exist", async () => {
    const file = path.join(tmpDir, "missing", "llm-guardrail-cases.json");
    const added = await maybeAddGuardrailCase({ question: "سؤال", answer: "جواب", filePath: file });
    expect(added).toBe(false);
    await expect(fs.readFile(file, "utf8")).rejects.toThrow();
  });

  it("no-ops and leaves the file untouched when the content is corrupt", async () => {
    const file = path.join(tmpDir, "llm-guardrail-cases.json");
    await fs.writeFile(file, "not json at all", "utf8");
    const added = await maybeAddGuardrailCase({ question: "سؤال", answer: "جواب", filePath: file });
    expect(added).toBe(false);
    expect(await fs.readFile(file, "utf8")).toBe("not json at all");
  });
});