import { describe, it, expect, beforeEach } from "vitest";
import {
  closeKnowledgeGap,
  createKnowledgeGap,
  createTenant,
  getKnowledgeGap,
  listKnowledgeGaps,
  memoryStoreState,
  resetMemoryStore,
  summarizeKnowledgeGaps,
} from "../lib/memory-store.js";

// Data-layer tests for the `knowledge_gaps` ask-and-learn table
// (migration v7), run against the in-memory fallback store. The PostgreSQL
// mirror in lib/db-service.js emits the same mapped shapes and filter
// semantics. Tenant isolation is part of the contract: another tenant's gap
// id answers null, never a distinguishable "exists elsewhere" error.

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

// The mapped gap contract pinned for Tasks 6/10 consumers.
const KNOWLEDGE_GAP_KEYS = [
  "answer",
  "answeredBy",
  "channel",
  "closedAt",
  "conversationId",
  "createdAt",
  "id",
  "leadId",
  "question",
  "status",
  "tenantId",
];

beforeEach(() => {
  resetMemoryStore();
  createTenant({ id: TENANT_A, name: "Tenant A", slug: TENANT_A });
  createTenant({ id: TENANT_B, name: "Tenant B", slug: TENANT_B });
});

// Pin distinct creation/closing times so ordering and range assertions are
// deterministic (same-millisecond inserts have no guaranteed order).
function pinGapTimes(id, { createdAt, closedAt }) {
  const row = memoryStoreState.knowledgeGaps.find((candidate) => candidate.id === id);
  expect(row).toBeTruthy();
  if (createdAt) row.created_at = new Date(createdAt);
  if (closedAt !== undefined) row.closed_at = closedAt === null ? null : new Date(closedAt);
}

describe("createKnowledgeGap", () => {
  it("maps a new gap to the pinned camelCase shape with open defaults", () => {
    const gap = createKnowledgeGap({
      tenantId: TENANT_A,
      question: "بتقبلو تقسيط كام سنة؟",
      channel: "whatsapp",
      leadId: "22222222-2222-2222-2222-222222222222",
      conversationId: "33333333-3333-3333-3333-333333333333",
    });

    expect(Object.keys(gap).sort()).toEqual(KNOWLEDGE_GAP_KEYS);
    expect(gap.id).toBeTruthy();
    expect(gap.tenantId).toBe(TENANT_A);
    expect(gap.question).toBe("بتقبلو تقسيط كام سنة؟");
    expect(gap.answer).toBeNull();
    expect(gap.status).toBe("open");
    expect(gap.channel).toBe("whatsapp");
    expect(gap.leadId).toBe("22222222-2222-2222-2222-222222222222");
    expect(gap.conversationId).toBe("33333333-3333-3333-3333-333333333333");
    expect(gap.answeredBy).toBeNull();
    expect(gap.closedAt).toBeNull();
    expect(typeof gap.createdAt).toBe("string");
    expect(new Date(gap.createdAt).toISOString()).toBe(gap.createdAt);
  });

  it("defaults channel to web and optional ids to null", () => {
    const gap = createKnowledgeGap({ tenantId: TENANT_A, question: "سؤال" });
    expect(gap.channel).toBe("web");
    expect(gap.leadId).toBeNull();
    expect(gap.conversationId).toBeNull();
  });

  it("throws TENANT_REQUIRED / QUESTION_REQUIRED on empty inputs", () => {
    expect(() => createKnowledgeGap({ tenantId: "", question: "سؤال" })).toThrow("TENANT_REQUIRED");
    expect(() => createKnowledgeGap({ question: "سؤال" })).toThrow("TENANT_REQUIRED");
    expect(() => createKnowledgeGap()).toThrow("TENANT_REQUIRED");
    expect(() => createKnowledgeGap({ tenantId: TENANT_A, question: "" })).toThrow("QUESTION_REQUIRED");
    expect(() => createKnowledgeGap({ tenantId: TENANT_A, question: "   " })).toThrow("QUESTION_REQUIRED");
    expect(() => createKnowledgeGap({ tenantId: TENANT_A })).toThrow("QUESTION_REQUIRED");
    expect(memoryStoreState.knowledgeGaps).toHaveLength(0);
  });
});

