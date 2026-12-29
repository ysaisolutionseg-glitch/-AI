import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Fake Redis client for testing provider rate limits
function createFakeRedis() {
  const store = new Map();
  
  const fakeRedis = {
    store,
    eval: vi.fn(async (script, keys, args) => {
      // Real @upstash/redis contract: eval(script, keys[], args[]).
      // Assert the exact argument arrays the store is wired with.
      expect(Array.isArray(keys)).toBe(true);
      expect(Array.isArray(args)).toBe(true);
      const key = keys?.[0];
      const ttlArg = args?.[0];
      const existing = store.get(key) || { count: 0, ttl: 0 };
      const newCount = existing.count + 1;
      const ttl = ttlArg ? parseInt(String(ttlArg), 10) : 60000;
      store.set(key, { count: newCount, ttl });
      return [newCount, ttl];
    }),
    incr: vi.fn(async (key) => {
      const existing = store.get(key) || { count: 0, ttl: 0 };
      const newCount = existing.count + 1;
      store.set(key, { ...existing, count: newCount });
      return newCount;
    }),
    pexpire: vi.fn(async (key, ttl) => {
      const existing = store.get(key);
      if (existing) {
        store.set(key, { ...existing, ttl });
      }
      return 1;
    }),
    pttl: vi.fn(async (key) => {
      const existing = store.get(key);
      return existing?.ttl || -2;
    }),
    decr: vi.fn(async (key) => {
      const existing = store.get(key);
      if (existing) {
        const newCount = Math.max(0, existing.count - 1);
        store.set(key, { ...existing, count: newCount });
        return newCount;
      }
      return 0;
    }),
    del: vi.fn(async (key) => {
      store.delete(key);
      return 1;
    }),
    ping: vi.fn(async () => "PONG"),
    quit: vi.fn(async () => "OK"),
  };
  
  class RedisConstructor {
    constructor() {
      return fakeRedis;
    }
  }
  
  return { fakeRedis, RedisConstructor };
}

// Shared fake Redis for tests
let sharedFakeRedis = null;

vi.mock("@upstash/redis", () => {
  return {
    Redis: class MockRedis {
      constructor() {
        return sharedFakeRedis;
      }
    },
  };
});

