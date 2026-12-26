// Task 7 — the channel path (lib/conversation/handler.js → hybrid-engine) is
// rewired from the dormant env registry onto the shared DB provider pool. The
// env chain (lib/llm/registry.js) survives only as bootstrap fallback when the
// pool is empty. Acquisition order pinned here:
//   1. shared pool: selectProviderChain({tenantId, purpose:"chat-fast"}) →
//      generateReplyWithProviders (system prompt travels SEPARATELY — a system
//      message inside args.messages would be demoted to a user turn).
//   2. empty chain / null result → legacy env path (maxTokens 500, usage
//      recorded via recordLLMUsage when totalTokens/total_tokens > 0 — the
//      read is lenient, both field shapes record).
//   3. neither available → throw → the caller falls back to the rule result.
// Plus the channel failover pin (Review Focus #2): with provider 1 forced to
// fail, the turn still completes via provider 2 and the failure is recorded.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockGetSharedProviderRegistry } = vi.hoisted(() => ({
  mockGetSharedProviderRegistry: vi.fn(),
}));

// The channel path consumes the shared-registry singleton through the
// accessor; every test installs the registry instance it needs.
vi.mock("../lib/ai/shared-registry.js", () => ({
  getSharedProviderRegistry: mockGetSharedProviderRegistry,
}));

// Keep the real cost-tracking (the handler's checkRateLimit runs for real)
// but swap usage recording for a spy.
vi.mock("../lib/llm/cost-tracking.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, recordLLMUsage: vi.fn().mockResolvedValue({}) };
});

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { hybridProcess, getLLMResponse } from "../lib/llm/hybrid-engine.js";
import { handleChannelMessage } from "../lib/conversation/handler.js";
import { getTemplate } from "../lib/templates/index.js";
import { clearProviders, registerProvider, setFallbackChain } from "../lib/llm/registry.js";
import { resetLLMProviders } from "../lib/llm/index.js";
import { LLMProviderInterface } from "../lib/llm/provider-interface.js";
import { recordLLMUsage } from "../lib/llm/cost-tracking.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { encryptSecret } from "../lib/ai/provider-secrets.js";
import { resetMockDb } from "./helpers/mock-db.js";

const template = getTemplate("realestate");
// Matches an LLM_FALLBACK_TRIGGER (مترو / قريب من) and yields no rule-engine
// extraction, so the hybrid engine consults the LLM sources.
const TRIGGER_MESSAGE = "هل الشقة قريبة من المترو؟";

class EnvMockProvider extends LLMProviderInterface {
  constructor(usage) {
    super({ apiKey: "env-key", model: "env-model" });
    this.usage = usage;
    this.lastChatArgs = null;
  }

  getName() {
    return "envmock";
  }

  async chat(args) {
    this.lastChatArgs = args;
    return {
      reply: "رد من مزود البيئة",
      extracted: {},
      isComplete: false,
      usage: this.usage,
    };
  }
}

function sharedRegistryStub({ chain, reply }) {
  return {
    selectProviderChain: vi.fn().mockResolvedValue(chain),
    generateReplyWithProviders: vi.fn().mockResolvedValue(reply),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearProviders();
  resetLLMProviders();
  setFallbackChain(["envmock"]);
  resetMockDb();
});

afterEach(() => {
  clearProviders();
  resetLLMProviders();
});

