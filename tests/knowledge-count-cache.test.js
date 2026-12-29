// #13 (lib-side prep) — countKnowledgeFilesCached in lib/db-service.js.
//
// The chat path counts a tenant's knowledge files twice per message
// (maybeAnswerKnowledge + the knowledgeCount lookup). A bounded 30-60s TTL
// cache removes the duplicate reads; every knowledge-file mutation owned by
// db-service (create/delete/restore) invalidates the cached count so the
// number can never go stale through a mutation.

import { describe, it, expect, beforeEach, vi } from "vitest";
import * as db from "../lib/db-service.js";
import { resetMemoryStore } from "../lib/memory-store.js";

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

describe("#13 countKnowledgeFilesCached — SQL path query counts", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("serves repeated counts from cache and re-reads after a mutation", async () => {
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg((sql) => {
      if (/COUNT\(\*\)/i.test(String(sql))) {
        return { rows: [{ count: 2 }], rowCount: 1 };
      }
      return { rows: [{ id: "file-1" }], rowCount: 1 };
    });

    const first = await mocked.countKnowledgeFilesCached("t1");
    const second = await mocked.countKnowledgeFilesCached("t1");
    expect(first).toBe(2);
    expect(second).toBe(2);
    // Exactly one COUNT query for two reads.
    const countQueries = statements.filter((s) => /COUNT\(\*\)/i.test(s.sql));
    expect(countQueries).toHaveLength(1);

    // A create invalidates the cached count for that tenant.
    await mocked.createKnowledgeFile({ tenantId: "t1", name: "new.xlsx", checksum: "c1" });
    await mocked.countKnowledgeFilesCached("t1");
    const countQueriesAfterCreate = statements.filter((s) => /COUNT\(\*\)/i.test(s.sql));
    expect(countQueriesAfterCreate.length).toBeGreaterThanOrEqual(2);

    // Other tenants keep their own cache entries.
    await mocked.countKnowledgeFilesCached("t2");
    const t2Queries = statements.filter(
      (s) => /COUNT\(\*\)/i.test(s.sql) && s.params?.[0] === "t2",
    );
    expect(t2Queries).toHaveLength(1);

    await cleanup();
  });

  it("expires the cached count after the TTL", async () => {
    vi.useFakeTimers();
    const { mocked, statements, cleanup } = await loadDbServiceWithMockPg(() => ({
      rows: [{ count: 1 }],
      rowCount: 1,
    }));

    expect(mocked.KNOWLEDGE_COUNT_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);
    expect(mocked.KNOWLEDGE_COUNT_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);

    await mocked.countKnowledgeFilesCached("t1");
    vi.advanceTimersByTime(mocked.KNOWLEDGE_COUNT_CACHE_TTL_MS + 1);
    await mocked.countKnowledgeFilesCached("t1");

    const countQueries = statements.filter((s) => /COUNT\(\*\)/i.test(s.sql));
    expect(countQueries).toHaveLength(2);

    await cleanup();
    vi.useRealTimers();
  });
});

describe("#13 countKnowledgeFilesCached — memory backend behavior", () => {
  beforeEach(() => {
    resetMemoryStore();
    db.invalidateKnowledgeCountCache();
  });

  it("reflects creates and deletes without going stale", async () => {
    expect(await db.countKnowledgeFilesCached("demo")).toBe(0);

    const created = await db.createKnowledgeFile({
      tenantId: "demo",
      name: "prices.xlsx",
      originalName: "prices.xlsx",
      fileType: "xlsx",
      checksum: "sum-1",
    });
    expect(created).not.toBeNull();
    expect(await db.countKnowledgeFilesCached("demo")).toBe(1);

    await db.deleteKnowledgeFile("demo", created.id);
    expect(await db.countKnowledgeFilesCached("demo")).toBe(0);
  });

  it("restoreSnapshot clears every cached count", async () => {
    await db.createKnowledgeFile({
      tenantId: "demo",
      name: "a.xlsx",
      checksum: "sum-a",
    });
    await db.countKnowledgeFilesCached("demo");
    expect(await db.countKnowledgeFilesCached("demo")).toBe(1);

    await db.restoreSnapshot({
      tenants: [{ id: "demo", name: "Demo", slug: "ys-demo", config: {}, status: "active" }],
      leads: [],
      conversations: [],
      channelConfigs: [],
      channelSessions: [],
      knowledgeFiles: [
        { id: "f1", tenant_id: "demo", name: "b.xlsx", checksum: "sum-b" },
        { id: "f2", tenant_id: "demo", name: "c.xlsx", checksum: "sum-c" },
      ],
      knowledgeRows: [],
    });

    expect(await db.countKnowledgeFilesCached("demo")).toBe(2);
  });

  it("matches the uncached countKnowledgeFiles contract", async () => {
    await db.createKnowledgeFile({ tenantId: "demo", name: "x.xlsx", checksum: "x" });
    expect(await db.countKnowledgeFilesCached("demo")).toBe(await db.countKnowledgeFiles("demo"));
  });
});