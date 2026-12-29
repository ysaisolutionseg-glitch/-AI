// Bounded TTL cache utility — the shared primitive behind the read-through
// caches (tenant config, knowledge file counts).
//
// Contracts (pinned by tests/ttl-cache.test.js):
// - get/set with a per-cache default TTL and an optional per-entry override,
// - LRU eviction beyond maxEntries (get refreshes recency, so the evicted
//   entry is always the least recently used one),
// - invalidate(prefix) for selective invalidation (prefix "" clears all),
// - falsy values are cached (a cached null is a cached miss),
// - expired entries are dropped lazily on access and swept on set.
//
// The cache is intentionally tiny and synchronous: it guards repeated reads
// inside one process, not distributed state.

/**
 * Create a bounded TTL cache.
 *
 * @param {object} [options]
 * @param {number} [options.maxEntries=100] - hard cap on live entries (LRU eviction beyond it)
 * @param {number} [options.ttlMs=30000] - default per-entry time-to-live in milliseconds
 * @returns {{
 *   get: (key: string) => any,
 *   set: (key: string, value: any, ttlMs?: number) => void,
 *   delete: (key: string) => boolean,
 *   invalidate: (prefix: string) => void,
 *   clear: () => void,
 *   size: () => number,
 * }}
 */
export function createTtlCache({ maxEntries = 100, ttlMs = 30_000 } = {}) {
  const limit = Math.max(1, Math.floor(Number(maxEntries)) || 100);
  const defaultTtl = Math.max(1, Math.floor(Number(ttlMs)) || 30_000);
  // Map preserves insertion order: the first key is always the least recently
  // used one because get()/set() re-insert touched keys at the end.
  const entries = new Map();

  function isExpired(entry, now) {
    return entry.expiresAt <= now;
  }

  function get(key) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    const now = Date.now();
    if (isExpired(entry, now)) {
      entries.delete(key);
      return undefined;
    }
    // Refresh recency so LRU eviction tracks actual usage.
    entries.delete(key);
    entries.set(key, entry);
    return entry.value;
  }

  function set(key, value, ttlMs = defaultTtl) {
    const now = Date.now();
    const ttl = Math.max(0, Math.floor(Number(ttlMs)) || 0);
    // Overwriting an existing key replaces it in place (no growth) and marks
    // it most-recently-used.
    if (entries.has(key)) entries.delete(key);
    entries.set(key, { value, expiresAt: now + ttl });
    // Evict least recently used entries beyond the cap.
    while (entries.size > limit) {
      const oldest = entries.keys().next().value;
      entries.delete(oldest);
    }
    // Opportunistic sweep once the cache is under pressure: expired entries
    // should not occupy eviction slots.
    if (entries.size >= limit) {
      for (const [entryKey, entry] of [...entries]) {
        if (isExpired(entry, now)) entries.delete(entryKey);
      }
    }
  }

  function remove(key) {
    return entries.delete(key);
  }

  function invalidate(prefix) {
    const needle = String(prefix ?? "");
    for (const key of [...entries.keys()]) {
      if (key.startsWith(needle)) entries.delete(key);
    }
  }

  function clear() {
    entries.clear();
  }

  function size() {
    const now = Date.now();
    let live = 0;
    for (const entry of entries.values()) {
      if (!isExpired(entry, now)) live += 1;
    }
    return live;
  }

  return { get, set, delete: remove, invalidate, clear, size };
}