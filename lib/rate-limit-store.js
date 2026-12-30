// Rate limit store factory with Redis (production) and in-memory (dev/test) backends.
// Provides express-rate-limit compatible Store interface with atomic increment+TTL.

import { Redis } from "@upstash/redis";

let sharedRedisClient = null;
let sharedRedisInitialized = false;

/**
 * Initialize the shared Redis client once.
 * @returns {Redis|null} The shared Redis client or null if not configured.
 */
export function getSharedRedisClient() {
  if (sharedRedisInitialized) {
    return sharedRedisClient;
  }
  sharedRedisInitialized = true;

  const url = process.env.RATE_LIMIT_REDIS_URL?.trim();
  const token = process.env.RATE_LIMIT_REDIS_TOKEN?.trim();

  if (!url || !token) {
    return null;
  }

  // Defer URL validation to assertReady() so tests can control when it fails
  sharedRedisClient = new Redis({ url, token });
  return sharedRedisClient;
}

/**
 * Validate production Redis configuration.
 * Called by assertReady() to fail closed in production.
 */
function validateProductionRedisConfig() {
  if (process.env.NODE_ENV !== "production") return;

  const missing = [];
  if (!process.env.RATE_LIMIT_REDIS_URL) missing.push("RATE_LIMIT_REDIS_URL");
  if (!process.env.RATE_LIMIT_REDIS_TOKEN) missing.push("RATE_LIMIT_REDIS_TOKEN");
  if (missing.length > 0) {
    throw new Error(`Production requires ${missing.join(" and ")} for distributed rate limiting`);
  }

  // Validate Redis URL is parseable HTTPS
  try {
    const redisUrl = new URL(process.env.RATE_LIMIT_REDIS_URL);
    if (redisUrl.protocol !== "https:") {
      throw new Error("RATE_LIMIT_REDIS_URL must use HTTPS");
    }
  } catch {
    throw new Error("RATE_LIMIT_REDIS_URL must be a valid HTTPS URL");
  }
}

/**
 * Lua script for atomic INCR + PEXPIRE.
 * Returns [count, ttl] where count is the new value after increment,
 * and ttl is the remaining TTL in milliseconds.
 */
