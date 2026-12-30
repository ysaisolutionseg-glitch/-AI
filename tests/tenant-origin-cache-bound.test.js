import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => true),
}));

import { query } from "../lib/database.js";
import {
  isTenantOriginAllowed,
  isTenantOriginAllowedForClient,
  clearOriginCache,
} from "../lib/security.js";

beforeEach(() => {
  query.mockReset();
  clearOriginCache();
});

describe("lib/security — tenant-origin cache bounding + Origin validation", () => {
  const invalidOrigins = [
    "not-a-url",
    "http://evil.com", // http is only allowed for localhost
    "https://example.com/path", // path not allowed
    "https://example.com?x=1", // query not allowed
    "https://example.com#x", // fragment not allowed
    "ftp://example.com", // wrong scheme
    "http://localhost:3000/extra", // path on localhost
    "a".repeat(201), // over 200 chars
  ];

  it("invalid origins never hit the database", async () => {
    for (const origin of invalidOrigins) {
      await isTenantOriginAllowed(origin);
      await isTenantOriginAllowedForClient(origin, "tenant-1");
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("an invalid origin is rejected without a cache write and never hits the DB on replay", async () => {
    // Invalid origins are NOT cached (a flood of distinct malformed origins
    // must not evict legitimate cached verdicts); they simply return false
    // without any DB hit — on first sight and on replay alike.
    await isTenantOriginAllowed("http://evil.com");
    await isTenantOriginAllowed("http://evil.com");
    await isTenantOriginAllowedForClient("http://evil.com", "tenant-1");
    await isTenantOriginAllowedForClient("http://evil.com", "tenant-1");
    expect(query).not.toHaveBeenCalled();
  });

  it("invalid origins never enter the global cache: a flood cannot evict a valid verdict", async () => {
    // One DB hit caches the valid origin as allowed.
    query.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
    expect(await isTenantOriginAllowed("https://good.example.com")).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);

    // Flood >1,000 distinct INVALID origins through both functions. Before
    // the fix each one wrote a cache entry, evicting the valid verdict
    // (cache cap is 1,000) and forcing a re-query afterwards.
    for (let i = 0; i < 1200; i += 1) {
      expect(await isTenantOriginAllowed(`https://evil-${i}.example.com/path?x=${i}`)).toBe(false);
      expect(await isTenantOriginAllowedForClient(`ftp://evil-${i}.example.com`, "tenant-1")).toBe(false);
    }
    expect(query).toHaveBeenCalledTimes(1); // invalid origins never hit the DB

    // The valid verdict survived the flood: still allowed, NO extra DB query.
    expect(await isTenantOriginAllowed("https://good.example.com")).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("invalid origins never enter the tenant-scoped cache: a flood cannot evict a valid verdict", async () => {
    query.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
    expect(await isTenantOriginAllowedForClient("https://good.example.com", "tenant-1")).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 1200; i += 1) {
      expect(await isTenantOriginAllowedForClient(`not-a-url-${i}`, "tenant-1")).toBe(false);
      expect(await isTenantOriginAllowedForClient(`https://evil-${i}.example.com#frag`, "tenant-1")).toBe(false);
    }
    expect(query).toHaveBeenCalledTimes(1);

    expect(await isTenantOriginAllowedForClient("https://good.example.com", "tenant-1")).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("empty origin is allowed without validation or a database hit", async () => {
    expect(await isTenantOriginAllowed("")).toBe(true);
    expect(query).not.toHaveBeenCalled();
  });

  it("valid origins DO hit the database on a cache miss", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await isTenantOriginAllowed("https://tenant.example.com")).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("cache is bounded: entries past the cap evict the oldest and re-hit the DB", async () => {
    query.mockResolvedValue({ rows: [] });
    for (let i = 0; i < 1500; i += 1) {
      await isTenantOriginAllowed(`https://origin-${i}.example.com`);
    }
    const callsAfterFill = query.mock.calls.length;
    expect(callsAfterFill).toBe(1500);
    // The oldest (origin-0) must have been evicted: re-querying it hits the DB again.
    await isTenantOriginAllowed("https://origin-0.example.com");
    expect(query.mock.calls.length).toBe(callsAfterFill + 1);
  });

  it("scoped cache entries are independent of the global cache", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const global = await isTenantOriginAllowed("https://shared.example.com");
    expect(global).toBe(true);

    query.mockResolvedValueOnce({ rows: [] });
    const scoped = await isTenantOriginAllowedForClient("https://shared.example.com", "tenant-B");
    expect(scoped).toBe(false);

    expect(query).toHaveBeenCalledTimes(2);
  });
});
