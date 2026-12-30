// Task 6 — usage persistence fix + lazy hydration + daily caps enforced on
// both chat paths. Review Focus #3/#4: one LLM call adds its tokens to
// llm_usage exactly once (per-call delta upsert, never the cumulative cache
// entry), caps see DB-persisted totals after a cold start (lazy hydration, at
// most once per tenant per process), and once a tenant crosses
// LLM_MAX_TOKENS/MESSAGES_PER_TENANT_PER_DAY no LLM call happens on either
// path — the reply stays deterministic, the rate_limit_exceeded event is
// written, and the customer never sees an error.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const h = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockIsDatabaseConfigured: vi.fn(() => true),
  mockCheckRateLimit: vi.fn(),
  mockHybridProcess: vi.fn(),
  mockGenerateReply: vi.fn(),
  mockGenerateReplyWithProviders: vi.fn(),
  mockGetSharedProviderRegistry: vi.fn(),
  actualCostTracking: null,
  upsertCalls: [],
}));

// cost-tracking under test; only checkRateLimit is swappable so the web and
// channel gate tests can pin the limited branch while the unit tests below
// exercise the real implementation through delegation.
vi.mock("../lib/llm/cost-tracking.js", async (importOriginal) => {
  const actual = await importOriginal();
  h.actualCostTracking = actual;
  return { ...actual, checkRateLimit: h.mockCheckRateLimit };
});

// The hybrid engine's LLM branch is replaced by a sentinel spy: the channel
// gate test asserts it never runs while the daily cap is hit.
vi.mock("../lib/llm/hybrid-engine.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, hybridProcess: h.mockHybridProcess };
});

vi.mock("../lib/database.js", () => ({
  query: h.mockQuery,
  isDatabaseConfigured: h.mockIsDatabaseConfigured,
  testConnection: vi.fn(async () => ({ connected: false })),
  getClient: vi.fn(),
  pool: null,
}));

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

// Web path handler mocks (same shape as tests/ai-chat-handler-fallback.test.js).
vi.mock("../lib/ai/shared-registry.js", () => ({
  getSharedProviderRegistry: h.mockGetSharedProviderRegistry,
}));

vi.mock("../lib/ai/index.js", () => ({
  createAiAdapter: vi.fn(() => ({ generateReply: h.mockGenerateReply })),
}));

vi.mock("../lib/conversation/system-prompt.js", () => ({
  buildSystemPrompt: vi.fn(() => "test system prompt"),
}));

// Partial mock: the real conversation engine (consumed by the rule-based
// reply below) also uses findBlockedPattern/INJECTION_REPLY from this module.
vi.mock("../lib/prompt-guard.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    evaluatePrompt: vi.fn(() => ({ blocked: false })),
  };
});

vi.mock("../lib/tenant.js", () => ({
  getTenantConfig: vi.fn(),
  getTenantConfigCached: vi.fn(),
  getTenantByClientId: vi.fn(),
  getTenantById: vi.fn(),
  getTenantBySlug: vi.fn(),
}));

vi.mock("../lib/knowledge/answer.js", () => ({
  KNOWLEDGE_TOOL: { function: { name: "search_knowledge" } },
  executeKnowledgeTool: vi.fn(),
  maybeAnswerKnowledge: vi.fn(async () => null),
}));

vi.mock("../lib/knowledge/service.js", () => ({
  countKnowledgeFilesForTenant: vi.fn(async () => 0),
}));

vi.mock("../lib/monitoring.js", () => ({
  logError: vi.fn(),
}));

vi.mock("../lib/security.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isOriginAllowed: vi.fn(() => true),
    isOriginAllowedAsync: vi.fn(async () => true),
    isTenantOriginAllowedForClient: vi.fn(async () => false),
  };
});

import { recordLLMUsage, getUsageStats, resetUsageCache, usageCache } from "../lib/llm/cost-tracking.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { adminMonthlyUsageHandler } from "../api/admin-usage.js";
import { chatHandler } from "../api/chat.js";
import { getTenantConfig, getTenantConfigCached, getTenantById, getTenantBySlug } from "../lib/tenant.js";
import { getConversations, insertLLMEvent, resetMockDb } from "./helpers/mock-db.js";
import { memoryStoreState } from "../lib/memory-store.js";

