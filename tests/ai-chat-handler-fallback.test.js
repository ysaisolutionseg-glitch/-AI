import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockIsOriginAllowed, mockIsTenantOriginAllowedForClient, mockGenerateReply, mockGenerateReplyWithProviders, mockGetSharedProviderRegistry } = vi.hoisted(() => ({
  mockIsOriginAllowed: vi.fn((origin) => {
    const allowed = ["http://localhost:3000", "https://platform.example.com", "https://app.example.com"];
    return allowed.includes(origin);
  }),
  mockIsTenantOriginAllowedForClient: vi.fn().mockResolvedValue(false),
  mockGenerateReply: vi.fn().mockResolvedValue({
    reply: "mock adapter reply",
    quickReplies: ["opt1", "opt2"],
    state: { step: "name", data: {}, extractedData: {} },
    extracted: { name: "John" },
    isComplete: false,
  }),
  mockGenerateReplyWithProviders: vi.fn().mockResolvedValue(null),
  mockGetSharedProviderRegistry: vi.fn(),
}));

// Mock the database module
vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => false), // No database configured
}));

// Mock the shared provider registry accessor (api/chat.js consumes this
// singleton; tests swap the instance per case).
vi.mock("../lib/ai/shared-registry.js", () => ({
  getSharedProviderRegistry: mockGetSharedProviderRegistry,
}));

// Mock createAiAdapter
vi.mock("../lib/ai/index.js", () => ({
  createAiAdapter: vi.fn(() => ({
    generateReply: mockGenerateReply,
  })),
}));

// Mock other dependencies
vi.mock("../lib/conversation/system-prompt.js", () => ({
  buildSystemPrompt: vi.fn(() => "test system prompt"),
}));

vi.mock("../lib/prompt-guard.js", () => ({
  evaluatePrompt: vi.fn(() => ({ blocked: false })),
  INJECTION_REPLY: "Blocked",
}));

vi.mock("../lib/tenant.js", () => ({
  getTenantConfig: vi.fn(),
  getTenantConfigCached: vi.fn(),
  getTenantByClientId: vi.fn(),
  getTenantById: vi.fn(),
  getTenantBySlug: vi.fn(),
}));

vi.mock("../lib/templates/index.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getTemplate: vi.fn(() => ({})) };
});

// Keep the real module (memory-store seeds tenants through it); only the
// fallback tenant id is overridden.
vi.mock("../lib/tenant-defaults.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, DEFAULT_TENANT_ID: "default-tenant" };
});

vi.mock("../lib/knowledge/answer.js", () => ({
  KNOWLEDGE_TOOL: { function: { name: "search_knowledge" } },
  executeKnowledgeTool: vi.fn(),
  maybeAnswerKnowledge: vi.fn().mockResolvedValue(null),
}));

vi.mock("../lib/knowledge/service.js", () => ({
  countKnowledgeFilesForTenant: vi.fn().mockResolvedValue(0),
  // The guardrail context injection (Task 9) searches the tenant's knowledge
  // before the provider call; these fixtures have no files, so the block is
  // empty and the prompt carries its "no context" marker.
  searchKnowledge: vi.fn().mockResolvedValue({ results: [], files: [], matched: false }),
}));

vi.mock("../lib/monitoring.js", () => ({
  logError: vi.fn(),
}));

// Mock security module
vi.mock("../lib/security.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isOriginAllowed: mockIsOriginAllowed,
    isOriginAllowedAsync: vi.fn(async (origin) => {
      const allowed = ["http://localhost:3000", "https://platform.example.com", "https://app.example.com"];
      if (!origin) return true;
      if (allowed.includes(origin)) return true;
      return false;
    }),
    isTenantOriginAllowedForClient: mockIsTenantOriginAllowedForClient,
  };
});

import { chatHandler } from "../api/chat.js";
import { createAiAdapter } from "../lib/ai/index.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { encryptSecret } from "../lib/ai/provider-secrets.js";
import { getTenantConfig, getTenantConfigCached, getTenantByClientId, getTenantById, getTenantBySlug } from "../lib/tenant.js";
import { resetMemoryStore } from "../lib/memory-store.js";

