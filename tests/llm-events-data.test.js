import { describe, it, expect, beforeEach } from "vitest";
import {
  insertLLMEvent,
  listLLMEvents,
  memoryStoreState,
  resetMemoryStore,
} from "../lib/memory-store.js";

// Data-layer tests for the `llm_events` audit log (migration v7), run against
// the in-memory fallback store. The PostgreSQL mirror in lib/db-service.js
// emits the same mapped shapes and filter semantics.

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

// The mapped event contract pinned for Tasks 4/6/9/11 consumers.
const LLM_EVENT_KEYS = [
  "createdAt",
  "detail",
  "eventType",
  "id",
  "model",
  "providerId",
  "providerName",
  "tenantId",
];

beforeEach(() => {
  resetMemoryStore();
});

// Pin distinct creation times so newest-first assertions are deterministic
// (same-millisecond inserts have no guaranteed order), mirroring the
// portal-notifications suite.
function pinCreatedAt(id, iso) {
  const row = memoryStoreState.llmEvents.find((candidate) => candidate.id === id);
  expect(row).toBeTruthy();
  row.created_at = new Date(iso);
}

describe("insertLLMEvent", () => {
  it("maps the event row to the pinned camelCase shape", () => {
    const event = insertLLMEvent({
      tenantId: TENANT_A,
      providerId: "11111111-1111-1111-1111-111111111111",
      providerName: "openai",
      model: "gpt-4o-mini",
      eventType: "provider_failure",
      detail: "timeout after 30s",
    });

    expect(Object.keys(event).sort()).toEqual(LLM_EVENT_KEYS);
    expect(event.id).toBeTruthy();
    expect(event.tenantId).toBe(TENANT_A);
    expect(event.providerId).toBe("11111111-1111-1111-1111-111111111111");
    expect(event.providerName).toBe("openai");
    expect(event.model).toBe("gpt-4o-mini");
    expect(event.eventType).toBe("provider_failure");
    expect(event.detail).toBe("timeout after 30s");
    expect(typeof event.createdAt).toBe("string");
    expect(new Date(event.createdAt).toISOString()).toBe(event.createdAt);
  });

  it("defaults every optional field to null", () => {
    const event = insertLLMEvent({ eventType: "guardrail_violation" });

    expect(event.tenantId).toBeNull();
    expect(event.providerId).toBeNull();
    expect(event.providerName).toBeNull();
    expect(event.model).toBeNull();
    expect(event.detail).toBeNull();
    expect(event.eventType).toBe("guardrail_violation");
  });

  it("normalizes an empty-string tenantId to null — one canonical no-tenant value", () => {
    const event = insertLLMEvent({ tenantId: "", eventType: "provider_failure", detail: "probe" });
    expect(event.tenantId).toBeNull();
    const row = memoryStoreState.llmEvents.find((candidate) => candidate.id === event.id);
    expect(row.tenant_id).toBeNull();
  });

  it("throws EVENT_TYPE_REQUIRED when eventType is empty", () => {
    expect(() => insertLLMEvent({ eventType: "" })).toThrow("EVENT_TYPE_REQUIRED");
    expect(() => insertLLMEvent({ eventType: "   " })).toThrow("EVENT_TYPE_REQUIRED");
    expect(() => insertLLMEvent({})).toThrow("EVENT_TYPE_REQUIRED");
    expect(() => insertLLMEvent()).toThrow("EVENT_TYPE_REQUIRED");
    expect(memoryStoreState.llmEvents).toHaveLength(0);
  });

  it("truncates a long string detail to 500 characters", () => {
    const long = "x".repeat(700);
    const event = insertLLMEvent({ eventType: "rate_limited", detail: long });
    expect(event.detail).toHaveLength(500);
    expect(event.detail).toBe("x".repeat(500));
  });

  it("stringifies object details and truncates them to 500 characters", () => {
    const event = insertLLMEvent({
      eventType: "guardrail_violation",
      detail: { reason: "off_topic", model: "gpt-4o-mini", note: "y".repeat(600) },
    });
    expect(typeof event.detail).toBe("string");
    expect(event.detail).toContain('"reason":"off_topic"');
    expect(event.detail).toHaveLength(500);
  });
});