describe("delta persistence (double-count pin, Review Focus #3)", () => {
  beforeEach(() => {
    resetMockDb();
    resetUsageCache();
    h.upsertCalls = [];
    h.mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql || "");
      if (/INSERT INTO llm_usage/i.test(text)) {
        h.upsertCalls.push({ sql: text, params });
      }
      return { rows: [] };
    });
  });

  afterEach(() => {
    resetUsageCache();
  });

  it("sends the per-call delta on every upsert, never the cumulative cache entry", async () => {
    await recordLLMUsage({ tenantId: "tenant-delta", tokens: 500, provider: "groq" });
    await recordLLMUsage({ tenantId: "tenant-delta", tokens: 500, provider: "groq" });

    await vi.waitFor(() => expect(h.upsertCalls).toHaveLength(2));

    // Each call persists ONLY its own 500-token delta (params: tenantId, date,
    // tokens, messages, cost, byProvider) — the second call must not carry the
    // cumulative 1000.
    expect(h.upsertCalls[0].params[2]).toBe(500);
    expect(h.upsertCalls[1].params[2]).toBe(500);
    expect(h.upsertCalls[0].params[3]).toBe(1);
    expect(h.upsertCalls[1].params[3]).toBe(1);
    expect(JSON.parse(h.upsertCalls[0].params[5])).toEqual({ groq: 500 });
    expect(JSON.parse(h.upsertCalls[1].params[5])).toEqual({ groq: 500 });

    // The cache stays cumulative — it is the source of truth for today.
    const stats = await getUsageStats("tenant-delta");
    expect(stats.today.tokens).toBe(1000);
    expect(stats.today.messages).toBe(2);
  });

  it("upserts add EXCLUDED to the stored row and merge by_provider with a safe accumulative expression", async () => {
    await recordLLMUsage({ tenantId: "tenant-sql", tokens: 100, provider: "groq" });
    await vi.waitFor(() => expect(h.upsertCalls).toHaveLength(1));

    const sql = h.upsertCalls[0].sql;
    expect(sql).toContain("tokens = llm_usage.tokens + EXCLUDED.tokens");
    expect(sql).toContain("messages = llm_usage.messages + EXCLUDED.messages");
    expect(sql).toContain("cost = llm_usage.cost + EXCLUDED.cost");
    // The shallow JSONB || merge must be gone: it drops stored keys on key
    // collision instead of summing per-provider deltas (500 + 500 must be
    // 1000, not 500), and the broken string-concat merge must stay gone too.
    expect(sql).not.toContain("llm_usage.by_provider || EXCLUDED.by_provider");
    expect(sql).not.toContain("'{}' ||");
    // Safe accumulative merge shape:
    // - object guard with an empty-object fallback for NULL/malformed values
    expect(sql).toContain("jsonb_typeof(llm_usage.by_provider) = 'object'");
    expect(sql).toContain("jsonb_typeof(EXCLUDED.by_provider) = 'object'");
    expect(sql).toContain("'{}'::jsonb");
    // - union of the keys of BOTH operands (stored + EXCLUDED)
    expect(sql).toContain("UNION ALL");
    expect(sql.match(/jsonb_each_text/g)).toHaveLength(2);
    // - per-key numeric guard before any cast, GROUP BY key, jsonb_object_agg
    expect(sql).toContain("GROUP BY");
    expect(sql).toContain("jsonb_object_agg");
    expect(sql).toContain("~ '^[0-9]+([.][0-9]+)?$'");
  });

  it("captured upsert params still carry per-call deltas for same and different providers", async () => {
    await recordLLMUsage({ tenantId: "tenant-params", tokens: 500, provider: "groq" });
    await recordLLMUsage({ tenantId: "tenant-params", tokens: 500, provider: "groq" });
    await recordLLMUsage({ tenantId: "tenant-params", tokens: 200, provider: "openai" });

    await vi.waitFor(() => expect(h.upsertCalls).toHaveLength(3));

    // Same provider twice: each call carries its OWN 500-token delta (the SQL
    // merge accumulates them server-side: 500 + 500 = 1000), never the
    // cumulative cache entry.
    expect(JSON.parse(h.upsertCalls[0].params[5])).toEqual({ groq: 500 });
    expect(JSON.parse(h.upsertCalls[1].params[5])).toEqual({ groq: 500 });
    // A different provider carries its own delta, never mixed in.
    expect(JSON.parse(h.upsertCalls[2].params[5])).toEqual({ openai: 200 });
    // The 6 params stay outside the merge expression.
    for (const call of h.upsertCalls) {
      expect(call.params).toHaveLength(6);
    }
  });

  it("persists mixed-provider deltas per provider", async () => {
    await recordLLMUsage({ tenantId: "tenant-mixed", tokens: 300, provider: "groq" });
    await recordLLMUsage({ tenantId: "tenant-mixed", tokens: 200, provider: "openai" });

    await vi.waitFor(() => expect(h.upsertCalls).toHaveLength(2));

    expect(JSON.parse(h.upsertCalls[0].params[5])).toEqual({ groq: 300 });
    expect(JSON.parse(h.upsertCalls[1].params[5])).toEqual({ openai: 200 });
  });
});