describe("chatHandler fallback to createAiAdapter", () => {
  let mockReq;
  let mockRes;
  let mockJson;
  let mockStatus;

  beforeEach(() => {
    vi.clearAllMocks();
    // Default: the shared registry yields no providers, so the handler falls
    // back to createAiAdapter. The failover test below swaps in a real one.
    mockGetSharedProviderRegistry.mockReturnValue({
      generateReplyWithProviders: mockGenerateReplyWithProviders,
    });
    // The handler now persists web sessions in the in-memory store; each test
    // must start from a clean store so a session created by an earlier test
    // cannot override the request state this file asserts on.
    resetMemoryStore();
    mockJson = vi.fn();
    mockStatus = vi.fn(() => ({ json: mockJson }));
    mockReq = {
      body: {
        message: "hello",
        state: { step: "intro", data: {}, extractedData: {} },
        clientId: "test-client",
      },
      headers: {
        origin: "https://platform.example.com",
      },
    };
    mockRes = {
      json: mockJson,
      status: mockStatus,
    };

    // Mock resolver functions for test-client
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
    getTenantByClientId.mockResolvedValue(testTenant);
    getTenantById.mockResolvedValue(testTenant);
    getTenantBySlug.mockResolvedValue(testTenant);
    
    // Mock tenant config for test-client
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back to createAiAdapter().generateReply when no providers configured", async () => {
    await chatHandler(mockReq, mockRes);

    // Verify createAiAdapter was called
    expect(createAiAdapter).toHaveBeenCalled();

    // Verify generateReply was called on the adapter
    expect(mockGenerateReply).toHaveBeenCalled();

    // Verify the response matches the adapter's response (leadId is the
    // additive field keyed chats use to skip duplicate lead submissions).
    expect(mockJson).toHaveBeenCalledWith({
      reply: "mock adapter reply",
      quickReplies: ["opt1", "opt2"],
      state: { step: "name", data: {}, extractedData: {} },
      extracted: { name: "John" },
      isComplete: false,
      leadId: null,
    });
  });

  it("falls back to createAiAdapter().generateReply when all providers fail", async () => {
    // This test would need a registry that returns null after trying providers
    // For now we test the no-providers case which returns null immediately
    await chatHandler(mockReq, mockRes);

    expect(createAiAdapter).toHaveBeenCalled();
    expect(mockGenerateReply).toHaveBeenCalled();
  });

  it("passes correct args to createAiAdapter().generateReply", async () => {
    await chatHandler(mockReq, mockRes);

    // Check that generateReply was called with the expected arguments
    expect(mockGenerateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "hello",
        quickReply: undefined,
        state: { step: "intro", data: {}, extractedData: {} },
        systemPrompt: "test system prompt",
        tenantConfig: expect.objectContaining({ tenantId: "test-client" }),
        template: {},
        tools: undefined,
        executeTool: undefined,
      })
    );
  });
});

describe("chatHandler provider failover through the shared registry (Review Focus #2)", () => {
  const originalEncryptionKey = process.env.AI_PROVIDER_ENCRYPTION_KEY;
  let mockReq;
  let mockJson;
  let mockRes;

  beforeEach(() => {
    vi.clearAllMocks();
    resetMemoryStore();
    process.env.AI_PROVIDER_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    mockJson = vi.fn();
    mockReq = {
      body: {
        message: "hello",
        state: { step: "intro", data: {}, extractedData: {} },
        clientId: "test-client",
      },
      headers: {
        origin: "https://platform.example.com",
      },
    };
    mockRes = { json: mockJson, status: vi.fn(() => ({ json: mockJson })) };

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
    getTenantByClientId.mockResolvedValue(testTenant);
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("completes the turn from provider 2 when provider 1 returns HTTP 500, and the flip is recorded as an event", async () => {
    const encryptedKey = encryptSecret("sk-test-failover-key");
    const rows = [
      {
        id: "prov-a", tenant_id: "test-client", name: "provider-a",
        base_url: "https://api.provider-a.com", model: "gpt-4o-mini",
        enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000,
        monthly_budget_usd: 0, api_key_encrypted: encryptedKey,
        preset: "custom", purpose: "chat-fast", status: "healthy",
        last_error: null, consecutive_failures: 0, last_checked_at: null, cooldown_until: null,
      },
      {
        id: "prov-b", tenant_id: "test-client", name: "provider-b",
        base_url: "https://api.provider-b.com", model: "gpt-4o-mini",
        enabled: true, priority: 20, rate_limit_rpm: 60, rate_limit_tpm: 100000,
        monthly_budget_usd: 0, api_key_encrypted: encryptedKey,
        preset: "custom", purpose: "chat-fast", status: "healthy",
        last_error: null, consecutive_failures: 0, last_checked_at: null, cooldown_until: null,
      },
    ];
    const recordEvent = vi.fn().mockResolvedValue(null);
    const requestBodies = [];
    const fetchImpl = vi.fn(async (url, init) => {
      requestBodies.push(JSON.parse(init.body));
      if (url.includes("api.provider-a.com")) return { ok: false, status: 500 };
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"reply":"من المزود التاني","isComplete":false}' } }],
        }),
      };
    });
    const healthRegistry = createProviderRegistry({
      query: makeFakeQuery(rows),
      validateBaseUrl: async () => true,
      fetchImpl,
      recordEvent,
    });
    mockGetSharedProviderRegistry.mockReturnValue(healthRegistry);

    await chatHandler(mockReq, mockRes);

    // Review Focus #2: the turn still completes via the healthy provider —
    // no user-visible error, no default-adapter fallback.
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({ reply: "من المزود التاني" }),
    );
    expect(createAiAdapter).not.toHaveBeenCalled();

    // The flip is visible: provider A recorded suspect + provider_failure,
    // provider B recorded success. Exactly one event for the whole turn.
    expect(rows.find((r) => r.id === "prov-a").status).toBe("suspect");
    expect(rows.find((r) => r.id === "prov-a").last_error).toBe("HTTP 500");
    expect(rows.find((r) => r.id === "prov-b").status).toBe("healthy");
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "provider_failure", providerId: "prov-a", tenantId: "test-client", detail: "HTTP 500" }),
    );

    // Task 9 prompt swap: the provider path runs the guardrail prompt — the
    // company identity + strict rules + the injected tenant context (empty
    // here: the test tenant has no knowledge files, so the prompt says so) —
    // never the old buildSystemPrompt output.
    const systemMessage = requestBodies[1].messages[0];
    expect(systemMessage.role).toBe("system");
    expect(systemMessage.content).toContain("المساعد الرسمي لشركة");
    expect(systemMessage.content).toContain("Test Client");
    expect(systemMessage.content).toContain("مفيش أي سياق متاح");
  });
});