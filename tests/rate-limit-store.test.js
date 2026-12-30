import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Fake Redis client for testing
function createFakeRedis() {
  const store = new Map();
  const scripts = new Map();

  const fakeRedis = {
    store,
    scripts,
    eval: vi.fn(async (script, keys, args) => {
      // Real @upstash/redis contract: eval(script, keys[], args[]).
      // keys is an array of key names; args is an array of script arguments.
      const key = Array.isArray(keys) ? keys[0] : keys;
      const ttlMs = Array.isArray(args) && args[0] != null ? parseInt(String(args[0]), 10) : 60000;
      const existing = store.get(key) || { count: 0, ttl: 0 };
      const newCount = existing.count + 1;
      store.set(key, { count: newCount, ttl: ttlMs });
      return [newCount, ttlMs];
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

  // Create a proper constructor class that can be called with `new`
  class RedisConstructor {
    constructor() {
      return fakeRedis;
    }
  }
  
  return { fakeRedis, RedisConstructor };
}

// Shared fake Redis for tests that need it
let sharedFakeRedis = null;
let sharedRedisConstructor = null;

vi.mock("@upstash/redis", () => {
  // This will be replaced in beforeEach for tests that need it
  return {
    Redis: class MockRedis {
      constructor() {
        return sharedFakeRedis;
      }
    },
  };
});

describe("rate-limit-store factory", () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    const result = createFakeRedis();
    sharedFakeRedis = result.fakeRedis;
    sharedRedisConstructor = result.RedisConstructor;
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    sharedFakeRedis = null;
    sharedRedisConstructor = null;
    vi.resetModules();
  });

  it("creates in-memory store when Redis config is missing (dev/test)", async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    process.env.NODE_ENV = "development";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test-prefix");

    expect(store.localKeys).toBe(true);
    expect(typeof store.increment).toBe("function");
    expect(typeof store.decrement).toBe("function");
    expect(typeof store.resetKey).toBe("function");
    expect(typeof store.assertReady).toBe("function");
  });

  it("creates Redis-backed store when Redis config is provided", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test-prefix");

    expect(store.localKeys).toBe(false);
    expect(typeof store.increment).toBe("function");
    expect(typeof store.decrement).toBe("function");
    expect(typeof store.resetKey).toBe("function");
    expect(typeof store.assertReady).toBe("function");
  });

  it("throws in production when Redis config is missing (fail closed)", async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test-prefix");
    
    await expect(store.assertReady()).rejects.toThrow(/RATE_LIMIT_REDIS_URL|RATE_LIMIT_REDIS_TOKEN/);
  });

  it("validates Redis URL is parseable HTTPS", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "not-a-url";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test-prefix");
    
    await expect(store.assertReady()).rejects.toThrow(/valid HTTPS URL/);
  });

  it("shared counter across two store instances with same fake client", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store1 = createRateLimitStore("shared");
    const store2 = createRateLimitStore("shared");

    const result1 = await store1.increment("key1");
    const result2 = await store2.increment("key1");

    expect(result1.totalHits).toBe(1);
    expect(result2.totalHits).toBe(2); // Shared counter increments
  });

  it("prefix isolation - separate prefixes do not collide", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const storeA = createRateLimitStore("prefix-a");
    const storeB = createRateLimitStore("prefix-b");

    await storeA.increment("key1");
    await storeA.increment("key1");
    const resultB = await storeB.increment("key1");

    expect(resultB.totalHits).toBe(1); // Separate prefix, separate counter
  });

  it("TTL/resetTime are honored with custom windowMs", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test", 3600000); // 1 hour window

    const result = await store.increment("key-with-ttl");
    
    expect(result.resetTime).toBeDefined();
    expect(result.resetTime).toBeInstanceOf(Date);
    expect(result.resetTime.getTime()).toBeGreaterThan(Date.now());
    expect(result.resetTime.getTime()).toBeLessThanOrEqual(Date.now() + 3600000 + 1000); // ~1h window + buffer
    
    // Verify the Redis eval was called with the real Upstash contract:
    // eval(script, [fullKey], [windowMsAsString]).
    expect(sharedFakeRedis.eval).toHaveBeenCalled();
    const evalCall = sharedFakeRedis.eval.mock.calls[0];
    expect(evalCall[1]).toEqual(["rl:test:key-with-ttl"]);
    expect(evalCall[2]).toEqual(["3600000"]);
  });

  it("different windows produce different TTL args", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store1 = createRateLimitStore("test", 60000); // 1 min
    const store2 = createRateLimitStore("test", 3600000); // 1 hour

    await store1.increment("key1");
    await store2.increment("key2");

    // First call should have [key], [60000]; second should have [key], [3600000]
    expect(sharedFakeRedis.eval.mock.calls[0][1]).toEqual(["rl:test:key1"]);
    expect(sharedFakeRedis.eval.mock.calls[0][2]).toEqual(["60000"]);
    expect(sharedFakeRedis.eval.mock.calls[1][1]).toEqual(["rl:test:key2"]);
    expect(sharedFakeRedis.eval.mock.calls[1][2]).toEqual(["3600000"]);
  });

  it("in-memory store uses custom windowMs", async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    process.env.NODE_ENV = "development";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("memory-test", 3600000);

    const result1 = await store.increment("mem-key");
    const result2 = await store.increment("mem-key");
    
    expect(result1.totalHits).toBe(1);
    expect(result2.totalHits).toBe(2);
    expect(store.localKeys).toBe(true);
    expect(result1.resetTime.getTime()).toBeLessThanOrEqual(Date.now() + 3600000 + 1000);
  });

  it("decrement works", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test");

    await store.increment("key-dec");
    await store.increment("key-dec");
    await store.decrement("key-dec");
    
    const result = await store.increment("key-dec");
    expect(result.totalHits).toBe(2); // 3 - 1 = 2
  });

  it("resetKey works", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("test");

    await store.increment("key-reset");
    await store.increment("key-reset");
    await store.resetKey("key-reset");
    
    const result = await store.increment("key-reset");
    expect(result.totalHits).toBe(1); // Reset to 0, then increment = 1
  });

  it("in-memory store works for dev/test", async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    process.env.NODE_ENV = "development";

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("memory-test");

    const result1 = await store.increment("mem-key");
    const result2 = await store.increment("mem-key");
    
    expect(result1.totalHits).toBe(1);
    expect(result2.totalHits).toBe(2);
    expect(store.localKeys).toBe(true);
  });

  it("never logs the token or URL credentials", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://secret-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "super-secret-token";
    process.env.NODE_ENV = "production";

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    createRateLimitStore("test");

    // Check no secret leaked in logs
    const allLogs = [
      ...consoleSpy.mock.calls.flat(),
      ...consoleWarnSpy.mock.calls.flat(),
      ...consoleErrorSpy.mock.calls.flat(),
    ].join(" ");
    
    expect(allLogs).not.toContain("super-secret-token");
    expect(allLogs).not.toContain("secret-redis.upstash.io");

    consoleSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it("logs a structured warning (never silent) and falls back when eval throws", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    sharedFakeRedis.eval.mockRejectedValue(new Error("upstream eval error"));

    const { createRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createRateLimitStore("warn-test");

    const result = await store.increment("warn-key");
    expect(result.totalHits).toBe(1);

    expect(warnSpy).toHaveBeenCalled();
    const warnCall = warnSpy.mock.calls[0];
    expect(String(warnCall[0])).toContain("[ys-ai] rate-limit-store:");
    expect(String(warnCall[0])).toContain("falling back");
    // The fallback still ran incr/pexpire against the fake.
    expect(sharedFakeRedis.incr).toHaveBeenCalledWith("rl:warn-test:warn-key");
    expect(sharedFakeRedis.pexpire).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("provider store uses the real eval contract (script, [key], [arg])", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const { createProviderRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createProviderRateLimitStore(60000);

    await store.checkLimit("tenant-p", "prov-p", 10);

    expect(sharedFakeRedis.eval).toHaveBeenCalled();
    const call = sharedFakeRedis.eval.mock.calls[0];
    expect(call[1]).toEqual(["rl:provider:tenant-p:prov-p"]);
    expect(call[2]).toEqual(["60000"]);
  });

  it("provider store logs a structured warning and falls back when eval throws", async () => {
    process.env.RATE_LIMIT_REDIS_URL = "https://fake-redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "fake-token";
    process.env.NODE_ENV = "production";

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    sharedFakeRedis.eval.mockRejectedValue(new Error("provider eval error"));

    const { createProviderRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createProviderRateLimitStore(60000);

    const result = await store.checkLimit("tenant-p2", "prov-p2", 10);
    expect(result.allowed).toBe(true);
    expect(warnSpy).toHaveBeenCalled();
    expect(String(warnSpy.mock.calls[0][0])).toContain("[ys-ai] rate-limit-store:");

    warnSpy.mockRestore();
  });

  it("provider memory store bounds keys and evicts the oldest (dev/test)", async () => {
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    process.env.NODE_ENV = "test";

    const { createProviderRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = createProviderRateLimitStore(60000);

    expect(store.localKeys).toBe(true);
    expect(store.maxKeys).toBe(10_000);
    expect(store.size).toBe(0);

    // Flood more than maxKeys distinct provider keys.
    const total = store.maxKeys + 500;
    for (let i = 0; i < total; i += 1) {
      const result = await store.checkLimit(`tenant-${i}`, "prov", 10);
      expect(result.totalHits).toBe(1);
      expect(store.size).toBeLessThanOrEqual(store.maxKeys);
    }
    expect(store.size).toBe(store.maxKeys);

    // The oldest key was evicted during the flood: revisiting it starts a
    // fresh window (count 1) instead of growing the map past the bound.
    const oldest = await store.checkLimit("tenant-0", "prov", 10);
    expect(oldest.totalHits).toBe(1);
    expect(store.size).toBe(store.maxKeys);

    // The newest key is retained and increments in place (no eviction).
    const newest = await store.checkLimit(`tenant-${total - 1}`, "prov", 10);
    expect(newest.totalHits).toBe(2);

    // The dev/test memory branch never touched Redis.
    expect(sharedFakeRedis.eval).not.toHaveBeenCalled();
  });

  it("MemoryRateLimitStore bounds keys and evicts the oldest", async () => {
    const { MemoryRateLimitStore } = await import("../lib/rate-limit-store.js");
    const store = new MemoryRateLimitStore("bounded", 60000);
    store.maxKeys = 3;

    await store.increment("a");
    await store.increment("b");
    await store.increment("c");
    expect(store.store.size).toBe(3);

    // Inserting a fourth key evicts the oldest ("bounded:a").
    await store.increment("d");
    expect(store.store.size).toBe(3);
    expect(store.store.has("bounded:a")).toBe(false);
    expect(store.store.has("bounded:d")).toBe(true);
    expect(store.store.has("bounded:b")).toBe(true);
  });
});