describe("lazy hydration (cold-start caps, Review Focus #3)", () => {
  function seedHydrationRow(row) {
    h.mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql || "");
      if (/FROM llm_usage/i.test(text) && /date = \$2/.test(text)) {
        return { rows: [{ date: params[1], ...row }] };
      }
      return { rows: [] };
    });
  }

  beforeEach(() => {
    resetMockDb();
    resetUsageCache();
  });

  afterEach(() => {
    resetUsageCache();
  });

  it("caps see the DB-persisted totals after a cold start, not zeros", async () => {
    seedHydrationRow({ tokens: 150000, messages: 400, cost: 0, by_provider: { groq: 150000 } });
    expect(usageCache.size).toBe(0);

    const { checkRateLimit } = h.actualCostTracking;
    const result = await checkRateLimit("tenant-cold");

    expect(result).toEqual({ limited: true, reason: "TOKEN_LIMIT_EXCEEDED" });
  });

  it("hydrates the message cap too", async () => {
    seedHydrationRow({ tokens: 1000, messages: 600, cost: 0, by_provider: { groq: 1000 } });

    const { checkRateLimit } = h.actualCostTracking;
    const result = await checkRateLimit("tenant-cold-msgs");

    expect(result).toEqual({ limited: true, reason: "MESSAGE_LIMIT_EXCEEDED" });
  });

  it("hydrates at most once per tenant per process", async () => {
    seedHydrationRow({ tokens: 10, messages: 1, cost: 0, by_provider: {} });

    const { checkRateLimit } = h.actualCostTracking;
    await checkRateLimit("tenant-once");
    await checkRateLimit("tenant-once");
    await getUsageStats("tenant-once");

    const hydrationCalls = h.mockQuery.mock.calls.filter(([sql]) =>
      /FROM llm_usage/i.test(String(sql)) && /date = \$2/.test(String(sql)),
    );
    expect(hydrationCalls).toHaveLength(1);
  });

  it("stays best-effort when the DB is unavailable", async () => {
    h.mockQuery.mockRejectedValue(new Error("DATABASE_URL is not configured"));

    const { checkRateLimit } = h.actualCostTracking;
    const result = await checkRateLimit("tenant-no-db");

    expect(result).toEqual({ limited: false });
  });

  it("re-hydrates from the DB after LRU eviction despite the hydration guard", async () => {
    resetMockDb();
    resetUsageCache();

    const today = new Date().toISOString().slice(0, 10);
    const todayKey = `tenant-evict:${today}`;

    h.mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql || "");
      if (/FROM llm_usage/i.test(text) && /date = \$2/.test(text)) {
        return { rows: [{ date: params[1], tokens: 999999, messages: 999, cost: 0, by_provider: { groq: 999999 } }] };
      }
      return { rows: [] };
    });

    const { checkRateLimit } = h.actualCostTracking;

    // First read hydrates the tenant (cache populated + hydration guard set).
    const first = await checkRateLimit("tenant-evict");
    expect(first).toEqual({ limited: true, reason: "TOKEN_LIMIT_EXCEEDED" });
    expect(usageCache.has(todayKey)).toBe(true);

    // Flood the LRU with 5,000 other tenant-day entries so today's entry is
    // evicted. The hydration guard stays set — this is the attack: the guard
    // would wrongly suppress the re-hydration after eviction.
    for (let i = 0; i < 5000; i += 1) {
      const k = `flood-tenant-${i}:${today}`;
      if (usageCache.size >= 5000) {
        const oldest = usageCache.keys().next().value;
        if (oldest !== undefined) usageCache.delete(oldest);
      }
      usageCache.set(k, { tenantId: `flood-tenant-${i}`, date: today, tokens: 0, messages: 0, cost: 0, byProvider: {} });
    }
    expect(usageCache.has(todayKey)).toBe(false);

    // After eviction the cap must still be enforced: a cache miss re-queries
    // today's row from the DB regardless of any past hydration flag.
    const second = await checkRateLimit("tenant-evict");
    expect(second).toEqual({ limited: true, reason: "TOKEN_LIMIT_EXCEEDED" });

    // The re-hydration query ran once for the first read and once after eviction.
    const hydrationCalls = h.mockQuery.mock.calls.filter(([sql]) =>
      /FROM llm_usage/i.test(String(sql)) && /date = \$2/.test(String(sql)),
    );
    expect(hydrationCalls).toHaveLength(2);
  });
});

