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

  // --- Version 4 (Catalog v1) tests ---

  it("adds projects table with required fields and indexes", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createProjects = normalized.find((sql) => sql.includes("CREATE TABLE IF NOT EXISTS projects"));
    expect(createProjects).toBeTruthy();
    expect(createProjects).toContain("id");
    expect(createProjects).toContain("tenant_id");
    expect(createProjects).toContain("name");
    expect(createProjects).toContain("slug");
    expect(createProjects).toContain("description");
    expect(createProjects).toContain("location");
    expect(createProjects).toContain("developer");
    expect(createProjects).toContain("status");
    expect(createProjects).toContain("created_at");
    expect(createProjects).toContain("updated_at");
    // Indexes
    const idxTenant = normalized.find((sql) => sql.includes("idx_projects_tenant_id"));
    expect(idxTenant).toBeTruthy();
    const idxSlug = normalized.find((sql) => sql.includes("uq_projects_tenant_slug"));
    expect(idxSlug).toBeTruthy();
  });

  it("adds units table with required fields and indexes", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createUnits = normalized.find((sql) => sql.includes("CREATE TABLE IF NOT EXISTS units"));
    expect(createUnits).toBeTruthy();
    expect(createUnits).toContain("id");
    expect(createUnits).toContain("tenant_id");
    expect(createUnits).toContain("project_id");
    expect(createUnits).toContain("external_id");
    expect(createUnits).toContain("name");
    expect(createUnits).toContain("property_type");
    expect(createUnits).toContain("purpose");
    expect(createUnits).toContain("area_m2");
    expect(createUnits).toContain("bedrooms");
    expect(createUnits).toContain("bathrooms");
    expect(createUnits).toContain("finishing");
    expect(createUnits).toContain("price");
    expect(createUnits).toContain("down_payment_pct");
    expect(createUnits).toContain("installment_years");
    expect(createUnits).toContain("installment_freq");
    expect(createUnits).toContain("maturity_payments");
    expect(createUnits).toContain("availability");
    expect(createUnits).toContain("description");
    expect(createUnits).toContain("created_at");
    expect(createUnits).toContain("updated_at");
    // Indexes
    const idxTenant = normalized.find((sql) => sql.includes("idx_units_tenant_id"));
    expect(idxTenant).toBeTruthy();
    const idxProject = normalized.find((sql) => sql.includes("idx_units_project_id"));
    expect(idxProject).toBeTruthy();
    const idxAvailability = normalized.find((sql) => sql.includes("idx_units_availability"));
    expect(idxAvailability).toBeTruthy();
    const idxPrice = normalized.find((sql) => sql.includes("idx_units_price"));
    expect(idxPrice).toBeTruthy();
    const idxTypePurpose = normalized.find((sql) => sql.includes("idx_units_type_purpose"));
    expect(idxTypePurpose).toBeTruthy();
    const idxExternalId = normalized.find((sql) => sql.includes("uq_units_tenant_external_id"));
    expect(idxExternalId).toBeTruthy();
    // GIN index for Arabic text search (uses to_tsvector)
    const ginIndex = normalized.find((sql) => sql.includes("to_tsvector") && sql.includes("units") && sql.includes("GIN"));
    expect(ginIndex).toBeTruthy();
  });

  it("adds bot_paused columns to channel_sessions", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const alterSession = normalized.filter((sql) => sql.includes("ALTER TABLE channel_sessions ADD COLUMN"));
    const botPaused = alterSession.find((sql) => sql.includes("bot_paused"));
    const pausedBy = alterSession.find((sql) => sql.includes("paused_by"));
    const pausedAt = alterSession.find((sql) => sql.includes("paused_at"));
    expect(botPaused).toBeTruthy();
    expect(botPaused).toContain("DEFAULT false");
    expect(pausedBy).toBeTruthy();
    expect(pausedAt).toBeTruthy();
  });

  it("adds unique partial index uq_conversations_inbound on conversations", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const indexStmt = normalized.find((sql) => sql.includes("uq_conversations_inbound"));
    expect(indexStmt).toBeTruthy();
    expect(indexStmt).toContain("CREATE UNIQUE INDEX IF NOT EXISTS");
    expect(indexStmt).toContain("ON conversations (tenant_id, channel, external_message_id)");
    expect(indexStmt).toContain("WHERE external_message_id IS NOT NULL");
  });

  it("increments SCHEMA_VERSION to 8", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6] });
    const migrate = await loadMigrate(fake);

    expect(migrate.SCHEMA_VERSION).toBe(8);
  });

  // --- Version 5 (portal auth) tests ---

  it("applies all migrations and reports the applied schema version as at least 5", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();
    const version = await migrate.getAppliedSchemaVersion();

    expect(version).toBeGreaterThanOrEqual(5);
  });

  it("adds tenant_users table with required columns and unique email", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createTable = normalized.find((sql) =>
      sql.includes("CREATE TABLE IF NOT EXISTS tenant_users"),
    );
    expect(createTable).toBeTruthy();
    for (const column of [
      "id",
      "tenant_id",
      "email",
      "password_hash",
      "role",
      "status",
      "created_at",
      "last_login_at",
    ]) {
      expect(createTable).toContain(column);
    }
    // Login is by email only, so the address is globally unique.
    expect(createTable).toContain("UNIQUE (email)");
    expect(createTable).toContain("role TEXT NOT NULL DEFAULT 'owner'");
    expect(createTable).toContain("status TEXT NOT NULL DEFAULT 'active'");
    // Tenant-scoped index for per-tenant user listings.
    const idxTenant = normalized.find((sql) => sql.includes("idx_tenant_users_tenant_id"));
    expect(idxTenant).toBeTruthy();
    expect(idxTenant).toContain("ON tenant_users (tenant_id)");
  });

  // --- Version 6 (notifications) tests ---

  it("applies all migrations and reports the applied schema version as at least 6", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();
    const version = await migrate.getAppliedSchemaVersion();

    expect(version).toBeGreaterThanOrEqual(6);
  });

  it("adds notifications table with required columns and references", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createTable = normalized.find((sql) =>
      sql.includes("CREATE TABLE IF NOT EXISTS notifications"),
    );
    expect(createTable).toBeTruthy();
    for (const column of [
      "id",
      "tenant_id",
      "type",
      "title",
      "body",
      "lead_id",
      "channel",
      "read_at",
      "created_at",
    ]) {
      expect(createTable).toContain(column);
    }
    // Tenant scoping cascades; the lead link survives lead deletion.
    expect(createTable).toContain("REFERENCES tenants(id) ON DELETE CASCADE");
    expect(createTable).toContain("REFERENCES leads(id) ON DELETE SET NULL");
    // The notification type domain is enforced at the database level.
    expect(createTable).toContain("CHECK (type IN ('hot_lead','handoff','knowledge_gap','system'))");
    expect(createTable).toContain("channel TEXT NOT NULL DEFAULT 'portal'");
    expect(createTable).toContain("read_at TIMESTAMPTZ");
    expect(createTable).toContain("created_at TIMESTAMPTZ NOT NULL DEFAULT now()");
  });

  it("adds the composite (tenant_id, created_at DESC) index on notifications", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const indexStatements = normalized.filter((sql) =>
      sql.includes("idx_notifications_tenant_created"),
    );
    expect(indexStatements).toHaveLength(1);
    const ddl = indexStatements[0];
    // Idempotent DDL: re-running the migration must not fail.
    expect(ddl).toContain("CREATE INDEX IF NOT EXISTS");
    expect(ddl).toContain("ON notifications (tenant_id, created_at DESC)");
  });

  // --- Version 7 (AI model layer) tests ---

  it("adds provider health/purpose/preset columns to ai_providers", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const alterProviders = normalized.filter((sql) =>
      sql.includes("ALTER TABLE ai_providers ADD COLUMN"),
    );
    const expectedColumns = [
      "preset TEXT NOT NULL DEFAULT 'custom'",
      "purpose TEXT NOT NULL DEFAULT 'chat-fast'",
      "status TEXT NOT NULL DEFAULT 'healthy'",
      "last_error TEXT",
      "consecutive_failures INTEGER NOT NULL DEFAULT 0",
      "last_checked_at TIMESTAMPTZ",
      "cooldown_until TIMESTAMPTZ",
    ];
    for (const column of expectedColumns) {
      const ddl = alterProviders.find((sql) => sql.includes(column));
      expect(ddl, `missing ADD COLUMN for: ${column}`).toBeTruthy();
      expect(ddl).toContain("ADD COLUMN IF NOT EXISTS");
    }
  });

  it("normalizes stored provider base_url values by stripping a trailing /v1", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const update = normalized.find(
      (sql) => sql.includes("UPDATE ai_providers") && sql.includes("base_url"),
    );
    expect(update).toBeTruthy();
    expect(update).toContain("regexp_replace(base_url, '/+v1/*$', '')");
    expect(update).toContain("WHERE base_url ~ '/+v1/*$'");
  });

  it("adds knowledge_gaps table with required columns, status check and index", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createTable = normalized.find((sql) =>
      sql.includes("CREATE TABLE IF NOT EXISTS knowledge_gaps"),
    );
    expect(createTable).toBeTruthy();
    for (const column of [
      "id",
      "tenant_id",
      "question",
      "answer",
      "status",
      "channel",
      "lead_id",
      "conversation_id",
      "answered_by",
      "closed_at",
      "created_at",
    ]) {
      expect(createTable).toContain(column);
    }
    // Tenant scoping cascades; the lead and conversation links survive
    // deletion of the referenced row.
    expect(createTable).toContain("REFERENCES tenants(id) ON DELETE CASCADE");
    expect(createTable).toContain("REFERENCES leads(id) ON DELETE SET NULL");
    expect(createTable).toContain("REFERENCES conversations(id) ON DELETE SET NULL");
    // The gap lifecycle is enforced at the database level.
    expect(createTable).toContain("status TEXT NOT NULL DEFAULT 'open'");
    expect(createTable).toContain("CHECK (status IN ('open','closed'))");
    expect(createTable).toContain("channel TEXT NOT NULL DEFAULT 'web'");
    expect(createTable).toContain("created_at TIMESTAMPTZ NOT NULL DEFAULT now()");
    // Composite index for the tenant gap listing.
    const indexStatements = normalized.filter((sql) =>
      sql.includes("idx_knowledge_gaps_tenant_status"),
    );
    expect(indexStatements).toHaveLength(1);
    const ddl = indexStatements[0];
    // Idempotent DDL: re-running the migration must not fail.
    expect(ddl).toContain("CREATE INDEX IF NOT EXISTS");
    expect(ddl).toContain("ON knowledge_gaps (tenant_id, status, created_at DESC)");
  });

  it("adds llm_events audit table without foreign keys", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    const createTable = normalized.find((sql) =>
      sql.includes("CREATE TABLE IF NOT EXISTS llm_events"),
    );
    expect(createTable).toBeTruthy();
    for (const column of [
      "id",
      "tenant_id",
      "provider_id",
      "provider_name",
      "model",
      "event_type",
      "detail",
      "created_at",
    ]) {
      expect(createTable).toContain(column);
    }
    // Audit log: no foreign keys, so events survive provider/tenant deletion.
    expect(createTable).not.toContain("REFERENCES");
    expect(createTable).toContain("event_type TEXT NOT NULL");
    expect(createTable).toContain("created_at TIMESTAMPTZ NOT NULL DEFAULT now()");
    // Newest-first listing and per-tenant event-type queries.
    const createdIndex = normalized.find((sql) =>
      sql.includes("idx_llm_events_created"),
    );
    expect(createdIndex).toBeTruthy();
    expect(createdIndex).toContain("CREATE INDEX IF NOT EXISTS");
    expect(createdIndex).toContain("ON llm_events (created_at DESC)");
    const tenantTypeIndex = normalized.find((sql) =>
      sql.includes("idx_llm_events_tenant_type"),
    );
    expect(tenantTypeIndex).toBeTruthy();
    expect(tenantTypeIndex).toContain("CREATE INDEX IF NOT EXISTS");
    expect(tenantTypeIndex).toContain(
      "ON llm_events (tenant_id, event_type, created_at DESC)",
    );
  });

  // --- Version 8 (leads search/filter performance) tests ---

  it("applies all migrations and reports the applied schema version as at least 8", async () => {
    const fake = createFakeDatabase();
    const migrate = await loadMigrate(fake);

    await migrate.run();
    const version = await migrate.getAppliedSchemaVersion();

    expect(version).toBeGreaterThanOrEqual(8);
  });

  it("adds trigram GIN indexes for the leads search columns", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6, 7] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    // The extension is (re)declared idempotently by the version that needs it.
    const extension = normalized.find((sql) => sql.includes("pg_trgm"));
    expect(extension).toBeTruthy();
    expect(extension).toContain("CREATE EXTENSION IF NOT EXISTS pg_trgm");
    for (const column of ["name", "phone", "location"]) {
      const indexStatements = normalized.filter((sql) =>
        sql.includes(`idx_leads_${column}_trgm`),
      );
      expect(indexStatements, `missing trgm index for ${column}`).toHaveLength(1);
      const ddl = indexStatements[0];
      // Idempotent DDL: re-running the migration must not fail.
      expect(ddl).toContain("CREATE INDEX IF NOT EXISTS");
      expect(ddl).toContain(`ON leads USING GIN (${column} gin_trgm_ops)`);
    }
  });

  it("adds composite indexes for the tenant-scoped leads list and status filters", async () => {
    const fake = createFakeDatabase({ appliedVersions: [1, 2, 3, 4, 5, 6, 7] });
    const migrate = await loadMigrate(fake);

    await migrate.run();

    const normalized = fake.state.statements.map((sql) => sql.replace(/\s+/g, " "));
    // The admin leads list filters by tenant and orders by created_at DESC.
    const tenantCreated = normalized.filter((sql) =>
      sql.includes("idx_leads_tenant_created"),
    );
    expect(tenantCreated).toHaveLength(1);
    expect(tenantCreated[0]).toContain("CREATE INDEX IF NOT EXISTS");
    expect(tenantCreated[0]).toContain("ON leads (tenant_id, created_at DESC)");
    // Status filtering goes through lower(status) = ANY(...) — an expression
    // index on lower(status) serves it (the plain status btree does not).
    const statusLower = normalized.filter((sql) =>
      sql.includes("idx_leads_status_lower"),
    );
    expect(statusLower).toHaveLength(1);
    expect(statusLower[0]).toContain("CREATE INDEX IF NOT EXISTS");
    expect(statusLower[0]).toContain("ON leads (lower(status))");
  });
});
