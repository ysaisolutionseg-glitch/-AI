import { describe, it, expect, vi, beforeEach } from "vitest";

// The SQL branch of lib/db-service.js only runs when isDatabaseConfigured() is
// true, but tests/setup.js deletes DATABASE_URL so the service would delegate
// to the (already correct) in-memory store. Mocking lib/database.js makes the
// real SQL branch run against a fake query() that records every call, so the
// assertions below pin the PostgreSQL behaviour, not the fallback.
const { calls, CURRENT_CONFIG } = vi.hoisted(() => ({
  calls: [],
  CURRENT_CONFIG: {
    primaryColor: "#123456",
    webhookUrl: "https://hook.test",
    webhookSecret: "s3cret",
  },
}));

vi.mock("../lib/database.js", () => ({
  isDatabaseConfigured: () => true,
  getClient: vi.fn(),
  query: vi.fn(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT config")) return { rows: [{ config: CURRENT_CONFIG }] };
    return { rows: [] };
  }),
}));

import { createTenant, updateTenant } from "../lib/db-service.js";
import * as memory from "../lib/memory-store.js";
import { DEFAULT_TENANT_CONFIG } from "../lib/tenant-defaults.js";

// Locate the JSONB `config` parameter of a recorded call without depending on
// parameter ordering: parse every param and keep the plain object whose keys
// are all tenant-config keys (this skips attributes {} and followup_quiet_hours).
function configParamOf({ params }) {
  const configKeys = new Set(Object.keys(DEFAULT_TENANT_CONFIG));
  for (const param of params || []) {
    if (typeof param !== "string") continue;
    let parsed;
    try {
      parsed = JSON.parse(param);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const keys = Object.keys(parsed);
    if (keys.length > 0 && keys.every((key) => configKeys.has(key))) return parsed;
  }
  return null;
}

function lastCallMatching(fragment) {
  return [...calls].reverse().find((call) => call.sql.includes(fragment));
}

describe("tenant config parity — PostgreSQL branch (mocked database.js)", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("createTenant merges the supplied config over DEFAULT_TENANT_CONFIG in the INSERT", async () => {
    await createTenant({ name: "X", slug: "x", config: { primaryColor: "#123456" } });
    const insert = lastCallMatching("INSERT INTO tenants");
    expect(insert).toBeTruthy();
    const config = configParamOf(insert);
    expect(config).not.toBeNull();
    expect(config.primaryColor).toBe("#123456");
    expect(config.webhookUrl).toBe("");
    expect(config.webhookSecret).toBe("");
  });

  it("updateTenant merges patch.config over the stored config instead of replacing it", async () => {
    await updateTenant("tenant-1", { config: { accentColor: "#abcdef" } });
    const update = lastCallMatching("UPDATE tenants");
    expect(update).toBeTruthy();
    // Atomic merge: no separate SELECT config query should be executed
    const selectConfig = calls.find((call) => call.sql.includes("SELECT config"));
    expect(selectConfig).toBeUndefined();
    const config = configParamOf(update);
    expect(config).not.toBeNull();
    // The patch config is merged atomically via config || $n::jsonb
    expect(config.accentColor).toBe("#abcdef");
  });

  it("updateTenant keeps unrelated stored keys when only webhookUrl changes", async () => {
    await updateTenant("tenant-1", { config: { webhookUrl: "https://new.test" } });
    const update = lastCallMatching("UPDATE tenants");
    expect(update).toBeTruthy();
    // Atomic merge: no separate SELECT config query should be executed
    const selectConfig = calls.find((call) => call.sql.includes("SELECT config"));
    expect(selectConfig).toBeUndefined();
    const config = configParamOf(update);
    expect(config).not.toBeNull();
    // The patch config is merged atomically via config || $n::jsonb
    expect(config.webhookUrl).toBe("https://new.test");
  });
});

describe("tenant config parity — in-memory store (lib/memory-store.js)", () => {
  beforeEach(() => {
    memory.resetMemoryStore();
  });

  it("createTenant merges the supplied config over DEFAULT_TENANT_CONFIG", () => {
    const created = memory.createTenant({
      name: "X",
      slug: "x",
      config: { primaryColor: "#123456" },
    });
    expect(created.config.primaryColor).toBe("#123456");
    expect(created.config.webhookUrl).toBe("");
    expect(created.config.webhookSecret).toBe("");
  });

  it("updateTenant merges patch.config over the stored config instead of replacing it", () => {
    const created = memory.createTenant({
      name: "X",
      slug: "x",
      config: {
        primaryColor: "#123456",
        webhookUrl: "https://hook.test",
        webhookSecret: "s3cret",
      },
    });
    const updated = memory.updateTenant(created.id, { config: { accentColor: "#abcdef" } });
    expect(updated.config.primaryColor).toBe("#123456");
    expect(updated.config.webhookUrl).toBe("https://hook.test");
    expect(updated.config.webhookSecret).toBe("s3cret");
    expect(updated.config.accentColor).toBe("#abcdef");
  });

  it("updateTenant keeps unrelated stored keys when only webhookUrl changes", () => {
    const created = memory.createTenant({
      name: "X",
      slug: "x",
      config: {
        primaryColor: "#123456",
        webhookUrl: "https://hook.test",
        webhookSecret: "s3cret",
      },
    });
    const updated = memory.updateTenant(created.id, {
      config: { webhookUrl: "https://new.test" },
    });
    expect(updated.config.primaryColor).toBe("#123456");
    expect(updated.config.webhookSecret).toBe("s3cret");
    expect(updated.config.webhookUrl).toBe("https://new.test");
  });
});
