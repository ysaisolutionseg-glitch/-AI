import { describe, it, expect, beforeEach } from "vitest";
import * as db from "../lib/db-service.js";
import { resetMemoryStore } from "../lib/memory-store.js";

// Unit tests run against the in-memory fallback store: the idempotency-key
// rules asserted here (tenant-scoped uniqueness on attributes.idempotency_key)
// mirror the PostgreSQL unique index added by the migration.

beforeEach(() => {
  resetMemoryStore();
});

function leadPayload(overrides = {}) {
  return {
    name: "Ahmed",
    phone: "01008920677",
    propertyType: "شقة",
    source: "widget",
    ...overrides,
  };
}

describe("lib/db-service — lead idempotency key", () => {
  it("stores the idempotency key inside lead attributes", async () => {
    const saved = await db.saveLead(leadPayload({ attributes: { idempotency_key: "key-1" } }));
    expect(saved.success).toBe(true);
    expect(saved.lead.Attributes.idempotency_key).toBe("key-1");
  });

  it("rejects a second lead with the same tenant-scoped key", async () => {
    const first = await db.saveLead(leadPayload({ attributes: { idempotency_key: "key-dup" } }));
    expect(first.success).toBe(true);

    const second = await db.saveLead(leadPayload({ attributes: { idempotency_key: "key-dup" } }));
    expect(second.success).toBe(false);
    expect(second.duplicate).toBe(true);

    const { leads, count } = await db.getLeads();
    expect(count).toBe(1);
    expect(leads[0].Attributes.idempotency_key).toBe("key-dup");
  });

  it("scopes the uniqueness to the tenant", async () => {
    const other = await db.createTenant({ name: "Other Agency", slug: "other-agency" });
    expect(other).not.toBeNull();

    const first = await db.saveLead(leadPayload({ tenantId: "demo", attributes: { idempotency_key: "shared-key" } }));
    const second = await db.saveLead(
      leadPayload({ tenantId: other.id, attributes: { idempotency_key: "shared-key" } }),
    );
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);

    const { count } = await db.getLeads();
    expect(count).toBe(2);
  });

  it("still allows unlimited leads without a key", async () => {
    const first = await db.saveLead(leadPayload());
    const second = await db.saveLead(leadPayload());
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);

    const { count } = await db.getLeads();
    expect(count).toBe(2);
  });

  it("ignores blank or non-string keys", async () => {
    const first = await db.saveLead(leadPayload({ attributes: { idempotency_key: "  " } }));
    const second = await db.saveLead(leadPayload({ attributes: { idempotency_key: 42 } }));
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
  });
});