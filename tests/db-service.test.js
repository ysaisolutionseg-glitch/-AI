import { describe, it, expect, beforeEach, vi } from "vitest";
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
// ---------------------------------------------------------------------------
// PostgreSQL SQL-shape assertions (mocked pg — no live database in tests).
// These pin the deterministic / correct SQL emitted by the data layer, the
// same way tests/migrate-version.test.js pins migration DDL.
// ---------------------------------------------------------------------------

async function loadDbServiceWithMockPg() {
  const statements = [];
  vi.resetModules();
  vi.doMock("../lib/database.js", () => ({
    query: vi.fn(async (sql, params) => {
      statements.push({ sql: String(sql), params });
      return { rows: [], rowCount: 0 };
    }),
    getClient: vi.fn(),
    isDatabaseConfigured: () => true,
  }));
  const mocked = await import("../lib/db-service.js");
  return {
    mocked,
    statements,
    cleanup: async () => {
      vi.doUnmock("../lib/database.js");
      vi.resetModules();
    },
  };
}

describe("lib/db-service — pg SQL determinism (mocked pg)", () => {
  it("getUnitsByExternalIds orders rows deterministically by external_id", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.getUnitsByExternalIds("tenant-1", ["B", "A"]);

    expect(statements).toHaveLength(1);
    const sql = statements[0].sql.replace(/\s+/g, " ");
    expect(sql).toContain("ORDER BY external_id");
    // Parameter layout is unchanged: tenant id first, then every requested id.
    expect(statements[0].params[0]).toBe("tenant-1");
    expect(statements[0].params.slice(1)).toEqual(["B", "A"]);

    await cleanup();
  });

  it("updateKnowledgeFileSyncInfo writes both metadata keys in a single chained expression", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    const updated = await mocked.updateKnowledgeFileSyncInfo("tenant-1", "file-1", {
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      contentHash: "hash-abc",
    });
    // No live pg here: the mocked query returns no rows, so the mapper gets null.
    expect(updated).toBeNull();

    expect(statements).toHaveLength(1);
    const sql = statements[0].sql.replace(/\s+/g, " ");
    // Exactly one metadata assignment — a second one would evaluate against
    // the pre-update row in Postgres and drop one of the two keys.
    expect(sql.match(/metadata =/g)).toHaveLength(1);
    // The chain starts from a COALESCE so a NULL metadata column cannot wipe
    // the write, and both keys are set through nested jsonb_set calls.
    expect(sql).toContain("jsonb_set(COALESCE(metadata, '{}'::jsonb)");
    expect(sql).toContain("'{lastSyncedAt}'");
    expect(sql).toContain("'{contentHash}'");
    // Placeholders are numbered correctly: $1 last_synced_at, $2 content_hash,
    // $3/$4 the metadata values, $5/$6 the WHERE tenant/id.
    expect(sql).toContain("last_synced_at = $1");
    expect(sql).toContain("content_hash = $2");
    expect(sql).toContain("WHERE tenant_id = $5 AND id = $6");
    // Params: column values first, then the metadata values, tenant and file id last.
    expect(statements[0].params).toEqual([
      "2026-12-19T00:00:00.000Z",
      "hash-abc",
      "2026-12-19T00:00:00.000Z",
      "hash-abc",
      "tenant-1",
      "file-1",
    ]);

    await cleanup();
  });

  it("updateKnowledgeFileSyncInfo writes only the metadata key that was provided", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.updateKnowledgeFileSyncInfo("tenant-1", "file-1", { contentHash: "hash-only" });

    const sql = statements[0].sql.replace(/\s+/g, " ");
    expect(sql).toContain("content_hash = $1");
    expect(sql).toContain("WHERE tenant_id = $3 AND id = $4");
    expect(sql).not.toContain("last_synced_at =");
    expect(sql.match(/metadata =/g)).toHaveLength(1);
    expect(sql).toContain("'{contentHash}'");
    expect(sql).not.toContain("'{lastSyncedAt}'");
    expect(statements[0].params).toEqual(["hash-only", "hash-only", "tenant-1", "file-1"]);

    await cleanup();
  });
});

describe("lib/db-service — memory-store unit ordering", () => {
  it("getUnitsByExternalIds returns rows ordered by external_id", async () => {
    resetMemoryStore();
    await db.upsertUnit({ tenantId: "demo", externalId: "UNIT-B", name: "B", price: 2 });
    await db.upsertUnit({ tenantId: "demo", externalId: "UNIT-A", name: "A", price: 1 });

    const units = await db.getUnitsByExternalIds("demo", ["UNIT-B", "UNIT-A"]);
    expect(units.map((u) => u.externalId)).toEqual(["UNIT-A", "UNIT-B"]);
  });
});
