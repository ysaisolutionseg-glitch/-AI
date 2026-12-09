import { describe, it, expect, vi, beforeEach } from "vitest";

// The SQL branch of lib/db-service.js only runs when isDatabaseConfigured() is
// true, but tests/setup.js deletes DATABASE_URL so the service would delegate
// to the in-memory store. Mocking lib/database.js (same pattern as
// tests/tenant-config-parity.test.js) pins the assertions below to the
// PostgreSQL behaviour instead of the fallback.
vi.mock("../lib/database.js", () => ({
  isDatabaseConfigured: vi.fn(() => true),
  getClient: vi.fn(),
  query: vi.fn(),
}));

import { query } from "../lib/database.js";
import { createTenant } from "../lib/db-service.js";
import {
  createTenant as memoryCreateTenant,
  listTenants,
  resetMemoryStore,
} from "../lib/memory-store.js";

const EXISTING_ROW = {
  id: "existing-1",
  name: "Existing Tenant",
  slug: "cairo-dental",
  config: {},
  status: "active",
  subscription: "trial",
  template_id: "realestate",
  industry: "real-estate",
  attributes: {},
  allowed_origins: [],
};

beforeEach(() => {
  query.mockReset();
  resetMemoryStore();
});

describe("db-service.createTenant (SQL branch)", () => {
  it("resolves to null on a slug conflict instead of returning the existing row", async () => {
    // The INSERT is swallowed by the slug conflict. The second queued answer
    // models the old re-select and must never be consumed by the fixed code.
    query.mockResolvedValueOnce({ rows: [] });
    query.mockResolvedValueOnce({ rows: [EXISTING_ROW] });

    const result = await createTenant({ name: "New Tenant", slug: "cairo-dental" });

    expect(result).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql] = query.mock.calls[0];
    expect(sql).toContain("INSERT INTO tenants");
    expect(sql).toContain("ON CONFLICT (slug)");
  });

  it("returns the mapped row on a clean insert", async () => {
    query.mockResolvedValueOnce({
      rows: [{ ...EXISTING_ROW, id: "new-1", slug: "fresh-slug", name: "New Tenant" }],
    });

    const result = await createTenant({ name: "New Tenant", slug: "fresh-slug" });

    expect(result).toMatchObject({ id: "new-1", slug: "fresh-slug" });
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("memory-store.createTenant", () => {
  it("refuses a duplicate slug and keeps the original row", () => {
    const first = memoryCreateTenant({ name: "First", slug: "dup" });
    expect(first?.slug).toBe("dup");

    const second = memoryCreateTenant({ name: "Second", slug: "dup" });
    expect(second).toBeNull();

    const rows = listTenants().filter((tenant) => tenant.slug === "dup");
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("First");
  });

  it("still creates a tenant without an explicit slug", () => {
    const created = memoryCreateTenant({ name: "No Slug" });
    expect(typeof created.slug).toBe("string");
    expect(created.slug.length).toBeGreaterThan(0);
  });
});
