// #11 — handleLeadsList filter push-down (lib-side contract).
//
// getLeads must accept classification/status/from/to/search/limit/offset and
// push every one of them into PARAMETERIZED SQL on the PostgreSQL path, while
// the in-memory fallback keeps the exact same filtering semantics. The
// response shape grows `filteredCount` next to the existing `leads`/`count`
// keys; callers that pass no filters keep working byte-identically.

import { describe, it, expect, beforeEach, vi } from "vitest";
import * as db from "../lib/db-service.js";
import { resetMemoryStore } from "../lib/memory-store.js";
import { statusVariants } from "../lib/lead-status.js";

// ---------------------------------------------------------------------------
// SQL path — mocked pg captures every statement and parameter list, in the
// same style as the "pg SQL determinism" block of tests/db-service.test.js.
// ---------------------------------------------------------------------------

async function loadDbServiceWithMockPg(queryHandler) {
  const statements = [];
  vi.resetModules();
  vi.doMock("../lib/database.js", () => ({
    query: vi.fn(async (sql, params) => {
      statements.push({ sql: String(sql), params });
      return queryHandler ? queryHandler(String(sql), params) : { rows: [], rowCount: 0 };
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

const LEAD_ROW = {
  id: "lead-1",
  tenant_id: "t1",
  name: "Ahmed",
  phone: "01000000001",
  location: "التجمع",
  property_type: "شقة",
  purpose: "sale",
  classification: "Hot",
  status: "new",
  source: "chat",
  created_at: "2026-01-15T10:00:00.000Z",
};

describe("#11 getLeads — SQL filter push-down (mocked pg)", () => {
  it("pushes every filter into parameterized SQL conditions", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.getLeads({
      tenantId: "t1",
      classification: "Hot",
      status: "contacted",
      from: "2026-01-01",
      to: "2026-01-31",
      search: "Ahmed",
      limit: 50,
      offset: 10,
    });

    expect(statements).toHaveLength(2);
    const countSql = statements[0].sql.replace(/\s+/g, " ");
    const dataSql = statements[1].sql.replace(/\s+/g, " ");

    // Every filter is a bound parameter — never an interpolated literal.
    expect(countSql).toContain("tenant_id = $1");
    expect(countSql).toContain("classification = $2");
    expect(countSql).toContain("lower(status) = ANY($3::text[])");
    expect(countSql).toContain("created_at >= $4::timestamptz");
    expect(countSql).toContain("created_at < ($5::date + INTERVAL '1 day')");
    expect(countSql).toContain("name ILIKE $6");
    expect(countSql).toContain("phone ILIKE $6");
    expect(countSql).toContain("location ILIKE $6");
    expect(countSql).toContain("property_type ILIKE $6");
    expect(countSql).toContain("purpose ILIKE $6");
    // The search term never appears as a SQL literal.
    expect(countSql).not.toContain("Ahmed");

    // Parameter layout: filters first, then LIMIT/OFFSET on the data query.
    expect(statements[0].params).toEqual([
      "t1",
      "Hot",
      statusVariants("contacted").map((value) => value.toLowerCase()),
      "2026-01-01",
      "2026-01-31",
      "%Ahmed%",
    ]);
    expect(dataSql).toContain("LIMIT $7 OFFSET $8");
    expect(statements[1].params).toEqual([...statements[0].params, 50, 10]);

    await cleanup();
  });

  it("keeps the legacy no-filter query shape for existing callers", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    // Admin overview / legacy /api/analytics call getLeads with no filters.
    await mocked.getLeads();

    expect(statements).toHaveLength(2);
    const countSql = statements[0].sql.replace(/\s+/g, " ");
    expect(countSql).toContain("1=1");
    expect(countSql).toContain("status <> 'Deleted'");
    expect(countSql).not.toContain("tenant_id =");
    expect(countSql).not.toContain("classification =");
    expect(countSql).not.toContain("ILIKE");
    // No filters => only LIMIT/OFFSET are bound.
    expect(statements[0].params).toEqual([]);
    expect(statements[1].params).toEqual([100, 0]);

    await cleanup();
  });

  it("returns { leads, count, filteredCount } with count = SQL total, filteredCount = page size", async () => {
    const { mocked, cleanup } = await loadDbServiceWithMockPg((sql) => {
      if (/^\s*SELECT COUNT/i.test(String(sql))) {
        return { rows: [{ count: 3 }], rowCount: 1 };
      }
      return { rows: [LEAD_ROW], rowCount: 1 };
    });

    const result = await mocked.getLeads({ tenantId: "t1" });

    expect(result).toHaveProperty("leads");
    expect(result).toHaveProperty("count");
    expect(result).toHaveProperty("filteredCount");
    expect(result.count).toBe(3); // total matching rows across pages
    expect(result.filteredCount).toBe(1); // leads present in this response
    expect(result.leads).toHaveLength(1);

    await cleanup();
  });

  it("clamps limit/offset on the SQL path", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.getLeads({ limit: 10_000, offset: -5 });

    expect(statements[1].params).toEqual([500, 0]);

    await cleanup();
  });
});

// ---------------------------------------------------------------------------
// Memory path — the real in-memory fallback store through lib/db-service.js.
// ---------------------------------------------------------------------------

describe("#11 getLeads — memory fallback filter semantics", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  async function seedLeads() {
    // The memory fallback's resolveTenantId folds unknown tenants into the
    // demo fallback by design (lib/memory-store.js), so the second tenant
    // must exist for the cross-tenant isolation assertions to be meaningful.
    await db.createTenant({ id: "other", name: "Other Agency", slug: "other" });
    await db.saveLead({
      tenantId: "demo",
      name: "Ahmed",
      phone: "01000000001",
      classification: "Hot",
      status: "new",
      source: "widget",
      location: "التجمع",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "Mona",
      phone: "01000000002",
      classification: "Warm",
      status: "contacted",
      source: "chat",
      location: "زايد",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "Karim",
      phone: "01000000003",
      classification: "Cold",
      status: "won",
      source: "chat",
      location: "المعادي",
    });
    await db.saveLead({
      tenantId: "other",
      name: "Outside",
      phone: "01000000004",
      classification: "Hot",
      status: "new",
      source: "chat",
      location: "التجمع",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "Gone",
      phone: "01000000005",
      classification: "Hot",
      status: "Deleted",
      source: "chat",
      location: "—",
    });
  }

  it("filters by classification", async () => {
    await seedLeads();
    const result = await db.getLeads({ tenantId: "demo", classification: "Hot" });
    expect(result.leads.map((lead) => lead.Name)).toEqual(["Ahmed"]);
    expect(result.count).toBe(1);
    expect(result.filteredCount).toBe(1);
  });

  it("filters by status using the same variants as SQL", async () => {
    await seedLeads();
    const result = await db.getLeads({ tenantId: "demo", status: "Contacted" });
    expect(result.leads.map((lead) => lead.Name)).toEqual(["Mona"]);
    const legacy = await db.getLeads({ tenantId: "demo", status: "New Lead" });
    expect(legacy.leads.map((lead) => lead.Name)).toEqual(["Ahmed"]);
  });

  it("hides soft-deleted leads unless the status filter asks for them", async () => {
    await seedLeads();
    const visible = await db.getLeads({ tenantId: "demo" });
    expect(visible.leads.map((lead) => lead.Name).sort()).toEqual(["Ahmed", "Karim", "Mona"]);
    expect(visible.count).toBe(3);
    const deleted = await db.getLeads({ tenantId: "demo", status: "Deleted" });
    expect(deleted.leads.map((lead) => lead.Name)).toEqual(["Gone"]);
  });

  it("filters by date range inclusively on the to-day", async () => {
    await seedLeads();
    const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const within = await db.getLeads({ tenantId: "demo", from });
    expect(within.count).toBe(3);
    const to = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const outside = await db.getLeads({ tenantId: "demo", to });
    expect(outside.count).toBe(0);
  });

  it("searches name/phone/location case-insensitively", async () => {
    await seedLeads();
    const byName = await db.getLeads({ search: "ahmed" });
    expect(byName.leads.map((lead) => lead.Name)).toEqual(["Ahmed"]);
    const byPhone = await db.getLeads({ search: "01000000002" });
    expect(byPhone.leads.map((lead) => lead.Name)).toEqual(["Mona"]);
    const byLocation = await db.getLeads({ search: "المعادي" });
    expect(byLocation.leads.map((lead) => lead.Name)).toEqual(["Karim"]);
  });

  it("paginates beyond the first page with count = total matches", async () => {
    for (let i = 0; i < 120; i += 1) {
      await db.saveLead({
        tenantId: "demo",
        name: `Lead ${i}`,
        phone: `010${String(i).padStart(8, "0")}`,
        classification: "Unqualified",
        status: "new",
        source: "chat",
      });
    }
    const first = await db.getLeads({ tenantId: "demo", limit: 50 });
    expect(first.leads).toHaveLength(50);
    expect(first.count).toBe(120);
    expect(first.filteredCount).toBe(50);

    const last = await db.getLeads({ tenantId: "demo", limit: 50, offset: 100 });
    expect(last.leads).toHaveLength(20);
    expect(last.count).toBe(120);
    expect(last.filteredCount).toBe(20);
  });

  it("keeps the response shape for filter-less callers", async () => {
    await seedLeads();
    const result = await db.getLeads();
    expect(Object.keys(result).sort()).toEqual(["count", "filteredCount", "leads"]);
    // demo tenant + other tenant, minus the soft-deleted lead.
    expect(result.count).toBe(4);
    expect(result.filteredCount).toBe(4);
  });
});