describe("listLLMEvents", () => {
  beforeEach(() => {
    insertLLMEvent({ tenantId: TENANT_A, eventType: "provider_failure", detail: "a1" });
    insertLLMEvent({ tenantId: TENANT_A, eventType: "provider_recovery", detail: "a2" });
    insertLLMEvent({ tenantId: TENANT_B, eventType: "provider_failure", detail: "b1" });
    insertLLMEvent({ eventType: "rate_limited", detail: "global" });
    pinCreatedAt(memoryStoreState.llmEvents[0].id, "2026-12-01T10:00:00Z");
    pinCreatedAt(memoryStoreState.llmEvents[1].id, "2026-12-02T10:00:00Z");
    pinCreatedAt(memoryStoreState.llmEvents[2].id, "2026-12-03T10:00:00Z");
    pinCreatedAt(memoryStoreState.llmEvents[3].id, "2026-12-04T10:00:00Z");
  });

  it("lists all events newest-first when no filter is given", () => {
    const events = listLLMEvents();
    expect(events).toHaveLength(4);
    expect(events.map((event) => event.detail)).toEqual(["global", "b1", "a2", "a1"]);
  });

  it("filters by tenantId exact match — null-tenant rows are excluded", () => {
    const events = listLLMEvents({ tenantId: TENANT_A });
    expect(events.map((event) => event.detail)).toEqual(["a2", "a1"]);
    for (const event of events) {
      expect(event.tenantId).toBe(TENANT_A);
    }
  });

  it("selects the global bucket for an empty-string tenantId — NULL and '' rows, not no filter", () => {
    // "global" was inserted without a tenant → tenant_id = null, so it is
    // part of the bucket even before any '' rows exist.
    expect(listLLMEvents({ tenantId: "" }).map((event) => event.detail)).toEqual(["global"]);

    // Legacy rows stored with tenant_id = '' join the same bucket.
    memoryStoreState.llmEvents.push({
      id: "evt-legacy-empty",
      tenant_id: "",
      provider_id: null,
      provider_name: null,
      model: null,
      event_type: "provider_failure",
      detail: "legacy",
      created_at: new Date("2026-11-01T10:00:00Z"),
    });
    expect(listLLMEvents({ tenantId: "" }).map((event) => event.detail)).toEqual(["global", "legacy"]);

    // Absent (undefined or omitted) still means "no filter" — every event.
    expect(listLLMEvents({ tenantId: undefined })).toHaveLength(5);
    expect(listLLMEvents()).toHaveLength(5);
    // Non-empty filters are unaffected (exact match; bucket rows excluded).
    expect(listLLMEvents({ tenantId: TENANT_A })).toHaveLength(2);
  });

  it("filters by eventType exact match", () => {
    const events = listLLMEvents({ eventType: "provider_failure" });
    expect(events.map((event) => event.detail)).toEqual(["b1", "a1"]);
  });

  it("filters by createdAt range, inclusive on both ends", () => {
    const events = listLLMEvents({ from: "2026-12-02T00:00:00Z", to: "2026-12-03T23:59:59Z" });
    expect(events.map((event) => event.detail)).toEqual(["b1", "a2"]);
  });

  it("combines tenant, type and range filters", () => {
    const events = listLLMEvents({
      tenantId: TENANT_A,
      eventType: "provider_failure",
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-01T23:59:59Z",
    });
    expect(events.map((event) => event.detail)).toEqual(["a1"]);
  });

  it("clamps limit to 1..500", () => {
    // A single row answers a small limit unchanged.
    expect(listLLMEvents({ limit: 2 })).toHaveLength(2);
    // Garbage and zero fall back to the default (50) — still inside the clamp.
    expect(listLLMEvents({ limit: "abc" })).toHaveLength(4);
    expect(listLLMEvents({ limit: 0 })).toHaveLength(4);
    // Negative limits clamp up to 1.
    expect(listLLMEvents({ limit: -5 })).toHaveLength(1);

    // The 500 cap itself: 501 rows can never answer more than 500.
    for (let index = 0; index < 497; index += 1) {
      insertLLMEvent({ tenantId: TENANT_A, eventType: "bulk", detail: `bulk-${index}` });
    }
    expect(memoryStoreState.llmEvents).toHaveLength(501);
    expect(listLLMEvents({ limit: 1000 })).toHaveLength(500);
    expect(listLLMEvents({ limit: 500 })).toHaveLength(500);
  });

  it("returns ISO createdAt strings on every row", () => {
    for (const event of listLLMEvents()) {
      expect(typeof event.createdAt).toBe("string");
      expect(Number.isNaN(new Date(event.createdAt).getTime())).toBe(false);
    }
  });
});