const INCR_WITH_TTL_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return {current, ttl}
`;

/**
 * In-memory store implementation for development/test.
 *
 * Bounded to ~10,000 keys with oldest-eviction so a dev/test process (or an
 * attacker driving unique IPs through the CORS layer) cannot grow the map
 * without bound. Expired entries are reset lazily on revisit.
 */
export class MemoryRateLimitStore {
  constructor(prefix, windowMs = 60000) {
    this.prefix = prefix;
    this.windowMs = windowMs;
    this.store = new Map();
    this.localKeys = true;
    // Dev/test safety cap: evict the oldest entry when the store is full.
    this.maxKeys = 10_000;
  }

  _fullKey(key) {
    return `${this.prefix}:${key}`;
  }

  _evictOldest() {
    const oldest = this.store.keys().next().value;
    if (oldest !== undefined) {
      this.store.delete(oldest);
    }
  }

  async increment(key) {
    const fullKey = this._fullKey(key);
    const now = Date.now();
    let entry = this.store.get(fullKey);
    const isNew = !entry;

    if (isNew) {
      entry = { count: 0, resetTime: now + this.windowMs };
      // Bound the store: evict the oldest entry before inserting a new key.
      if (this.store.size >= this.maxKeys) {
        this._evictOldest();
      }
    }

    // Reset window if expired
    if (now >= entry.resetTime) {
      entry.count = 0;
      entry.resetTime = now + this.windowMs;
    }

    entry.count++;
    this.store.set(fullKey, entry);

    return {
      totalHits: entry.count,
      resetTime: new Date(entry.resetTime),
    };
  }

  async decrement(key) {
    const fullKey = this._fullKey(key);
    const entry = this.store.get(fullKey);
    if (entry) {
      entry.count = Math.max(0, entry.count - 1);
      this.store.set(fullKey, entry);
      return entry.count;
    }
    return 0;
  }

  async resetKey(key) {
    const fullKey = this._fullKey(key);
    this.store.delete(fullKey);
  }

  async clear() {
    this.store.clear();
  }

  async assertReady() {
    // In production, validate Redis config
    if (process.env.NODE_ENV === "production") {
      validateProductionRedisConfig();
      throw new Error("Production requires Redis for distributed rate limiting");
    }
    // Always ready in memory mode (dev/test)
    return;
  }
}

/**
 * Redis-backed store implementation for production.
 */
class RedisRateLimitStore {
  constructor(prefix, client, windowMs = 60000) {
    this.prefix = prefix;
    this.client = client;
    this.windowMs = windowMs;
    this.localKeys = false;
  }

  _fullKey(key) {
    return `rl:${this.prefix}:${key}`;
  }

  async increment(key) {
    const fullKey = this._fullKey(key);

    try {
      // @upstash/redis@1.41.1 EvalCommand is built as
      // `new EvalCommand([script, keys, args])` -> `["eval", script, keys.length, ...keys, ...args]`
      // (node_modules/@upstash/redis/chunk-HJPPKKDO.mjs:1488-1491). So the
      // contract is `client.eval(script, [key...], [arg...])`, NOT the
      // ioredis positional `(script, numKeys, key, ...args)` shape.
      const result = await this.client.eval(
        INCR_WITH_TTL_SCRIPT,
        [fullKey],
        [this.windowMs.toString()]
      );

      const [count, ttl] = result;
      const resetTime = Date.now() + (ttl > 0 ? ttl : this.windowMs);

      return {
        totalHits: count,
        resetTime: new Date(resetTime),
      };
    } catch (err) {
      // Never silent: a falling-through eval means the atomic INCR+PEXPIRE
      // did not run, so log a structured warning before the non-atomic fallback.
      console.warn("[ys-ai] rate-limit-store: eval failed, falling back to non-atomic incr/pexpire", {
        key: fullKey,
        error: err?.message || String(err),
      });
      // Fallback to non-atomic operations if eval fails
      const count = await this.client.incr(fullKey);
      if (count === 1) {
        await this.client.pexpire(fullKey, this.windowMs);
      }
      const ttl = await this.client.pttl(fullKey);
      const resetTime = Date.now() + (ttl > 0 ? ttl : this.windowMs);

      return {
        totalHits: count,
        resetTime: new Date(resetTime),
      };
    }
  }

  async decrement(key) {
    const fullKey = this._fullKey(key);
    const count = await this.client.decr(fullKey);
    return Math.max(0, count);
  }

  async resetKey(key) {
    const fullKey = this._fullKey(key);
    await this.client.del(fullKey);
  }

  async clear() {
    // For Redis, we'd need to scan and delete keys with the prefix
    // This is a no-op in tests since we use memory store
  }

  async assertReady() {
    // Validate production config
    validateProductionRedisConfig();
    
    if (!this.client) {
      throw new Error("Redis client not initialized");
    }
    // Verify connection with a simple ping
    try {
      await this.client.ping();
    } catch (err) {
      throw new Error(`Redis connection failed: ${err?.message || String(err)}`);
    }
  }
}

/**
 * Single shared Redis readiness check for the production bootstrap.
 *
 * Every rate-limit store shares ONE Redis client, so validating the client
 * once is enough: full production config validation (URL present + token
 * present + parseable HTTPS URL) plus a single `ping()`. The bootstrap calls
 * this instead of `assertReady()` on every store (7 pings before).
 *
 * Fails closed on invalid config, a missing client, or a ping failure.
 * Store-level `assertReady()` methods keep working for their own callers.
 *
 * @returns {Promise<void>}
 */
export async function assertSharedRedisReady() {
  validateProductionRedisConfig();

  const client = getSharedRedisClient();
  if (!client) {
    throw new Error("Redis client not initialized");
  }

  try {
    await client.ping();
  } catch (err) {
    throw new Error(`Redis connection failed: ${err?.message || String(err)}`);
  }
}

/**
 * Factory function to create a rate limit store with the given prefix.
 * Uses shared Redis client in production, in-memory fallback in dev/test.
 * 
 * @param {string} prefix - Unique prefix for this rate limiter (e.g., 'chat', 'lead', 'admin-login')
 * @param {number} windowMs - Time window in milliseconds (default: 60000)
 * @returns {MemoryRateLimitStore|RedisRateLimitStore} Store instance implementing express-rate-limit Store interface
 */
export function createRateLimitStore(prefix, windowMs = 60000) {
  const redisClient = getSharedRedisClient();

  if (redisClient) {
    return new RedisRateLimitStore(prefix, redisClient, windowMs);
  }

  // Development/test: in-memory store
  return new MemoryRateLimitStore(prefix, windowMs);
}

/**
 * Create a provider-specific rate limit store using the shared Redis client.
 * Key format: `provider:<tenantId>:<providerId>`
 *
 * The dev/test in-memory fallback is bounded to 10,000 keys with
 * oldest-eviction (exposed as `maxKeys` / `size`); the Redis branch is
 * unbounded by design (TTL-managed server-side).
 *
 * @param {number} windowMs - Time window in milliseconds (default: 60000 for provider RPM)
 * @returns {Object} Store-like object with checkLimit method for provider RPM
 */
export function createProviderRateLimitStore(windowMs = 60000) {
  const redisClient = getSharedRedisClient();

  if (redisClient) {
    return {
      localKeys: false,
      async checkLimit(tenantId, providerId, limit) {
        const key = `rl:provider:${tenantId}:${providerId}`;

        try {
          // @upstash/redis contract: eval(script, [key], [arg]) — see the
          // EvalCommand typing note on RedisRateLimitStore.increment.
          const result = await redisClient.eval(
            INCR_WITH_TTL_SCRIPT,
            [key],
            [windowMs.toString()]
          );

          const [count, ttl] = result;
          const resetTime = Date.now() + (ttl > 0 ? ttl : windowMs);

          return {
            allowed: count <= limit,
            totalHits: count,
            resetTime: new Date(resetTime),
            reason: count > limit ? "rate_limit_exceeded" : undefined,
          };
        } catch (err) {
          console.warn("[ys-ai] rate-limit-store: provider eval failed, falling back to non-atomic incr/pexpire", {
            key,
            error: err?.message || String(err),
          });
          // Fallback
          const count = await redisClient.incr(key);
          if (count === 1) {
            await redisClient.pexpire(key, windowMs);
          }
          const ttl = await redisClient.pttl(key);
          const resetTime = Date.now() + (ttl > 0 ? ttl : windowMs);

          return {
            allowed: count <= limit,
            totalHits: count,
            resetTime: new Date(resetTime),
            reason: count > limit ? "rate_limit_exceeded" : undefined,
          };
        }
      },
      async assertReady() {
        validateProductionRedisConfig();
        await redisClient.ping();
      },
    };
  }

  // Development/test: in-memory store for provider rate limits. Bounded to
  // 10,000 keys with oldest-eviction (matching MemoryRateLimitStore) so a
  // flood of distinct tenant/provider keys cannot grow the map without
  // bound: a new key evicts the oldest entry once the cap is reached, while
  // existing keys update in place without eviction.
  const memoryStore = new Map();
  const MAX_PROVIDER_MEMORY_KEYS = 10_000;

  return {
    localKeys: true,
    maxKeys: MAX_PROVIDER_MEMORY_KEYS,
    get size() {
      return memoryStore.size;
    },
    async checkLimit(tenantId, providerId, limit) {
      const key = `provider:${tenantId}:${providerId}`;
      const now = Date.now();
      let entry = memoryStore.get(key);
      const isNew = !entry;

      // Bound the store: evict the oldest entry before inserting a new key.
      if (isNew && memoryStore.size >= MAX_PROVIDER_MEMORY_KEYS) {
        const oldest = memoryStore.keys().next().value;
        if (oldest !== undefined) {
          memoryStore.delete(oldest);
        }
      }
      if (!entry) {
        entry = { count: 0, resetTime: now + windowMs };
      }

      if (now >= entry.resetTime) {
        entry.count = 0;
        entry.resetTime = now + windowMs;
      }

      entry.count++;
      memoryStore.set(key, entry);

      return {
        allowed: entry.count <= limit,
        totalHits: entry.count,
        resetTime: new Date(entry.resetTime),
        reason: entry.count > limit ? "rate_limit_exceeded" : undefined,
      };
    },
    async assertReady() {
      // Always ready in memory mode
    },
  };
}