describe("web path gate — api/chat.js (Review Focus #4)", () => {
  let mockReq;
  let mockRes;
  let mockJson;
  let mockStatus;

  beforeEach(() => {
    resetMockDb();
    resetUsageCache();
    h.mockQuery.mockResolvedValue({ rows: [] });
    mockJson = vi.fn();
    mockStatus = vi.fn(() => ({ json: mockJson }));
    mockReq = {
      body: {
        message: "hello",
        state: { step: "intro", data: {}, extractedData: {} },
        clientId: "test-client",
      },
      headers: { origin: "https://platform.example.com" },
    };
    mockRes = { json: mockJson, status: mockStatus };

    const testTenant = {
      id: "test-client",
      name: "Test Client",
      slug: "test-client",
      config: { primaryColor: "#14b8a6", greeting: "" },
      status: "active",
      subscription: "trial",
      templateId: "realestate",
      industry: "real-estate",
      allowed_origins: [],
    };
    getTenantById.mockResolvedValue(testTenant);
    getTenantBySlug.mockResolvedValue(testTenant);
    getTenantConfig.mockResolvedValue({
      clientId: "test-client",
      tenantId: "test-client",
      name: "Test Client",
      primaryColor: "#14b8a6",
      accentColor: "#f59e0b",
      greeting: "",
      logo: "",
      phone: "",
      email: "",
      googleSheetId: "",
      webhookUrl: "",
      webhookSecret: "",
      status: "active",
      subscription: "trial",
      templateId: "realestate",
      industry: "real-estate",
    });
    getTenantConfigCached.mockResolvedValue({
      clientId: "test-client",
      tenantId: "test-client",
      name: "Test Client",
      primaryColor: "#14b8a6",
      accentColor: "#f59e0b",
      greeting: "",
      logo: "",
      phone: "",
      email: "",
      googleSheetId: "",
      webhookUrl: "",
      webhookSecret: "",
      status: "active",
      subscription: "trial",
      templateId: "realestate",
      industry: "real-estate",
    });
    h.mockGetSharedProviderRegistry.mockReturnValue({
      generateReplyWithProviders: h.mockGenerateReplyWithProviders,
    });
    h.mockGenerateReply.mockResolvedValue({
      reply: "deterministic reply",
      quickReplies: null,
      state: { step: "name", data: {}, extractedData: {} },
      extracted: {},
      isComplete: false,
    });
  });

  afterEach(() => {
    resetUsageCache();
  });

  it("skips the provider registry, writes the event, and answers deterministically", async () => {
    h.mockCheckRateLimit.mockResolvedValue({ limited: true, reason: "TOKEN_LIMIT_EXCEEDED" });
    // If the gate were bypassed the registry would answer with this sentinel.
    h.mockGenerateReplyWithProviders.mockResolvedValue({ reply: "PROVIDER_SENTINEL" });

    await chatHandler(mockReq, mockRes);

    // No provider call at all, and the deterministic adapter answered instead.
    expect(h.mockGenerateReplyWithProviders).not.toHaveBeenCalled();
    expect(h.mockGenerateReply).toHaveBeenCalled();

    // The cap event is recorded for the tenant.
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    expect(insertLLMEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "test-client",
        eventType: "rate_limit_exceeded",
        detail: "TOKEN_LIMIT_EXCEEDED",
      }),
    );

    // The customer never sees an error: normal 200 contract, turn persisted.
    expect(mockStatus).not.toHaveBeenCalled();
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({ reply: "deterministic reply", isComplete: false }),
    );
    const { conversations } = await getConversations(null, { channel: "web" });
    expect(conversations.map((row) => row.role)).toEqual(["user", "assistant"]);
  });

  it("still calls the registry when the tenant is under the caps", async () => {
    h.mockCheckRateLimit.mockResolvedValue({ limited: false });
    // The reply must be guardrail-compliant (Arabic, no ungrounded tokens):
    // since Task 9 the guardrail layer gates the LLM branch on this path, so
    // an English-only or invented-number reply would be discarded for the
    // deterministic adapter instead of served.
    h.mockGenerateReplyWithProviders.mockResolvedValue({
      reply: "الرد من المزود المشترك",
      quickReplies: null,
      state: { step: "name" },
      extracted: {},
      isComplete: false,
    });

    await chatHandler(mockReq, mockRes);

    expect(h.mockCheckRateLimit).toHaveBeenCalledWith("test-client");
    expect(h.mockGenerateReplyWithProviders).toHaveBeenCalled();
    expect(insertLLMEvent).not.toHaveBeenCalled();
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({ reply: "الرد من المزود المشترك" }),
    );
  });
});

