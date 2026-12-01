import { describe, it, expect } from "vitest";
import { SCHEMA_STATEMENTS } from "../lib/migrate.js";

describe("lib/migrate — industry template fields", () => {
  const tenantsStatements = SCHEMA_STATEMENTS.filter((statement) =>
    statement.includes("tenants")
  );

  it("adds template_id to the tenants table", () => {
    expect(tenantsStatements.join("\n")).toContain("template_id");
  });

  it("adds industry and attributes columns to the tenants table", () => {
    const tenantsSql = tenantsStatements.join("\n");
    expect(tenantsSql).toContain("industry");
    expect(tenantsSql).toContain("attributes");
  });

  it("adds allowed_origins to the tenants table", () => {
    expect(tenantsStatements.join("\n")).toContain("allowed_origins");
  });

  it("uses idempotent ALTER TABLE statements for existing deployments", () => {
    expect(tenantsStatements.join("\n")).toContain(
      "ALTER TABLE tenants ADD COLUMN IF NOT EXISTS"
    );
  });
});
