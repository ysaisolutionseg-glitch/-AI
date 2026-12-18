// Rate limit store factory with Redis (production) and in-memory (dev/test) backends.
// Provides express-rate-limit compatible Store interface with atomic increment+TTL.

import { Redis } from "@upstash/redis";

let sharedRedisClient = null;
let sharedRedisInitialized = false;

/**
 * Initialize the shared Redis client once.
 * @returns {Redis|null} The shared Redis client or null if not configured.
 */
function getSharedRedisClient() {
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
 */
class MemoryRateLimitStore {
  constructor(prefix, windowMs = 60000) {
    this.prefix = prefix;
    this.windowMs = windowMs;
    this.store = new Map();
    this.localKeys = true;
  }

  _fullKey(key) {
    return `${this.prefix}:${key}`;
  }

  async increment(key) {
    const fullKey = this._fullKey(key);
    const now = Date.now();
    const entry = this.store.get(fullKey) || { count: 0, resetTime: now + this.windowMs };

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
      // Use eval for atomic INCR + PEXPIRE
      const result = await this.client.eval(
        INCR_WITH_TTL_SCRIPT,
        1,
        fullKey,
        this.windowMs.toString()
      );

      const [count, ttl] = result;
      const resetTime = Date.now() + (ttl > 0 ? ttl : this.windowMs);

      return {
        totalHits: count,
        resetTime: new Date(resetTime),
      };
    } catch (err) {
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
          const result = await redisClient.eval(
            INCR_WITH_TTL_SCRIPT,
            1,
            key,
            windowMs.toString()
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

  // Development/test: in-memory store for provider rate limits
  const memoryStore = new Map();

  return {
    localKeys: true,
    async checkLimit(tenantId, providerId, limit) {
      const key = `provider:${tenantId}:${providerId}`;
      const now = Date.now();
      const entry = memoryStore.get(key) || { count: 0, resetTime: now + windowMs };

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