describe("channel path on the shared provider pool", () => {
  it("serves a trigger question from the shared pool with the tenantId and purpose chat-fast", async () => {
    const stub = sharedRegistryStub({
      chain: [{ id: "p1", name: "provider-1", purpose: "chat-fast" }],
      reply: {
        reply: "رد من المزود المشترك",
        extracted: { location: "التجمع" },
        quickReplies: [],
        state: null,
        isComplete: false,
        cannotAnswer: false,
      },
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const inputState = { step: "location", data: { propertyType: "شقة" } };
    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: inputState,
      template,
      history: [{ role: "user", content: "مرحبا" }],
      tenantId: "tenant-1",
    });

    expect(result.source).toBe("llm");
    expect(result.reply).toBe("رد من المزود المشترك");
    expect(result.extracted).toEqual({ location: "التجمع" });
    expect(result.isComplete).toBe(false);
    expect(result.state).toEqual(inputState);
    // The registry result does not surface the winning provider, and usage +
    // health events were already recorded inside the shared factory.
    expect(result.providerName).toBeNull();
    expect(result.usage).toBeNull();

    expect(stub.generateReplyWithProviders).toHaveBeenCalledTimes(1);
    const call = stub.generateReplyWithProviders.mock.calls[0][0];
    expect(call.tenantId).toBe("tenant-1");
    expect(call.purpose).toBe("chat-fast");
    expect(typeof call.checkRateLimit).toBe("function");
    // The system prompt travels separately: the registry prepends its own
    // system turn, and a system message inside `messages` would be demoted
    // to a user turn.
    expect(typeof call.args.systemPrompt).toBe("string");
    expect(call.args.systemPrompt.length).toBeGreaterThan(0);
    expect(call.args.messages.every((m) => m.role !== "system")).toBe(true);
    expect(call.args.messages).toEqual([
      { role: "user", content: "مرحبا" },
      { role: "user", content: TRIGGER_MESSAGE },
    ]);
  });

  it("falls back to the env bootstrap when the shared chain yields no reply", async () => {
    // null = chain non-empty but every provider failed or was rate-limited:
    // treated like an empty chain per the acquisition order.
    const stub = sharedRegistryStub({
      chain: [{ id: "p1", name: "provider-1" }],
      reply: null,
    });
    mockGetSharedProviderRegistry.mockReturnValue(stub);
    registerProvider("envmock", new EnvMockProvider({ total_tokens: 0 }));

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "tenant-1",
    });

    expect(stub.generateReplyWithProviders).toHaveBeenCalledTimes(1);
    expect(result.reply).toBe("رد من مزود البيئة");
    expect(result.providerName).toBe("envmock");
  });

  it("uses the env bootstrap provider when the shared chain is empty", async () => {
    const stub = sharedRegistryStub({ chain: [], reply: null });
    mockGetSharedProviderRegistry.mockReturnValue(stub);
    registerProvider("envmock", new EnvMockProvider({ total_tokens: 0 }));

    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: { step: "location", data: {} },
      template,
      history: [],
      tenantId: "tenant-1",
    });

    expect(result.source).toBe("llm");
    expect(result.reply).toBe("رد من مزود البيئة");
    expect(result.providerName).toBe("envmock");
    expect(stub.generateReplyWithProviders).not.toHaveBeenCalled();
  });

  it("returns the rule result when the shared chain and the env chain are both empty", async () => {
    const stub = sharedRegistryStub({ chain: [], reply: null });
    mockGetSharedProviderRegistry.mockReturnValue(stub);

    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: { step: "location", data: {} },
      template,
      history: [],
      tenantId: "tenant-1",
    });

    expect(result.source).toBe("rule");
    expect(stub.generateReplyWithProviders).not.toHaveBeenCalled();
  });

  it("keeps the rule result untouched when no tenantId and no env provider exist", async () => {
    // Rule-engine behaviour is unchanged without a tenantId: the pool is
    // never consulted.
    const result = await hybridProcess({
      message: TRIGGER_MESSAGE,
      state: { step: "location", data: {} },
      template,
      history: [],
    });

    expect(result.source).toBe("rule");
    expect(mockGetSharedProviderRegistry).not.toHaveBeenCalled();
  });

  it("records the env bootstrap usage once when the response carries camelCase totalTokens (the shape real providers emit)", async () => {
    mockGetSharedProviderRegistry.mockReturnValue(sharedRegistryStub({ chain: [], reply: null }));
    const envProvider = new EnvMockProvider({ totalTokens: 123 });
    registerProvider("envmock", envProvider);

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "tenant-5",
    });

    expect(recordLLMUsage).toHaveBeenCalledTimes(1);
    expect(recordLLMUsage).toHaveBeenCalledWith({
      tenantId: "tenant-5",
      tokens: 123,
      provider: "envmock",
    });
    // The env path keeps its original call shape: system prompt inline in
    // messages, maxTokens 500, temperature 0.4.
    expect(envProvider.lastChatArgs.maxTokens).toBe(500);
    expect(envProvider.lastChatArgs.temperature).toBe(0.4);
    expect(envProvider.lastChatArgs.messages[0].role).toBe("system");
    expect(result.reply).toBe("رد من مزود البيئة");
  });

  it("records the env bootstrap usage from the snake_case total_tokens shape too", async () => {
    // Lenient-read pin: the bootstrap path accepts both usage field shapes.
    mockGetSharedProviderRegistry.mockReturnValue(sharedRegistryStub({ chain: [], reply: null }));
    registerProvider("envmock", new EnvMockProvider({ total_tokens: 123 }));

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "tenant-7",
    });

    expect(recordLLMUsage).toHaveBeenCalledTimes(1);
    expect(recordLLMUsage).toHaveBeenCalledWith({
      tenantId: "tenant-7",
      tokens: 123,
      provider: "envmock",
    });
    expect(result.reply).toBe("رد من مزود البيئة");
  });

  it("accepts the reserved guardrail params without using them", async () => {
    mockGetSharedProviderRegistry.mockReturnValue(
      sharedRegistryStub({
        chain: [{ id: "p1", name: "provider-1" }],
        reply: { reply: "رد مشترك", extracted: {}, isComplete: false },
      }),
    );

    const result = await getLLMResponse({
      message: TRIGGER_MESSAGE,
      state: { step: "location" },
      template,
      history: [],
      tenantId: "tenant-6",
      companyName: "شركة الاختبار",
      industry: "real-estate",
    });

    expect(result.source).toBeUndefined();
    expect(result.reply).toBe("رد مشترك");
  });
});