describe("channel path gate — lib/conversation/handler.js (Review Focus #4)", () => {
  const TENANT = "demo";

  beforeEach(() => {
    resetMockDb();
    resetUsageCache();
    h.mockQuery.mockResolvedValue({ rows: [] });
  });

  afterEach(() => {
    resetUsageCache();
  });

  it("answers with the rule engine only, writes the event, and never runs the LLM branch", async () => {
    h.mockCheckRateLimit.mockResolvedValue({ limited: true, reason: "MESSAGE_LIMIT_EXCEEDED" });
    // If the gate were bypassed the hybrid engine would answer with this sentinel.
    h.mockHybridProcess.mockResolvedValue({
      reply: "HYBRID_SENTINEL",
      state: { step: "x" },
      extracted: {},
      isComplete: false,
      quickReplies: null,
    });

    const result = await handleChannelMessage({
      tenantId: TENANT,
      channel: "telegram",
      externalUserId: "u-limit",
      externalMessageId: "m-1",
      message: "مرحبا",
    });

    // The LLM branch never runs: the hybrid engine is not consulted at all.
    expect(h.mockHybridProcess).not.toHaveBeenCalled();
    expect(h.mockGetSharedProviderRegistry).not.toHaveBeenCalled();

    // The deterministic rule reply is returned and the customer sees no error.
    expect(result.skipped).toBe(false);
    expect(result.reply).toBeTruthy();
    expect(result.reply).not.toBe("HYBRID_SENTINEL");

    // The cap event is recorded for the tenant.
    expect(insertLLMEvent).toHaveBeenCalledTimes(1);
    expect(insertLLMEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        eventType: "rate_limit_exceeded",
        detail: "MESSAGE_LIMIT_EXCEEDED",
      }),
    );

    // The normal save flow continued on the rule result.
    const { conversations } = await getConversations(null, { channel: "telegram" });
    expect(conversations.map((row) => row.role)).toEqual(["user", "assistant"]);
    expect(result.session).toBeTruthy();
  });

  it("still runs the hybrid engine when the tenant is under the caps", async () => {
    h.mockCheckRateLimit.mockResolvedValue({ limited: false });
    h.mockHybridProcess.mockResolvedValue({
      reply: "HYBRID_REPLY",
      state: { step: "name" },
      extracted: {},
      isComplete: false,
      quickReplies: null,
    });

    const result = await handleChannelMessage({
      tenantId: TENANT,
      channel: "telegram",
      externalUserId: "u-free",
      message: "مرحبا",
    });

    expect(h.mockHybridProcess).toHaveBeenCalledTimes(1);
    expect(result.reply).toBe("HYBRID_REPLY");
    expect(insertLLMEvent).not.toHaveBeenCalled();
  });
});

