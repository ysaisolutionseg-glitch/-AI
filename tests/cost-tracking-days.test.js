import { describe, it, expect, beforeEach, vi } from "vitest";

const calls = [];
vi.mock("../lib/database.js", () => ({
  query: vi.fn(async (sql, params) => {
    calls.push({ sql: String(sql), params });
    return { rows: [] };
  }),
  isDatabaseConfigured: vi.fn(() => false),
}));

import { getUsageStats, resetUsageCache, COST_PER_1K_TOKENS } from "../lib/llm/cost-tracking.js";

beforeEach(() => {
  resetUsageCache();
  calls.length = 0;
});

const historyCall = () => calls.find((c) => c.sql.includes("make_interval"));

describe("getUsageStats — days clamping + parameterized interval", () => {
  it("clamps days=0 to 1 and uses parameterized make_interval (no string interpolation)", async () => {
    await getUsageStats("tenant-clamp", 0);
    const call = historyCall();
    expect(call).toBeTruthy();
    expect(call.params).toEqual(["tenant-clamp", 1]);
    expect(call.sql).toContain("make_interval(days => $2)");
    expect(call.sql).not.toMatch(/INTERVAL ['"]/);
  });

  it("clamps days=1000 to 365", async () => {
    await getUsageStats("tenant-clamp", 1000);
    expect(historyCall().params).toEqual(["tenant-clamp", 365]);
  });

  it("clamps days=-5 to 1", async () => {
    await getUsageStats("tenant-clamp", -5);
    expect(historyCall().params).toEqual(["tenant-clamp", 1]);
  });

  it("clamps non-numeric days to the default 30", async () => {
    await getUsageStats("tenant-clamp", "abc");
    expect(historyCall().params).toEqual(["tenant-clamp", 30]);
  });

  it("truncates fractional days (2.7 -> 2)", async () => {
    await getUsageStats("tenant-clamp", 2.7);
    expect(historyCall().params).toEqual(["tenant-clamp", 2]);
  });

  it("keeps valid days=30", async () => {
    await getUsageStats("tenant-clamp", 30);
    expect(historyCall().params).toEqual(["tenant-clamp", 30]);
  });
});

describe("COST_PER_1K_TOKENS — centralized rate table", () => {
  it("exposes the shared rate table used by estimateCost and the admin UI", () => {
    expect(COST_PER_1K_TOKENS.openai).toBe(0.0003);
    expect(COST_PER_1K_TOKENS.groq).toBe(0);
    expect(COST_PER_1K_TOKENS.gemini).toBe(0);
  });
});
