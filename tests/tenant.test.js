import { describe, it, expect } from "vitest";
import { DEFAULT_TENANT_ID, getTenantByClientId, getTenantById, getTenantBySlug, getTenantConfig, createTenant, listTenants, updateTenant } from "../lib/tenant.js";

describe("lib/tenant — multi-tenant foundation", () => {
  it("returns the default tenant for the demo client", async () => {
    const tenant = await getTenantByClientId(DEFAULT_TENANT_ID);
    expect(tenant).not.toBeNull();
    expect(tenant.id).toBe(DEFAULT_TENANT_ID);
    expect(tenant.name).toBe("YS AI Solutions Demo");
    expect(tenant.status).toBe("active");
  });

  it("returns null for unknown client ids", async () => {
    expect(await getTenantByClientId("missing-client")).toBeNull();
  });

  it("resolves tenant by id and slug", async () => {
    expect((await getTenantById(DEFAULT_TENANT_ID))?.id).toBe(DEFAULT_TENANT_ID);
    expect((await getTenantBySlug("ys-demo"))?.id).toBe(DEFAULT_TENANT_ID);
  });

  it("creates and updates a tenant", async () => {
    const created = await createTenant({ name: "Test Agency", slug: "test-agency", config: { primaryColor: "#ff0000" }, subscription: "trial" });
    expect(created.id).toBeTruthy();
    expect(created.name).toBe("Test Agency");
    const updated = await updateTenant(created.id, { status: "suspended" });
    expect(updated?.status).toBe("suspended");
    expect((await listTenants()).some((t) => t.id === created.id)).toBe(true);
  });

  it("returns tenant config for the demo tenant", async () => {
    const config = await getTenantConfig(DEFAULT_TENANT_ID);
    expect(config).not.toBeNull();
    expect(config.primaryColor).toBeTruthy();
    expect(config.accentColor).toBeTruthy();
  });

  it("returns null config for unknown client", async () => {
    expect(await getTenantConfig("missing-client")).toBeNull();
  });

  it("returns null config for a suspended tenant", async () => {
    const created = await createTenant({ name: "Paused", slug: "paused-tenant", status: "suspended" });
    expect(await getTenantConfig(created.id)).toBeNull();
  });
});
