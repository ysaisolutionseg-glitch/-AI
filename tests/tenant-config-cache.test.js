// #13 (lib-side prep) — lib/tenant.js getTenantConfigCached read-through cache.
//
// The chat path resolves tenant config several times per message; a bounded
// 30-60s TTL cache cuts the repeated tenant-row reads. Misses (null) are
// cached too so clientId enumeration cannot amplify into one DB query per
// request. Mutations through lib/tenant.js invalidate the cache. The uncached
// getTenantConfig export is untouched for existing callers.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/db-service.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getTenantConfig: vi.fn(actual.getTenantConfig),
  };
});

import { getTenantConfig as dbGetTenantConfig } from "../lib/db-service.js";
import {
  createTenant,
  getTenantConfig,
  getTenantConfigCached,
  invalidateTenantConfigCache,
  TENANT_CONFIG_CACHE_TTL_MS,
  updateTenant,
} from "../lib/tenant.js";
import { resetMemoryStore } from "../lib/memory-store.js";

beforeEach(() => {
  resetMemoryStore();
  invalidateTenantConfigCache();
  dbGetTenantConfig.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("lib/tenant — getTenantConfigCached", () => {
  it("serves repeated reads from the cache", async () => {
    const first = await getTenantConfigCached("demo");
    const second = await getTenantConfigCached("demo");

    expect(first).not.toBeNull();
    expect(first.clientId).toBe("demo");
    expect(second).toEqual(first);
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(1);
  });

  it("does not change the uncached getTenantConfig contract", async () => {
    await getTenantConfig("demo");
    await getTenantConfig("demo");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(2);
  });

  it("caches misses (null) so unknown clientIds stop hitting the store", async () => {
    const first = await getTenantConfigCached("no-such-client");
    const second = await getTenantConfigCached("no-such-client");
    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(1);
  });

  it("uses a 30-60s TTL and expires entries after it", async () => {
    expect(TENANT_CONFIG_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);
    expect(TENANT_CONFIG_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);

    vi.useFakeTimers();
    await getTenantConfigCached("demo");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(1);

    // Just inside the TTL window the cached value is served.
    vi.advanceTimersByTime(TENANT_CONFIG_CACHE_TTL_MS - 1);
    await getTenantConfigCached("demo");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(1);

    // Past the TTL the entry is stale and the store is read again.
    vi.advanceTimersByTime(2);
    await getTenantConfigCached("demo");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(2);
  });

  it("invalidateTenantConfigCache(id) drops only that tenant", async () => {
    await getTenantConfigCached("demo");
    const other = await createTenant({ name: "Cached Co", slug: "cached-co" });
    await getTenantConfigCached(other.id);
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(2);

    invalidateTenantConfigCache("demo");
    await getTenantConfigCached("demo"); // re-read
    await getTenantConfigCached(other.id); // still cached
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(3);
  });

  it("createTenant invalidates cached misses for the new tenant", async () => {
    // Miss cached before the tenant exists.
    expect(await getTenantConfigCached("fresh-tenant")).toBeNull();
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(1);

    const created = await createTenant({ id: "fresh-tenant", name: "Fresh", slug: "fresh-tenant" });
    expect(created).not.toBeNull();

    const config = await getTenantConfigCached("fresh-tenant");
    expect(config).not.toBeNull();
    expect(config.clientId).toBe("fresh-tenant");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(2);
  });

  it("updateTenant invalidates the cached config", async () => {
    const before = await getTenantConfigCached("demo");
    expect(before).not.toBeNull();

    await updateTenant("demo", { config: { greeting: "أهلاً من الكاش" } });

    const after = await getTenantConfigCached("demo");
    expect(after.greeting).toBe("أهلاً من الكاش");
    expect(dbGetTenantConfig).toHaveBeenCalledTimes(2);
  });
});