describe("chat provider rate limit isolation", () => {
  let originalEnv;
  let fakeRedis;

  beforeEach(() => {
    originalEnv = { ...process.env };
    const result = createFakeRedis();
    fakeRedis = result.fakeRedis;
    sharedFakeRedis = fakeRedis;
    vi.resetModules();

    process.env.NODE_ENV = "production";
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.DATABASE_URL = "postgresql://user:pass@host/db";
    process.env.ADMIN_PASSWORD = "admin-pass";
    process.env.ADMIN_SESSION_SECRET = "session-secret";

    vi.doMock("../lib/database.js", () => ({
      query: vi.fn(),
      testConnection: vi.fn().mockResolvedValue({ connected: true }),
      isDatabaseConfigured: () => true,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: true }),
    }));

    vi.doMock("../lib/config.js", () => ({
      config: {
        port: 3000,
        nodeEnv: "production",
        dataDir: "/tmp/test-data",
        rateLimit: {
          chat: { max: 30, windowMs: 3600000 },
          lead: { max: 5, windowMs: 3600000 },
          leads: { max: 60, windowMs: 60000 },
          adminLogin: { max: 5, windowMs: 60000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: vi.fn().mockReturnValue({ ok: true, warnings: [] }),
    }));
  });

  afterEach(() => {
    process.env = originalEnv;
    sharedFakeRedis = null;
    vi.resetModules();
  });

  it("same tenant+provider accumulates across two logical instances and blocks at limit", async () => {
    // Import the checkProviderRateLimit function
    const { checkProviderRateLimit } = await import("../api/chat.js");

    const provider = { id: "provider-1", rateLimitRpm: 3 };
    const tenantId = "tenant-1";

    // First instance - make 3 requests (at limit)
    const result1 = await checkProviderRateLimit(provider, tenantId);
    expect(result1.allowed).toBe(true);

    const result2 = await checkProviderRateLimit(provider, tenantId);
    expect(result2.allowed).toBe(true);

    const result3 = await checkProviderRateLimit(provider, tenantId);
    expect(result3.allowed).toBe(true);

    // 4th request should be blocked
    const result4 = await checkProviderRateLimit(provider, tenantId);
    expect(result4.allowed).toBe(false);
    expect(result4.reason).toBe("rate_limit_exceeded");

    // Second logical instance (simulating another request handler) should see same counter
    const result5 = await checkProviderRateLimit(provider, tenantId);
    expect(result5.allowed).toBe(false);
    expect(result5.reason).toBe("rate_limit_exceeded");

    // The real Upstash contract: eval(script, [key], [arg]) with exact arrays,
    // and no silent non-atomic fallback while eval works.
    const evalCalls = fakeRedis.eval.mock.calls;
    expect(evalCalls.length).toBe(5);
    for (const [, keys, args] of evalCalls) {
      expect(keys).toEqual(["rl:provider:tenant-1:provider-1"]);
      expect(args).toEqual(["60000"]);
    }
    expect(fakeRedis.incr).not.toHaveBeenCalled();
    expect(fakeRedis.pexpire).not.toHaveBeenCalled();
    expect(fakeRedis.pttl).not.toHaveBeenCalled();
  });

  it("provider B is not blocked when provider A hits limit", async () => {
    const { checkProviderRateLimit } = await import("../api/chat.js");

    const providerA = { id: "provider-A", rateLimitRpm: 2 };
    const providerB = { id: "provider-B", rateLimitRpm: 2 };
    const tenantId = "tenant-1";

    // Exhaust provider A
    await checkProviderRateLimit(providerA, tenantId);
    await checkProviderRateLimit(providerA, tenantId);
    const resultA = await checkProviderRateLimit(providerA, tenantId);
    expect(resultA.allowed).toBe(false);

    // Provider B should still work
    const resultB = await checkProviderRateLimit(providerB, tenantId);
    expect(resultB.allowed).toBe(true);

    // Each provider+tenant combo is a distinct key+args array.
    const keys = fakeRedis.eval.mock.calls.map(([, k]) => k);
    expect(keys).toEqual([
      ["rl:provider:tenant-1:provider-A"],
      ["rl:provider:tenant-1:provider-A"],
      ["rl:provider:tenant-1:provider-A"],
      ["rl:provider:tenant-1:provider-B"],
    ]);
    expect(fakeRedis.eval.mock.calls.every(([, , args]) => args && args[0] === "60000")).toBe(true);
  });

  it("another tenant is not blocked when tenant A hits limit", async () => {
    const { checkProviderRateLimit } = await import("../api/chat.js");

    const provider = { id: "provider-1", rateLimitRpm: 2 };
    
    // Exhaust tenant-1
    await checkProviderRateLimit(provider, "tenant-1");
    await checkProviderRateLimit(provider, "tenant-1");
    const resultTenant1 = await checkProviderRateLimit(provider, "tenant-1");
    expect(resultTenant1.allowed).toBe(false);

    // Tenant-2 should still work
    const resultTenant2 = await checkProviderRateLimit(provider, "tenant-2");
    expect(resultTenant2.allowed).toBe(true);

    const keys = fakeRedis.eval.mock.calls.map(([, k]) => k);
    expect(keys).toEqual([
      ["rl:provider:tenant-1:provider-1"],
      ["rl:provider:tenant-1:provider-1"],
      ["rl:provider:tenant-1:provider-1"],
      ["rl:provider:tenant-2:provider-1"],
    ]);
  });

  it("different tenant+provider combinations are isolated", async () => {
    const { checkProviderRateLimit } = await import("../api/chat.js");

    const provider1 = { id: "provider-1", rateLimitRpm: 10 };
    const provider2 = { id: "provider-2", rateLimitRpm: 10 };

    // Tenant-1 uses provider-1
    await checkProviderRateLimit(provider1, "tenant-1");
    await checkProviderRateLimit(provider1, "tenant-1");

    // Tenant-2 uses provider-2
    await checkProviderRateLimit(provider2, "tenant-2");

    // Tenant-1 uses provider-2 (different combo)
    const result = await checkProviderRateLimit(provider2, "tenant-1");
    expect(result.allowed).toBe(true);
    expect(result.totalHits).toBe(1); // First hit for this combo
  });

  it("checkProviderRateLimit is exportable and testable", async () => {
    const { checkProviderRateLimit } = await import("../api/chat.js");
    
    expect(typeof checkProviderRateLimit).toBe("function");
    
    const provider = { id: "test-provider", rateLimitRpm: 60 };
    const result = await checkProviderRateLimit(provider, "test-tenant");
    
    expect(result).toHaveProperty("allowed");
    expect(typeof result.allowed).toBe("boolean");
  });
});