describe("channel failover through the shared pool (Review Focus #2)", () => {
  const originalEncryptionKey = process.env.AI_PROVIDER_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.AI_PROVIDER_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterEach(() => {
    if (originalEncryptionKey === undefined) {
      delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    } else {
      process.env.AI_PROVIDER_ENCRYPTION_KEY = originalEncryptionKey;
    }
  });

  // Minimal in-memory ai_providers fake for the real registry: chain SELECTs,
  // recorder SELECT/UPDATE, nothing else.
  function makeFakeQuery(rows) {
    return vi.fn(async (sql, params) => {
      const s = String(sql || "").toLowerCase();
      if (s.startsWith("update ai_providers")) {
        const row = rows.find((r) => r.id === params[0]);
        if (!row) return { rows: [] };
        const setClause = s.slice(s.indexOf("set ") + 4, s.indexOf(" where"));
        const columns = setClause.split(",").map((part) => part.trim().split("=")[0].trim());
        const values = params.slice(1);
        columns.forEach((col, i) => {
          if (i < values.length) row[col] = values[i];
        });
        return { rows: [row] };
      }
      if (s.includes("where tenant_id = $1 and enabled = true")) {
        return { rows: rows.filter((r) => r.tenant_id === params[0] && r.enabled !== false) };
      }
      if (s.includes("tenant_id = '' and enabled = true")) {
        return { rows: rows.filter((r) => r.tenant_id === "" && r.enabled !== false) };
      }
      if (s.includes("where id = $1")) {
        return { rows: rows.filter((r) => r.id === params[0]) };
      }
      return { rows: [] };
    });
  }

  it("completes the turn from provider 2 when provider 1 fails, recording the failure for provider 1", async () => {
    const encryptedKey = encryptSecret("sk-test-channel-failover-key");
    const rows = [
      {
        id: "prov-a", tenant_id: "demo", name: "provider-a",
        base_url: "https://api.provider-a.com", model: "gpt-4o-mini",
        enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000,
        monthly_budget_usd: 0, api_key_encrypted: encryptedKey,
        preset: "custom", purpose: "chat-fast", status: "healthy",
        last_error: null, consecutive_failures: 0, last_checked_at: null, cooldown_until: null,
      },
      {
        id: "prov-b", tenant_id: "demo", name: "provider-b",
        base_url: "https://api.provider-b.com", model: "gpt-4o-mini",
        enabled: true, priority: 20, rate_limit_rpm: 60, rate_limit_tpm: 100000,
        monthly_budget_usd: 0, api_key_encrypted: encryptedKey,
        preset: "custom", purpose: "chat-fast", status: "healthy",
        last_error: null, consecutive_failures: 0, last_checked_at: null, cooldown_until: null,
      },
    ];
    const recordEvent = vi.fn().mockResolvedValue(null);
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes("api.provider-a.com")) return { ok: false, status: 500 };
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"reply":"من المزود التاني على القناة","isComplete":false}' } }],
        }),
      };
    });
    const registry = createProviderRegistry({
      query: makeFakeQuery(rows),
      validateBaseUrl: async () => true,
      fetchImpl,
      recordEvent,
    });
    mockGetSharedProviderRegistry.mockReturnValue(registry);

    const result = await handleChannelMessage({
      tenantId: "demo",
      channel: "telegram",
      externalUserId: "failover-user",
      message: TRIGGER_MESSAGE,
    });

    // The turn completes via the healthy provider — no user-visible error.
    expect(result.skipped).toBe(false);
    expect(result.reply).toBe("من المزود التاني على القناة");

    // Failover really happened: provider A was attempted first, provider B second.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toContain("api.provider-a.com");
    expect(fetchImpl.mock.calls[1][0]).toContain("api.provider-b.com");

    // recordProviderFailure ran for provider 1. It is a closure-internal
    // function of the registry factory, so it is pinned through its observable
    // traces: the suspect flip + sanitized error on the row, and the
    // provider_failure event through the registry's event sink.
    expect(rows.find((r) => r.id === "prov-a").status).toBe("suspect");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("HTTP 500");
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "provider_failure",
        providerId: "prov-a",
        tenantId: "demo",
        detail: "HTTP 500",
      }),
    );
  });
});