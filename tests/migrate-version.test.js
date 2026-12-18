import { describe, it, expect, beforeEach, vi } from "vitest";

// Fake PostgreSQL for migration-runner tests: records every statement, the
// advisory lock calls, and the schema_migrations rows.
function createFakeDatabase({ appliedVersions = [], failFirstStatement = false } = {}) {
  const state = {
    applied: new Set(appliedVersions),
    statements: [],
    events: [],
    lockFailures: failFirstStatement,
  };

  const client = {
    query: vi.fn(async (sql, params = []) => {
      const text = String(sql);
      if (text.includes("pg_advisory_lock")) {
        state.events.push("lock");
        return { rows: [] };
      }
      if (text.includes("pg_advisory_unlock")) {
        state.events.push("unlock");
        return { rows: [] };
      }
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(text)) {
        state.events.push(text.trim().toUpperCase());
        return { rows: [] };
      }
      if (text.includes("INSERT INTO schema_migrations")) {
        state.applied.add(Number(params[0]));
        state.events.push(`record:${params[0]}`);
        return { rows: [] };
      }
      if (text.includes("schema_migrations")) {
        // bookkeeping for the version table itself is never the failing statement
        state.statements.push(text);
        state.events.push("statement");
        return { rows: [] };
      }
      if (state.lockFailures) {
        state.lockFailures = false;
        state.events.push("statement:failed");
        throw new Error("DDL failed");
      }
      state.statements.push(text);
      state.events.push("statement");
      return { rows: [] };
    }),
    release: vi.fn(),
  };

  const query = vi.fn(async (sql) => {
    const text = String(sql);
    if (text.includes("MAX(version)")) {
      const version = state.applied.size ? Math.max(...state.applied) : 0;
      return { rows: [{ version }] };
    }
    if (text.includes("schema_migrations")) {
      return { rows: [] };
    }
    return { rows: [] };
  });

  return { state, client, query };
}

async function loadMigrate(fake) {
  vi.resetModules();
  vi.doMock("../lib/database.js", () => ({
    query: fake.query,
    getClient: vi.fn(async () => fake.client),
    isDatabaseConfigured: () => true,
    testConnection: vi.fn(async () => ({ connected: true })),
  }));
  return import("../lib/migrate.js");
}

describe("lib/migrate — versioned migrations", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../lib/database.js");
  });

  it("records the applied schema version in schema_migrations", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    const result = await migrate.run();

    expect(result.migrated).toBe(true);
    expect(result.version).toBe(migrate.SCHEMA_VERSION);
    expect(fake.state.applied.has(migrate.SCHEMA_VERSION)).toBe(true);
    const created = fake.state.statements.find((sql) => sql.includes("schema_migrations"));
    expect(created).toBeTruthy();
    expect(created).toContain("CREATE TABLE IF NOT EXISTS");
  });

  it("takes a postgres advisory lock while migrating and releases it", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const lockIndex = fake.state.events.indexOf("lock");
    const unlockIndex = fake.state.events.indexOf("unlock");
    const firstStatement = fake.state.events.indexOf("statement");

    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(unlockIndex).toBeGreaterThan(lockIndex);
    expect(firstStatement).toBeGreaterThan(lockIndex);
    expect(fake.client.release).toHaveBeenCalled();
  });

  it("keeps the recorded version unchanged when a migration fails", async () => {
    const fake = createFakeDatabase({ failFirstStatement: true });
    const migrate = await loadMigrate(fake);

    await expect(migrate.run()).rejects.toThrow(/DDL failed/);
    expect(fake.state.applied.size).toBe(0);
    expect(fake.state.events).toContain("ROLLBACK");
  });

  it("can retry after a failed migration run", async () => {
    const fake = createFakeDatabase({ failFirstStatement: true });
    const migrate = await loadMigrate(fake);

    await expect(migrate.run()).rejects.toThrow(/DDL failed/);
    const second = await migrate.run();

    expect(second.migrated).toBe(true);
    expect(fake.state.applied.has(migrate.SCHEMA_VERSION)).toBe(true);
  });

  it("reports a mismatch when the database is behind", async () => {
    const fake = createFakeDatabase({ appliedVersions: [] });
    const migrate = await loadMigrate(fake);

    const status = await migrate.verifySchemaVersion();

    expect(status.ok).toBe(false);
    expect(status.applied).toBe(0);
    expect(status.expected).toBe(migrate.SCHEMA_VERSION);
  });

  it("reports a match when the database is at the expected version", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();
    const status = await migrate.verifySchemaVersion();

    expect(status.ok).toBe(true);
    expect(status.applied).toBe(migrate.SCHEMA_VERSION);
  });

  it("adds the tenant-scoped idempotency-key unique index for widget leads", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const indexStatements = normalized.filter((sql) =>
      sql.includes("uq_leads_tenant_idempotency_key"),
    );
    expect(indexStatements).toHaveLength(1);
    const ddl = indexStatements[0];
    // Idempotent DDL: re-running the migration must not fail.
    expect(ddl).toContain("CREATE UNIQUE INDEX IF NOT EXISTS");
    expect(ddl).toContain("ON leads (tenant_id, (attributes->>'idempotency_key'))");
    expect(ddl).toContain("WHERE attributes ? 'idempotency_key'");
  });

  it("skips migration when no database is configured", async () => {
    vi.resetModules();
    vi.doMock("../lib/database.js", () => ({
      query: vi.fn(),
      getClient: vi.fn(),
      isDatabaseConfigured: () => false,
      testConnection: vi.fn(async () => ({ connected: false, reason: "not configured" })),
    }));
    const migrate = await import("../lib/migrate.js");

    const result = await migrate.run();

    expect(result.migrated).toBe(false);
    expect(result.reason).toMatch(/DATABASE_URL/i);
  });
});