describe("getKnowledgeGap", () => {
  it("returns the gap for its own tenant and null otherwise — never distinguishing", () => {
    const own = createKnowledgeGap({ tenantId: TENANT_A, question: "سؤال A" });
    const foreign = createKnowledgeGap({ tenantId: TENANT_B, question: "سؤال B" });

    expect(getKnowledgeGap(TENANT_A, own.id).id).toBe(own.id);
    expect(getKnowledgeGap(TENANT_B, own.id)).toBeNull();
    expect(getKnowledgeGap(TENANT_A, foreign.id)).toBeNull();
    expect(getKnowledgeGap(TENANT_A, "44444444-4444-4444-4444-444444444444")).toBeNull();
    expect(getKnowledgeGap(TENANT_A, "not-a-uuid")).toBeNull();
    expect(getKnowledgeGap(TENANT_A, "")).toBeNull();

    // The refused cross-tenant reads did not mutate anything.
    expect(memoryStoreState.knowledgeGaps).toHaveLength(2);
  });
});

describe("closeKnowledgeGap", () => {
  it("closes the gap: sets answer, status, answeredBy and closedAt", () => {
    const gap = createKnowledgeGap({ tenantId: TENANT_A, question: "سؤال" });

    const closed = closeKnowledgeGap({
      tenantId: TENANT_A,
      gapId: gap.id,
      answer: "التقسيط لـ 10 سنين",
      answeredBy: "owner@a.com",
    });

    expect(closed.id).toBe(gap.id);
    expect(closed.answer).toBe("التقسيط لـ 10 سنين");
    expect(closed.status).toBe("closed");
    expect(closed.answeredBy).toBe("owner@a.com");
    expect(typeof closed.closedAt).toBe("string");
    expect(new Date(closed.closedAt).toISOString()).toBe(closed.closedAt);
  });

  it("re-close updates the answer and keeps the first closedAt", () => {
    const gap = createKnowledgeGap({ tenantId: TENANT_A, question: "سؤال" });

    const first = closeKnowledgeGap({ tenantId: TENANT_A, gapId: gap.id, answer: "أول" });
    pinGapTimes(gap.id, { closedAt: "2026-12-10T12:00:00Z" });
    const firstClosedAt = new Date("2026-12-10T12:00:00Z").toISOString();
    const firstPinned = getKnowledgeGap(TENANT_A, gap.id);
    expect(firstPinned.closedAt).toBe(firstClosedAt);

    const second = closeKnowledgeGap({
      tenantId: TENANT_A,
      gapId: gap.id,
      answer: "نسخة أحسن",
      answeredBy: "owner@a.com",
    });

    expect(second.answer).toBe("نسخة أحسن");
    expect(second.status).toBe("closed");
    // COALESCE semantics: the first close time survives the re-close.
    expect(second.closedAt).toBe(firstClosedAt);
  });

  it("answers null for another tenant's gap and leaves it untouched", () => {
    const foreign = createKnowledgeGap({ tenantId: TENANT_B, question: "سؤال B" });

    expect(closeKnowledgeGap({ tenantId: TENANT_A, gapId: foreign.id, answer: "اختراق" })).toBeNull();
    expect(getKnowledgeGap(TENANT_A, "44444444-4444-4444-4444-444444444444")).toBeNull();

    const row = memoryStoreState.knowledgeGaps.find((candidate) => candidate.id === foreign.id);
    expect(row.status).toBe("open");
    expect(row.answer).toBeNull();
    expect(row.closed_at).toBeNull();
  });
});

