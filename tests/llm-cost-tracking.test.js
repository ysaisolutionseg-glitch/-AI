import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { recordLLMUsage, getUsageStats, checkRateLimit, getCostBreakdown, resetUsageCache, estimateCost } from "../lib/llm/cost-tracking.js";
import { config } from "../lib/config.js";

beforeEach(() => {
  resetUsageCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  resetUsageCache();
  vi.restoreAllMocks();
});

describe("estimateCost", () => {
  it("returns 0 for free providers", () => {
    expect(estimateCost(1000, "groq")).toBe(0);
    expect(estimateCost(1000, "gemini")).toBe(0);
  });

  it("calculates cost for paid providers", () => {
    // gpt-4o-mini ≈ $0.15/1M input + $0.60/1M output ≈ $0.0003/1K blended.
    expect(estimateCost(1000, "openai")).toBe(0.0003);
    expect(estimateCost(2000, "openai")).toBe(0.0006);
  });

  it("returns 0 for unknown providers", () => {
    expect(estimateCost(1000, "unknown")).toBe(0);
  });
});

describe("recordLLMUsage", () => {
  it("records usage in cache", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 1000, provider: "groq" });
    const stats = await getUsageStats("demo");

    expect(stats.today.tokens).toBe(1000);
    expect(stats.today.messages).toBe(1);
    expect(stats.today.byProvider.groq).toBe(1000);
  });

  it("accumulates multiple calls", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 500, provider: "groq" });
    await recordLLMUsage({ tenantId: "demo", tokens: 300, provider: "gemini" });
    const stats = await getUsageStats("demo");

    expect(stats.today.tokens).toBe(800);
    expect(stats.today.messages).toBe(2);
    expect(stats.today.byProvider.groq).toBe(500);
    expect(stats.today.byProvider.gemini).toBe(300);
  });

  it("calculates cost for paid provider", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 10000, provider: "openai" });
    const stats = await getUsageStats("demo");

    // 10000/1000 * 0.0003 = 0.003 (gpt-4o-mini blended rate).
    expect(stats.today.cost).toBeCloseTo(0.003, 6);
  });

  it("isolates usage by tenant", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 1000, provider: "groq" });
    await recordLLMUsage({ tenantId: "other", tokens: 500, provider: "groq" });

    const demoStats = await getUsageStats("demo");
    const otherStats = await getUsageStats("other");

    expect(demoStats.today.tokens).toBe(1000);
    expect(otherStats.today.tokens).toBe(500);
  });

  it("isolates usage by date", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 1000, provider: "groq" });
    // Manually add a different date
    const { usageCache } = await import("../lib/llm/cost-tracking.js");
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    usageCache.set(`demo:${yesterday}`, {
      tenantId: "demo",
      date: yesterday,
      tokens: 2000,
      messages: 2,
      cost: 0,
      byProvider: { groq: 2000 },
    });

    const stats = await getUsageStats("demo", 2);
    expect(stats.today.tokens).toBe(1000);
    expect(stats.history.length).toBeGreaterThanOrEqual(1);
  });
});

describe("getUsageStats", () => {
  it("returns limits from config", async () => {
    const stats = await getUsageStats("demo");
    expect(stats.limits.maxTokensPerDay).toBe(config.ai.maxTokensPerTenantPerDay);
    expect(stats.limits.maxMessagesPerDay).toBe(config.ai.maxMessagesPerTenantPerDay);
  });

  it("calculates usage percentage", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 50000, provider: "groq" });
    const stats = await getUsageStats("demo");

    expect(stats.usagePercent.tokens).toBe(50); // 50000/100000 * 100
  });

  it("reports isLimited when over limit", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 150000, provider: "groq" });
    const stats = await getUsageStats("demo");

    expect(stats.isLimited).toBe(true);
  });
});

describe("checkRateLimit", () => {
  it("returns not limited when under limits", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 1000, provider: "groq" });
    const result = await checkRateLimit("demo");
    expect(result.limited).toBe(false);
  });

  it("returns limited when token limit exceeded", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 150000, provider: "groq" });
    const result = await checkRateLimit("demo");
    expect(result.limited).toBe(true);
    expect(result.reason).toBe("TOKEN_LIMIT_EXCEEDED");
  });

  it("returns limited when message limit exceeded", async () => {
    // Manually set high message count
    const { usageCache } = await import("../lib/llm/cost-tracking.js");
    usageCache.set("demo:" + new Date().toISOString().slice(0, 10), {
      tenantId: "demo",
      date: new Date().toISOString().slice(0, 10),
      tokens: 1000,
      messages: 600,
      cost: 0,
      byProvider: { groq: 1000 },
    });

    const result = await checkRateLimit("demo");
    expect(result.limited).toBe(true);
    expect(result.reason).toBe("MESSAGE_LIMIT_EXCEEDED");
  });
});

describe("getCostBreakdown", () => {
  it("breaks down cost by provider", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 10000, provider: "openai" });
    await recordLLMUsage({ tenantId: "demo", tokens: 5000, provider: "groq" });

    const breakdown = await getCostBreakdown("demo");
    expect(breakdown.byProvider.length).toBe(2);

    const openaiEntry = breakdown.byProvider.find((p) => p.provider === "openai");
    expect(openaiEntry.tokens).toBe(10000);
    // 10000 tokens at the $0.0003/1K gpt-4o-mini blended rate.
    expect(openaiEntry.estimatedCost).toBeCloseTo(0.003, 6);
  });
});

describe("resetUsageCache", () => {
  it("clears all cached data", async () => {
    await recordLLMUsage({ tenantId: "demo", tokens: 1000, provider: "groq" });
    resetUsageCache();
    const stats = await getUsageStats("demo");
    expect(stats.today.tokens).toBe(0);
    expect(stats.today.messages).toBe(0);
  });
});

describe("memory-store fallback persistence", () => {
  it("keeps storing the cumulative cache entry when the database is unavailable", async () => {
    // Unit tests run without DATABASE_URL, so persistUsageToDB's query fails
    // and the memory fallback keeps the cache's cumulative entry (the cache
    // stays the source of truth for today) — only the SQL upsert receives the
    // per-call delta (pinned in tests/usage-rate-limit-enforcement.test.js).
    const { memoryStoreState } = await import("../lib/memory-store.js");
    const key = `fallback-demo:${new Date().toISOString().slice(0, 10)}`;

    await recordLLMUsage({ tenantId: "fallback-demo", tokens: 500, provider: "groq" });
    await recordLLMUsage({ tenantId: "fallback-demo", tokens: 300, provider: "gemini" });

    await vi.waitFor(() => {
      const entry = memoryStoreState.llmUsage.get(key);
      expect(entry).toBeTruthy();
      expect(entry.tokens).toBe(800); // cumulative, not the 300 delta
      expect(entry.messages).toBe(2);
      expect(entry.byProvider).toEqual({ groq: 500, gemini: 300 });
    });
  });
});