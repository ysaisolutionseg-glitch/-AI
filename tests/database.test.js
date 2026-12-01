import { describe, it, expect } from "vitest";
import { isDatabaseConfigured, query, getClient, testConnection, closePool, pool } from "../lib/database.js";

describe("lib/database — PostgreSQL pool", () => {
  it("is not configured without DATABASE_URL", () => {
    expect(isDatabaseConfigured()).toBe(false);
    expect(pool).toBeNull();
  });

  it("throws a clear error when querying without a database", async () => {
    await expect(query("SELECT 1")).rejects.toThrow(/DATABASE_URL is not configured/);
    await expect(getClient()).rejects.toThrow(/DATABASE_URL is not configured/);
  });

  it("reports a disconnected health status without a database", async () => {
    const result = await testConnection();
    expect(result.connected).toBe(false);
    expect(result.reason).toMatch(/DATABASE_URL/);
  });

  it("closing an unconfigured pool is a no-op", async () => {
    await expect(closePool()).resolves.toBeUndefined();
  });
});