describe("listKnowledgeGaps", () => {
  beforeEach(() => {
    const a1 = createKnowledgeGap({ tenantId: TENANT_A, question: "أول" });
    const a2 = createKnowledgeGap({ tenantId: TENANT_A, question: "تاني" });
    const b1 = createKnowledgeGap({ tenantId: TENANT_B, question: "Beta" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: a1.id, answer: "جاوب" });
    pinGapTimes(a1.id, { createdAt: "2026-12-01T10:00:00Z", closedAt: "2026-12-01T11:00:00Z" });
    pinGapTimes(a2.id, { createdAt: "2026-12-02T10:00:00Z" });
    pinGapTimes(b1.id, { createdAt: "2026-12-03T10:00:00Z" });
  });

  it("lists newest-first; tenantId is optional for admin cross-tenant listing", () => {
    const all = listKnowledgeGaps();
    expect(all.map((gap) => gap.question)).toEqual(["Beta", "تاني", "أول"]);

    const own = listKnowledgeGaps({ tenantId: TENANT_A });
    expect(own.map((gap) => gap.question)).toEqual(["تاني", "أول"]);
    for (const gap of own) {
      expect(gap.tenantId).toBe(TENANT_A);
    }
  });

  it("filters by status open|closed", () => {
    expect(listKnowledgeGaps({ status: "open" }).map((gap) => gap.question)).toEqual(["Beta", "تاني"]);
    expect(listKnowledgeGaps({ status: "closed" }).map((gap) => gap.question)).toEqual(["أول"]);
  });

  it("filters by createdAt range, inclusive on both ends", () => {
    const gaps = listKnowledgeGaps({ from: "2026-12-01T00:00:00Z", to: "2026-12-02T23:59:59Z" });
    expect(gaps.map((gap) => gap.question)).toEqual(["تاني", "أول"]);
  });

  it("clamps limit to 1..500 and honors offset", () => {
    expect(listKnowledgeGaps({ limit: 2 })).toHaveLength(2);
    // Garbage and zero fall back to the default (100) — inside the clamp.
    expect(listKnowledgeGaps({ limit: "abc" })).toHaveLength(3);
    expect(listKnowledgeGaps({ limit: 0 })).toHaveLength(3);
    // Negative limit clamps up to 1.
    expect(listKnowledgeGaps({ limit: -5 })).toHaveLength(1);

    expect(listKnowledgeGaps({ offset: 2 })).toHaveLength(1);
    expect(listKnowledgeGaps({ offset: -5 })).toHaveLength(3);
    expect(listKnowledgeGaps({ offset: 99 })).toEqual([]);

    // The 500 cap itself: 501 rows can never answer more than 500.
    for (let index = 0; index < 498; index += 1) {
      createKnowledgeGap({ tenantId: TENANT_A, question: `سؤال ${index}` });
    }
    expect(memoryStoreState.knowledgeGaps).toHaveLength(501);
    expect(listKnowledgeGaps({ limit: 1000 })).toHaveLength(500);
    expect(listKnowledgeGaps({ limit: 500 })).toHaveLength(500);
  });
});

