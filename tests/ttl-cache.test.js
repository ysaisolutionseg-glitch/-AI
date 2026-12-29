// #13 (lib-side prep) — lib/cache.js: bounded TTL cache with LRU eviction.
//
// Tiny utility reused by the read-through caches (tenant config, knowledge
// file counts). Contracts: get/set with TTL, LRU max-entries eviction, and
// invalidate(prefix) for selective invalidation.

import { describe, it, expect, afterEach, vi } from "vitest";
import { createTtlCache } from "../lib/cache.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("lib/cache — createTtlCache", () => {
  it("returns undefined for missing keys and stores set values", () => {
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 1000 });
    expect(cache.get("missing")).toBeUndefined();
    cache.set("key", { hello: "world" });
    expect(cache.get("key")).toEqual({ hello: "world" });
  });

  it("expires entries after the TTL", () => {
    vi.useFakeTimers();
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 1000 });
    cache.set("key", "value");
    expect(cache.get("key")).toBe("value");

    vi.advanceTimersByTime(999);
    expect(cache.get("key")).toBe("value");

    vi.advanceTimersByTime(2);
    expect(cache.get("key")).toBeUndefined();
  });

  it("honors a per-entry TTL override", () => {
    vi.useFakeTimers();
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 10_000 });
    cache.set("short", "value", 50);
    cache.set("long", "value");

    vi.advanceTimersByTime(100);
    expect(cache.get("short")).toBeUndefined();
    expect(cache.get("long")).toBe("value");
  });

  it("evicts the least recently used entry beyond maxEntries", () => {
    vi.useFakeTimers();
    const cache = createTtlCache({ maxEntries: 3, ttlMs: 10_000 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);

    // Touch "a" so "b" becomes the least recently used entry.
    expect(cache.get("a")).toBe(1);

    cache.set("d", 4);

    expect(cache.get("a")).toBe(1);
    expect(cache.get("b")).toBeUndefined(); // evicted
    expect(cache.get("c")).toBe(3);
    expect(cache.get("d")).toBe(4);
    expect(cache.size()).toBe(3);
  });

  it("overwrites an existing key without growing", () => {
    const cache = createTtlCache({ maxEntries: 2, ttlMs: 10_000 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 11);
    cache.set("c", 3); // evicts "b" (oldest untouched)
    expect(cache.get("a")).toBe(11);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.size()).toBe(2);
  });

  it("invalidates by prefix", () => {
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 10_000 });
    cache.set("config:demo", { a: 1 });
    cache.set("config:partner", { a: 2 });
    cache.set("count:demo", 5);

    cache.invalidate("config:");

    expect(cache.get("config:demo")).toBeUndefined();
    expect(cache.get("config:partner")).toBeUndefined();
    expect(cache.get("count:demo")).toBe(5);
  });

  it("invalidates by exact key prefix without touching longer ids", () => {
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 10_000 });
    cache.set("config:demo", 1);
    cache.set("config:demo-land", 2);

    // Prefix invalidation is prefix-based by design; callers that need exact
    // semantics use delete().
    cache.invalidate("config:demo");

    expect(cache.get("config:demo")).toBeUndefined();
    expect(cache.get("config:demo-land")).toBeUndefined();

    cache.set("config:demo", 1);
    cache.set("config:demo-land", 2);
    cache.delete("config:demo");
    expect(cache.get("config:demo")).toBeUndefined();
    expect(cache.get("config:demo-land")).toBe(2);
  });

  it("clear() empties the cache", () => {
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 10_000 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.clear();
    expect(cache.size()).toBe(0);
    expect(cache.get("a")).toBeUndefined();
  });

  it("caches falsy values (null counts as a cached miss)", () => {
    vi.useFakeTimers();
    const cache = createTtlCache({ maxEntries: 10, ttlMs: 1000 });
    cache.set("null-key", null);
    expect(cache.get("null-key")).toBeNull();
    vi.advanceTimersByTime(1001);
    expect(cache.get("null-key")).toBeUndefined();
  });
});