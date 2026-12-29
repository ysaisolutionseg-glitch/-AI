// #12 — analytics SQL aggregation.
//
// getLeadsForAnalytics must aggregate in SQL (COUNT/GROUP BY day, status,
// classification, source, location) instead of loading every row into Node
// memory, while the analytics-report builders produce byte-identical output
// from aggregated rows and raw rows alike (memory/SQL parity). The endpoint
// JSON schemas stay unchanged.

import { describe, it, expect, beforeEach, vi } from "vitest";
import * as db from "../lib/db-service.js";
import * as report from "../lib/analytics-report.js";
import { getFunnelStatsFromRows } from "../lib/analytics.js";
import { resetMemoryStore } from "../lib/memory-store.js";

// ---------------------------------------------------------------------------
// SQL path — mocked pg captures the aggregation query.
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

describe("#12 getLeadsForAnalytics — SQL aggregation (mocked pg)", () => {
  it("aggregates with COUNT/GROUP BY instead of loading raw rows", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.getLeadsForAnalytics({
      tenantId: "t1",
      from: "2026-12-01",
      to: "2026-12-28",
    });

    expect(statements).toHaveLength(1);
    const sql = statements[0].sql.replace(/\s+/g, " ");
    // Aggregation shape: one grouped query, not a full-row scan.
    expect(sql).toContain("COUNT(*)");
    expect(sql).toContain("GROUP BY");
    expect(sql).toContain("to_char");
    // UTC day bucketing matches the JS dateKey() used by the report builders.
    expect(sql).toContain("AT TIME ZONE 'UTC'");
    // Parameterized WHERE, identical date semantics to the previous query.
    expect(sql).toContain("lower(status) <> 'deleted'");
    expect(sql).toContain("tenant_id = $1");
    expect(sql).toContain("created_at >= $2::date");
    expect(sql).toContain("created_at < ($3::date + INTERVAL '1 day')");
    // Phone-presence aggregation keeps the /api/analytics funnel accurate
    // past the admin page cap (intentional extra row field, API schemas
    // unchanged).
    expect(sql).toContain("COUNT(*) FILTER (WHERE phone IS NOT NULL AND btrim(phone) <> '')::int AS phone_count");
    // The old unbounded full-row projection is gone.
    expect(sql).not.toContain("ORDER BY created_at ASC");
    expect(statements[0].params).toEqual(["t1", "2026-12-01", "2026-12-28"]);

    await cleanup();
  });

  it("keeps the deleted-row exclusion and optional filters", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg();

    await mocked.getLeadsForAnalytics();

    const sql = statements[0].sql.replace(/\s+/g, " ");
    expect(sql).toContain("lower(status) <> 'deleted'");
    expect(sql).not.toContain("tenant_id = $1");
    expect(statements[0].params).toEqual([]);

    await cleanup();
  });

  it("maps aggregated rows back to the report-builder row shape", async () => {
    const { mocked, cleanup } = await loadDbServiceWithMockPg(() => ({
      rows: [
        {
          day: "2026-12-27",
          status: "new",
          classification: "Hot",
          source: "chat",
          location: "التجمع",
          count: 4,
          phone_count: 3,
        },
      ],
      rowCount: 1,
    }));

    const rows = await mocked.getLeadsForAnalytics({ tenantId: "t1" });

    // Intentional extra field: phone_count (phone-presence aggregation for
    // the uncapped /api/analytics funnel). API response schemas unchanged.
    expect(rows).toEqual([
      {
        created_at: "2026-12-27",
        status: "new",
        classification: "Hot",
        source: "chat",
        location: "التجمع",
        count: 4,
        phone_count: 3,
      },
    ]);
    // The integration contract (tests/integration/neon.test.js) reads raw
    // keys off these rows.
    expect(Array.isArray(rows)).toBe(true);
    expect(rows[0].source).toBe("chat");
    expect(rows[0].status).toBe("new");

    await cleanup();
  });

  it("weights the funnel by count and phone_count over SQL-shaped rows", async () => {
    const { mocked, cleanup } = await loadDbServiceWithMockPg(() => ({
      rows: [
        {
          day: "2026-12-27",
          status: "new",
          classification: "Hot",
          source: "chat",
          location: "التجمع",
          count: 4,
          phone_count: 3,
        },
        {
          day: "2026-12-27",
          status: "new",
          classification: "Hot",
          source: "",
          location: "—",
          count: 2,
          phone_count: 0,
        },
      ],
      rowCount: 2,
    }));

    const rows = await mocked.getLeadsForAnalytics({ tenantId: "t1" });
    // 6 leads total, 4 with a source, 3 with a phone — past any page cap.
    expect(getFunnelStatsFromRows(rows)).toEqual({
      visitors: 4,
      startedChat: 4,
      completed: 3,
      saved: 6,
    });

    await cleanup();
  });
});

// ---------------------------------------------------------------------------
// Memory/SQL parity — the report builders must produce identical output from
// raw rows (memory backend) and count-weighted aggregated rows (SQL backend).
// ---------------------------------------------------------------------------

function aggregateRowsLikeSql(rows) {
  const groups = new Map();
  for (const row of rows) {
    // Mirrors the SQL WHERE lower(status) <> 'deleted'.
    if (String(row.status || "").toLowerCase() === "deleted") continue;
    const day =
      row.created_at instanceof Date
        ? row.created_at.toISOString().slice(0, 10)
        : String(row.created_at).slice(0, 10);
    const key = JSON.stringify([day, row.status, row.classification, row.source, row.location]);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(key, {
        created_at: day,
        status: row.status,
        classification: row.classification,
        source: row.source,
        location: row.location,
        count: 1,
      });
    }
  }
  return [...groups.values()];
}

