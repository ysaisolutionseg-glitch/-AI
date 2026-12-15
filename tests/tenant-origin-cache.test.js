import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock ONLY lib/database.js — import REAL lib/security.js
vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => true),
}));

import { query, isDatabaseConfigured } from "../lib/database.js";
import {
  isTenantOriginAllowedForClient,
  isTenantOriginAllowed,
  isOriginAllowedAsync,
  clearOriginCache,
} from "../lib/security.js";

describe("lib/security — real tenant-origin cache isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isDatabaseConfigured.mockReturnValue(true);
    clearOriginCache();
  });

  it("same Origin: allowed for Tenant A, denied for Tenant B — independent cache entries", async () => {
    // First call: Tenant A allows origin
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const a1 = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-A");
    expect(a1).toBe(true);

    // Second call: Tenant B denies same origin
    query.mockResolvedValueOnce({ rows: [] });
    const b1 = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-B");
    expect(b1).toBe(false);

    // Third call: Tenant A again — should hit cache (no new query)
    // No need to mock query since cache should return true
    const a2 = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-A");
    expect(a2).toBe(true);

    // Fourth call: Tenant B again — should hit cache (no new query)
    const b2 = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-B");
    expect(b2).toBe(false);

    // Verify query was called exactly 2 times (once per unique (tenant, origin) pair)
    // Cache entries are keyed by `${tenantId}:${origin}`, so they are independent
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("global CORS isTenantOriginAllowed cache cannot make scoped Tenant B check return true", async () => {
    // Global check says ANY tenant allows this origin
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const global = await isTenantOriginAllowed("https://shared.example.com");
    expect(global).toBe(true);

    // But scoped check for Tenant B denies
    query.mockResolvedValueOnce({ rows: [] });
    const scoped = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-B");
    expect(scoped).toBe(false);

    // Scoped check again — should hit its own cache, NOT global cache
    const scopedAgain = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-B");
    expect(scopedAgain).toBe(false);

    // Verify: global + 1 scoped = 2 queries (no cross-pollution; global uses different cache key)
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("isOriginAllowedAsync prefers platform allowlist first, then falls back to tenant check", async () => {
    // Platform origin is in the hardcoded allowlist (localhost, etc.)
    // Since platform.example.com is NOT in the hardcoded list, it triggers tenant check
    // Let's test with a known platform origin: localhost
    expect(await isOriginAllowedAsync("http://localhost:3000")).toBe(true);
    expect(query).not.toHaveBeenCalled();

    // Non-platform origin triggers tenant check
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect(await isOriginAllowedAsync("https://tenant.example.com")).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);

    // Clear cache and test denial
    clearOriginCache();
    query.mockResolvedValueOnce({ rows: [] });
    expect(await isOriginAllowedAsync("https://evil.example.com")).toBe(false);
  });
});