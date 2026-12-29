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

  it("an invalid origin is cached as invalid and still never hits the DB on replay", async () => {
    await isTenantOriginAllowed("http://evil.com");
    await isTenantOriginAllowed("http://evil.com");
    await isTenantOriginAllowedForClient("http://evil.com", "tenant-1");
    await isTenantOriginAllowedForClient("http://evil.com", "tenant-1");
    expect(query).not.toHaveBeenCalled();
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
