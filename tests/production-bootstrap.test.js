import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Fake Redis for bootstrap tests
function createFakeRedis() {
  const store = new Map();
  
  const fakeRedis = {
    store,
    eval: vi.fn(async (script, numKeys, key, ...args) => {
      const existing = store.get(key) || { count: 0, ttl: 0 };
      const newCount = existing.count + 1;
      const ttl = args[1] ? parseInt(args[1], 10) : 60000;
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

describe("production bootstrap", () => {
  let originalEnv;
  let fakeRedis;
  let mockQuery;
  let mockTestConnection;
  let mockValidateEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    const result = createFakeRedis();
    fakeRedis = result.fakeRedis;
    sharedFakeRedis = fakeRedis;
    vi.resetModules();

    // Mock database
    mockQuery = vi.fn();
    mockTestConnection = vi.fn().mockResolvedValue({ connected: true });
    mockValidateEnv = vi.fn().mockReturnValue({ ok: true, warnings: [] });

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => true,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: true }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: 1, expected: 1 }),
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
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: mockValidateEnv,
    }));

    // Set production env
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "postgresql://user:pass@host/db?sslmode=verify-full";
    process.env.RATE_LIMIT_REDIS_URL = "https://redis.upstash.io";
    process.env.RATE_LIMIT_REDIS_TOKEN = "redis-token";
    process.env.ADMIN_PASSWORD = "admin-pass";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
  });

  afterEach(() => {
    process.env = originalEnv;
    sharedFakeRedis = null;
    vi.resetModules();
  });

  it("health stays live without blocking on bootstrap (degraded-but-200)", async () => {
    const { default: app } = await import("../src/server.js");
    const { base, close } = await startServer(app);
    try {
      const res = await fetch(`${base}/health`);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe("ok");
      // /health is a liveness path: bootstrap (env validation, migration,
      // DB and Redis checks) must NOT run for it — it stays responsive
      // even when bootstrap is degraded.
      expect(mockValidateEnv).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it("ping stays live without blocking on bootstrap", async () => {
    const { default: app } = await import("../src/server.js");
    const { base, close } = await startServer(app);
    try {
      const res = await fetch(`${base}/ping`);
      expect(res.status).toBe(200);
      expect(mockValidateEnv).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it("direct start() shares the same ensureBootstrap promise", async () => {
    const { start } = await import("../src/server.js");
    
    // Call start twice - should not double-run validation/migration
    const server1Promise = start();
    const server2Promise = start();
    
    await Promise.all([server1Promise, server2Promise]);
    
    // validateEnv should only be called once (shared promise)
    expect(mockValidateEnv).toHaveBeenCalledTimes(1);
    // migration run should be called once (from migrate.js cache)
  });

  it("bootstrap pings the shared Redis client exactly once (not once per store)", async () => {
    const { start } = await import("../src/server.js");
    const server = await start();

    // Every rate-limit store shares ONE Redis client, so the production
    // bootstrap validates the config and pings it a single time — not 7×
    // (one per store).
    expect(fakeRedis.ping).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => server.close(resolve));
  });

  it("production missing DATABASE_URL rejects (fail closed)", async () => {
    delete process.env.DATABASE_URL;
    
    mockValidateEnv.mockImplementation(() => {
      throw new Error("Production requires: ADMIN_PASSWORD, ADMIN_SESSION_SECRET, DATABASE_URL, RATE_LIMIT_REDIS_URL, RATE_LIMIT_REDIS_TOKEN");
    });

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => false,
    }));

    const { start } = await import("../src/server.js");
    
    await expect(start()).rejects.toThrow(/DATABASE_URL/);
  });

  it("production missing RATE_LIMIT_REDIS_URL rejects (fail closed)", async () => {
    vi.resetModules();
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "postgresql://user:pass@host/db";
    process.env.RATE_LIMIT_REDIS_TOKEN = "redis-token";
    process.env.ADMIN_PASSWORD = "admin-pass";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    delete process.env.RATE_LIMIT_REDIS_URL;

    const result = createFakeRedis();
    sharedFakeRedis = result.fakeRedis;

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => true,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: true }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: 1, expected: 1 }),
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
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: vi.fn(() => {
        throw new Error("Production requires: RATE_LIMIT_REDIS_URL, RATE_LIMIT_REDIS_TOKEN");
      }),
    }));

    const { start } = await import("../src/server.js");
    
    await expect(start()).rejects.toThrow(/RATE_LIMIT_REDIS_URL/);
  });

  it("production missing RATE_LIMIT_REDIS_TOKEN rejects (fail closed)", async () => {
    vi.resetModules();
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "postgresql://user:pass@host/db";
    process.env.RATE_LIMIT_REDIS_URL = "https://redis.upstash.io";
    process.env.ADMIN_PASSWORD = "admin-pass";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    delete process.env.RATE_LIMIT_REDIS_TOKEN;

    const result = createFakeRedis();
    sharedFakeRedis = result.fakeRedis;

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => true,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: true }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: 1, expected: 1 }),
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
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: vi.fn(() => {
        throw new Error("Production requires: RATE_LIMIT_REDIS_URL, RATE_LIMIT_REDIS_TOKEN");
      }),
    }));

    const { start } = await import("../src/server.js");
    
    await expect(start()).rejects.toThrow(/RATE_LIMIT_REDIS_TOKEN/);
  });

  it("dev/test memory fallback works without Redis", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.RATE_LIMIT_REDIS_URL;
    delete process.env.RATE_LIMIT_REDIS_TOKEN;
    delete process.env.DATABASE_URL;

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => false,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: false, reason: "DATABASE_URL is not set" }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: null, expected: 1, skipped: true }),
    }));

    vi.doMock("../lib/config.js", () => ({
      config: {
        port: 3000,
        nodeEnv: "development",
        dataDir: "/tmp/test-data",
        rateLimit: {
          chat: { max: 30, windowMs: 3600000 },
          lead: { max: 5, windowMs: 3600000 },
          leads: { max: 60, windowMs: 60000 },
          adminLogin: { max: 5, windowMs: 60000 },
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: vi.fn().mockReturnValue({ ok: true, warnings: [] }),
    }));

    const { start } = await import("../src/server.js");
    const server = await start();
    
    expect(server).toBeDefined();
    server.close();
  });

  it("no in-memory DB fallback in production", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.DATABASE_URL;
    
    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => false,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: false, reason: "DATABASE_URL is not set" }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: null, expected: 1, skipped: true }),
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
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: vi.fn(() => {
        throw new Error("Production requires: ADMIN_PASSWORD, ADMIN_SESSION_SECRET, DATABASE_URL, RATE_LIMIT_REDIS_URL, RATE_LIMIT_REDIS_TOKEN");
      }),
    }));

    const { start } = await import("../src/server.js");
    
    await expect(start()).rejects.toThrow(/DATABASE_URL/);
  });

  it("bootstrap failure in start() throws error for error handler to handle", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    
    mockValidateEnv.mockImplementation(() => {
      throw new Error("Bootstrap validation failed");
    });

    const { start } = await import("../src/server.js");
    
    // start() should throw when bootstrap fails
    await expect(start()).rejects.toThrow("Bootstrap validation failed");

    consoleErrorSpy.mockRestore();
  });

  it("bootstrap error in start() throws validation error with missing env names", async () => {
    mockValidateEnv.mockImplementation(() => {
      throw new Error("Production requires: ADMIN_PASSWORD, ADMIN_SESSION_SECRET, DATABASE_URL, RATE_LIMIT_REDIS_URL, RATE_LIMIT_REDIS_TOKEN");
    });

    const { start } = await import("../src/server.js");
    
    // start() should throw validation error listing missing env vars (internal error, OK to have names)
    await expect(start()).rejects.toThrow(/ADMIN_PASSWORD/);
    await expect(start()).rejects.toThrow(/ADMIN_SESSION_SECRET/);
    await expect(start()).rejects.toThrow(/DATABASE_URL/);
    await expect(start()).rejects.toThrow(/RATE_LIMIT_REDIS_URL/);
    await expect(start()).rejects.toThrow(/RATE_LIMIT_REDIS_TOKEN/);
  });

  it("production bootstrap pings Redis and fails on ping failure", async () => {
    // Create a fake Redis that fails ping
    const failingRedis = {
      store: new Map(),
      eval: vi.fn(async (script, numKeys, key, ...args) => {
        const existing = store.get(key) || { count: 0, ttl: 0 };
        const newCount = existing.count + 1;
        const ttl = args[1] ? parseInt(args[1], 10) : 60000;
        store.set(key, { count: newCount, ttl });
        return [newCount, ttl];
      }),
      incr: vi.fn(async (key) => {
        const existing = store.get(key) || { count: 0, ttl: 0 };
        const newCount = existing.count + 1;
        store.set(key, { ...existing, count: newCount });
        return newCount;
      }),
      pexpire: vi.fn(async (key, ttl) => 1),
      pttl: vi.fn(async (key) => 60000),
      decr: vi.fn(async (key) => 0),
      del: vi.fn(async (key) => 1),
      ping: vi.fn(async () => { throw new Error("Redis connection refused"); }),
      quit: vi.fn(async () => "OK"),
    };
    
    sharedFakeRedis = failingRedis;

    mockValidateEnv.mockReturnValue({ ok: true, warnings: [] });

    vi.doMock("../lib/database.js", () => ({
      query: mockQuery,
      testConnection: mockTestConnection,
      isDatabaseConfigured: () => true,
    }));

    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn().mockResolvedValue({ migrated: true }),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: 1, expected: 1 }),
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
          portalLogin: { max: 5, windowMs: 900000 },
          landing: { max: 30, windowMs: 60000 },
        },
      },
      validateEnv: mockValidateEnv,
    }));

    const { start } = await import("../src/server.js");
    
    // start() should throw when Redis ping fails (fail closed)
    await expect(start()).rejects.toThrow("Redis connection refused");

    // The single shared ping ran exactly once against the failing Redis.
    expect(failingRedis.ping).toHaveBeenCalledTimes(1);
  });

  function makeReq() {
    return {
      method: "GET",
      path: "/health",
      url: "/health",
      headers: {},
      ip: "127.0.0.1",
      originalUrl: "/health",
      query: {},
      params: {},
      body: {},
    };
  }

  function makeRes() {
    return {
      statusCode: 200,
      setHeader: vi.fn(),
      json: vi.fn(),
      status: vi.fn(function (code) {
        this.statusCode = code;
        return this;
      }),
      on: vi.fn((event, cb) => {
        if (event === "finish") cb();
      }),
      end: vi.fn(),
    };
  }

  // Drive the real HTTP stack so the asynchronous bootstrap middleware is
  // observed exactly as production observes it.
  async function startServer(app) {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    return {
      base: `http://127.0.0.1:${port}`,
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  }

  it("retries a failed bootstrap on the next request instead of caching the failure", async () => {
    let attempts = 0;
    mockValidateEnv.mockImplementation(() => {
      attempts += 1;
      if (attempts === 1) throw new Error("Transient database failure");
      return { ok: true, warnings: [] };
    });

    const { start } = await import("../src/server.js");

    // First start fails closed...
    await expect(start()).rejects.toThrow("Transient database failure");
    // ...and the failure is not cached: the next start retries and succeeds.
    const server = await start();
    expect(attempts).toBe(2);
    await new Promise((resolve) => server.close(resolve));
  });

  it("never runs migrations in the request path", async () => {
    const migrateRun = vi.fn().mockResolvedValue({ migrated: true });
    vi.doMock("../lib/migrate.js", () => ({
      run: migrateRun,
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: true, applied: 1, expected: 1 }),
    }));

    const { default: app } = await import("../src/server.js");
    const { base, close } = await startServer(app);
    try {
      const res = await fetch(`${base}/health`);
      expect(res.status).toBe(200);
      expect(migrateRun).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it("refuses to start in production when the schema version is behind", async () => {
    vi.doMock("../lib/migrate.js", () => ({
      run: vi.fn(),
      verifySchemaVersion: vi.fn().mockResolvedValue({ ok: false, applied: 0, expected: 2 }),
    }));

    const { start } = await import("../src/server.js");

    // Schema-behind must fail closed at start; /health stays up regardless.
    await expect(start()).rejects.toThrow(/Schema version mismatch/);
    await expect(start()).rejects.toThrow(/npm run migrate/);
  });
});