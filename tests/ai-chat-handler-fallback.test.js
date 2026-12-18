import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockIsOriginAllowed, mockIsTenantOriginAllowedForClient, mockGenerateReply, mockGenerateReplyWithProviders } = vi.hoisted(() => ({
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
}));

// Mock the database module
vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => false), // No database configured
}));

// Mock the provider registry
vi.mock("../lib/ai/provider-registry.js", () => ({
  createProviderRegistry: vi.fn(() => ({
    generateReplyWithProviders: mockGenerateReplyWithProviders,
  })),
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
  getTenantByClientId: vi.fn(),
  getTenantById: vi.fn(),
  getTenantBySlug: vi.fn(),
}));

vi.mock("../lib/templates/index.js", () => ({
  getTemplate: vi.fn(() => ({})),
}));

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
}));

vi.mock("../lib/monitoring.js", () => ({
  logError: vi.fn(),
}));

vi.mock("../api/ai-providers.js", () => ({
  validateBaseUrl: vi.fn(() => true),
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
import { getTenantConfig, getTenantByClientId, getTenantById, getTenantBySlug } from "../lib/tenant.js";
import { resetMemoryStore } from "../lib/memory-store.js";

describe("chatHandler fallback to createAiAdapter", () => {
  let mockReq;
  let mockRes;
  let mockJson;
  let mockStatus;

  beforeEach(() => {
    vi.clearAllMocks();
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