describe("Usage & Cost visibility — adminMonthlyUsageHandler rateLimitedEvents", () => {
  function seedEvent(id, tenantId, eventType, createdAtIso) {
    memoryStoreState.llmEvents.push({
      id,
      tenant_id: tenantId,
      provider_id: null,
      provider_name: null,
      model: null,
      event_type: eventType,
      detail: "TOKEN_LIMIT_EXCEEDED",
      created_at: new Date(createdAtIso),
    });
  }

  function makeRes() {
    const json = vi.fn();
    return { json, status: vi.fn(() => ({ json })), jsonCalls: json };
  }

  beforeEach(() => {
    resetMockDb();
    memoryStoreState.llmUsage.set("tenant-a:2026-12-10", {
      tenantId: "tenant-a",
      date: "2026-12-10",
      tokens: 100,
      messages: 2,
      cost: 0.5,
      byProvider: { openai: 100 },
    });
    memoryStoreState.llmUsage.set("tenant-ghost:2026-12-11", {
      tenantId: "tenant-ghost",
      date: "2026-12-11",
      tokens: 5,
      messages: 1,
      cost: 0.01,
      byProvider: {},
    });
  });

  it("counts only in-month rate_limit_exceeded events per tenant", async () => {
    // In-month events for tenant-a: mid-month plus both inclusive bounds.
    seedEvent("evt-1", "tenant-a", "rate_limit_exceeded", "2026-12-15T12:00:00.000Z");
    seedEvent("evt-2", "tenant-a", "rate_limit_exceeded", "2026-12-01T00:00:00.000Z");
    seedEvent("evt-3", "tenant-a", "rate_limit_exceeded", "2026-12-31T23:59:59.999Z");
    // Adjacent-month events and other event types never count.
    seedEvent("evt-before", "tenant-a", "rate_limit_exceeded", "2026-11-30T23:59:59.999Z");
    seedEvent("evt-after", "tenant-a", "rate_limit_exceeded", "2027-01-01T00:00:00.000Z");
    seedEvent("evt-other", "tenant-a", "provider_failure", "2026-12-10T00:00:00.000Z");

    const res = makeRes();
    await adminMonthlyUsageHandler({ query: { month: "2026-12" } }, res);

    expect(res.status).not.toHaveBeenCalled();
    const body = res.jsonCalls.mock.calls[0][0];
    expect(body.month).toBe("2026-12");
    const tenantA = body.tenants.find((row) => row.tenantId === "tenant-a");
    expect(tenantA.rateLimitedEvents).toBe(3);
    expect(tenantA.tokens).toBe(100);
    // A tenant with usage but zero events still appears with 0.
    const ghost = body.tenants.find((row) => row.tenantId === "tenant-ghost");
    expect(ghost.rateLimitedEvents).toBe(0);
  });

  it("reports zero for every tenant when the month has no events", async () => {
    const res = makeRes();
    await adminMonthlyUsageHandler({ query: { month: "2026-12" } }, res);

    const body = res.jsonCalls.mock.calls[0][0];
    expect(body.tenants.every((row) => row.rateLimitedEvents === 0)).toBe(true);
  });
});