describe("#12 analytics-report — memory/SQL parity", () => {
  const NOW = new Date("2026-12-28T12:00:00.000Z");

  const RAW_ROWS = [
    {
      status: "new",
      classification: "Hot",
      source: "chat",
      location: "التجمع",
      created_at: new Date("2026-12-25T10:00:00.000Z"),
    },
    {
      status: "Contacted",
      classification: "Warm",
      source: "widget",
      location: "التجمع",
      created_at: new Date("2026-12-26T23:00:00.000Z"),
    },
    {
      status: "won",
      classification: "Hot",
      source: "chat",
      location: "المعادي",
      created_at: new Date("2026-12-26T01:00:00.000Z"),
    },
    {
      status: "qualified",
      classification: "Cold",
      source: "chat",
      location: "6 أكتوبر",
      created_at: new Date("2026-12-20T05:00:00.000Z"),
    },
    {
      status: "lost",
      classification: "Unqualified",
      source: null,
      location: null,
      created_at: new Date("2026-12-21T05:00:00.000Z"),
    },
    {
      // Soft-deleted: excluded by SQL, skipped by the builders.
      status: "Deleted",
      classification: "Hot",
      source: "chat",
      location: "—",
      created_at: new Date("2026-12-26T05:00:00.000Z"),
    },
  ];

  it("buildAnalyticsOverview is identical for aggregated and raw rows", () => {
    const aggregated = aggregateRowsLikeSql(RAW_ROWS);
    expect(report.buildAnalyticsOverview(aggregated, { days: 30, now: NOW })).toEqual(
      report.buildAnalyticsOverview(RAW_ROWS, { days: 30, now: NOW }),
    );
  });

  it("buildDailySeries is identical for aggregated and raw rows", () => {
    const aggregated = aggregateRowsLikeSql(RAW_ROWS);
    expect(report.buildDailySeries(aggregated, 30, NOW)).toEqual(
      report.buildDailySeries(RAW_ROWS, 30, NOW),
    );
  });

  it("buildStatusTotals / funnel / sources / locations are identical", () => {
    const aggregated = aggregateRowsLikeSql(RAW_ROWS);
    expect(report.buildStatusTotals(aggregated)).toEqual(report.buildStatusTotals(RAW_ROWS));
    expect(report.buildConversionFunnel(aggregated)).toEqual(
      report.buildConversionFunnel(RAW_ROWS),
    );
    expect(report.buildSourceBreakdown(aggregated)).toEqual(
      report.buildSourceBreakdown(RAW_ROWS),
    );
    expect(report.buildTopLocations(aggregated, 5)).toEqual(
      report.buildTopLocations(RAW_ROWS, 5),
    );
  });

  it("aggregated rows actually carry counts (sanity for the parity above)", () => {
    const aggregated = aggregateRowsLikeSql(RAW_ROWS);
    const total = aggregated.reduce((sum, row) => sum + row.count, 0);
    expect(total).toBe(5); // 6 raw rows minus the deleted one
  });
});

// ---------------------------------------------------------------------------
// Memory backend end-to-end through lib/db-service.js (real code path).
// ---------------------------------------------------------------------------

describe("#12 getLeadsForAnalytics — memory backend", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("feeds buildAnalyticsOverview with unchanged totals", async () => {
    await db.saveLead({
      tenantId: "demo",
      name: "New Hot",
      phone: "01000000001",
      classification: "Hot",
      status: "new",
      source: "chat",
      location: "التجمع",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "Won Hot",
      phone: "01000000002",
      classification: "Hot",
      status: "won",
      source: "widget",
      location: "التجمع",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "Gone",
      phone: "01000000003",
      classification: "Cold",
      status: "Deleted",
      source: "chat",
      location: "—",
    });

    const rows = await db.getLeadsForAnalytics({ tenantId: "demo" });
    expect(rows).toHaveLength(2);
    const overview = report.buildAnalyticsOverview(rows, {
      days: 7,
      now: new Date("2026-12-28T12:00:00.000Z"),
    });
    expect(overview.totals.leads).toBe(2);
    expect(overview.totals.hot).toBe(2);
    expect(overview.totals.won).toBe(1);
    expect(overview.bySource).toEqual({ chat: 1, widget: 1 });
    expect(overview.funnel.find((stage) => stage.stage === "leads").count).toBe(2);
  });

  it("carries a phone-presence count per lead (memory/SQL funnel parity)", async () => {
    await db.saveLead({
      tenantId: "demo",
      name: "With Phone",
      phone: "01000000009",
      classification: "Hot",
      status: "new",
      source: "chat",
      location: "A",
    });
    await db.saveLead({
      tenantId: "demo",
      name: "No Phone",
      phone: "   ", // whitespace trims to empty -> no phone
      classification: "Hot",
      status: "new",
      source: "widget",
      location: "B",
    });

    const rows = await db.getLeadsForAnalytics({ tenantId: "demo" });
    expect(rows).toHaveLength(2);
    const chatRow = rows.find((row) => row.source === "chat");
    const widgetRow = rows.find((row) => row.source === "widget");
    expect(chatRow.phone_count).toBe(1);
    expect(widgetRow.phone_count).toBe(0);

    // The weighted funnel over memory rows matches the SQL-weighted shape.
    expect(getFunnelStatsFromRows(rows)).toEqual({
      visitors: 2,
      startedChat: 2,
      completed: 1,
      saved: 2,
    });
  });
});