describe("summarizeKnowledgeGaps", () => {
  it("counts opened/closed in range, open rows overall, and averages answer time", () => {
    // Opened inside the window and closed inside it — 2h to answer.
    const inRange = createKnowledgeGap({ tenantId: TENANT_A, question: "جوا الريينج" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: inRange.id, answer: "أيوه" });
    pinGapTimes(inRange.id, {
      createdAt: "2026-12-10T10:00:00Z",
      closedAt: "2026-12-10T12:00:00Z",
    });

    // Opened before the window, still open — counts only in `open`.
    createKnowledgeGap({ tenantId: TENANT_A, question: "بره الريينج" });
    const old = memoryStoreState.knowledgeGaps.find((row) => row.question === "بره الريينج");
    old.created_at = new Date("2026-11-15T10:00:00Z");

    // Opened and closed before the window — counts nowhere.
    const stale = createKnowledgeGap({ tenantId: TENANT_A, question: "قديم" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: stale.id, answer: "قديم كمان" });
    pinGapTimes(stale.id, {
      createdAt: "2026-11-01T10:00:00Z",
      closedAt: "2026-11-20T10:00:00Z",
    });

    // Another tenant's in-range row must never count here.
    const foreign = createKnowledgeGap({ tenantId: TENANT_B, question: "Beta" });
    closeKnowledgeGap({ tenantId: TENANT_B, gapId: foreign.id, answer: "Beta answer" });
    pinGapTimes(foreign.id, {
      createdAt: "2026-12-11T10:00:00Z",
      closedAt: "2026-12-11T10:30:00Z",
    });

    const summary = summarizeKnowledgeGaps({
      tenantId: TENANT_A,
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });

    expect(summary).toEqual({
      opened: 1,
      closed: 1,
      open: 1,
      avgTimeToAnswerMs: 7200000,
    });
  });

  it("averages multiple closed rows and rounds to whole milliseconds", () => {
    const first = createKnowledgeGap({ tenantId: TENANT_A, question: "أول" });
    const second = createKnowledgeGap({ tenantId: TENANT_A, question: "تاني" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: first.id, answer: "1" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: second.id, answer: "2" });
    pinGapTimes(first.id, { createdAt: "2026-12-10T10:00:00Z", closedAt: "2026-12-10T10:01:40Z" });
    pinGapTimes(second.id, { createdAt: "2026-12-10T10:00:00Z", closedAt: "2026-12-10T10:03:21Z" });

    // (100000 + 201000) / 2 = 150500 exactly.
    const summary = summarizeKnowledgeGaps({
      tenantId: TENANT_A,
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });
    expect(summary.avgTimeToAnswerMs).toBe(150500);
    expect(summary.opened).toBe(2);
    expect(summary.closed).toBe(2);
    expect(summary.open).toBe(0);
  });

  it("summarizes across all tenants when tenantId is omitted (admin cross-tenant ruling)", () => {
    // Tenant A: one open + one closed-in-range (1h to answer).
    const aOpen = createKnowledgeGap({ tenantId: TENANT_A, question: "A open" });
    pinGapTimes(aOpen.id, { createdAt: "2026-12-10T10:00:00Z" });
    const aClosed = createKnowledgeGap({ tenantId: TENANT_A, question: "A closed" });
    closeKnowledgeGap({ tenantId: TENANT_A, gapId: aClosed.id, answer: "أيوه" });
    pinGapTimes(aClosed.id, {
      createdAt: "2026-12-10T10:00:00Z",
      closedAt: "2026-12-10T11:00:00Z",
    });

    // Tenant B: one closed-in-range (2h to answer).
    const bClosed = createKnowledgeGap({ tenantId: TENANT_B, question: "Beta closed" });
    closeKnowledgeGap({ tenantId: TENANT_B, gapId: bClosed.id, answer: "Beta" });
    pinGapTimes(bClosed.id, {
      createdAt: "2026-12-10T10:00:00Z",
      closedAt: "2026-12-10T12:00:00Z",
    });

    // Omitted tenantId: every tenant counts — the admin no-tenantId summary
    // (Task 10 controller ruling; the tenant clause drops entirely).
    const crossTenant = summarizeKnowledgeGaps({
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });
    expect(crossTenant).toEqual({ opened: 3, closed: 2, open: 1, avgTimeToAnswerMs: 5400000 });

    // An explicit tenantId still scopes the summary to that tenant alone.
    const scoped = summarizeKnowledgeGaps({
      tenantId: TENANT_A,
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });
    expect(scoped).toEqual({ opened: 2, closed: 1, open: 1, avgTimeToAnswerMs: 3600000 });
  });

  it("answers avgTimeToAnswerMs 0 when nothing closed in range", () => {
    const open = createKnowledgeGap({ tenantId: TENANT_A, question: "مفتوح" });
    // Pinned so the assertion does not depend on the wall clock falling
    // inside the fixed December window.
    pinGapTimes(open.id, { createdAt: "2026-12-15T10:00:00Z" });

    const summary = summarizeKnowledgeGaps({
      tenantId: TENANT_A,
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });

    expect(summary).toEqual({ opened: 1, closed: 0, open: 1, avgTimeToAnswerMs: 0 });
  });
});