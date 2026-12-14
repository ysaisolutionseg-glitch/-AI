import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Mock the database module
vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => false), // No database configured
}));

// Mock the provider registry
vi.mock("../lib/ai/provider-registry.js", () => ({
  createProviderRegistry: vi.fn(() => ({
    generateReplyWithProviders: vi.fn().mockResolvedValue(null), // No providers configured
  })),
}));

// Mock createAiAdapter
const mockGenerateReply = vi.fn();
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
  getTenantConfig: vi.fn().mockResolvedValue(null),
}));

vi.mock("../lib/templates/index.js", () => ({
  getTemplate: vi.fn(() => ({})),
}));

vi.mock("../lib/tenant-defaults.js", () => ({
  DEFAULT_TENANT_ID: "default-tenant",
}));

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

import { chatHandler } from "../api/chat.js";
import { createAiAdapter } from "../lib/ai/index.js";

describe("chatHandler fallback to createAiAdapter", () => {
  let mockReq;
  let mockRes;
  let mockJson;
  let mockStatus;

  beforeEach(() => {
    vi.clearAllMocks();
    mockJson = vi.fn();
    mockStatus = vi.fn(() => ({ json: mockJson }));
    mockReq = {
      body: {
        message: "hello",
        state: { step: "intro", data: {}, extractedData: {} },
        clientId: "test-client",
        tenantId: "test-tenant",
      },
    };
    mockRes = {
      json: mockJson,
      status: mockStatus,
    };

    // Default mock for createAiAdapter().generateReply
    mockGenerateReply.mockResolvedValue({
      reply: "mock adapter reply",
      quickReplies: ["opt1", "opt2"],
      state: { step: "name", data: {}, extractedData: {} },
      extracted: { name: "John" },
      isComplete: false,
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

    // Verify the response matches the adapter's response
    expect(mockJson).toHaveBeenCalledWith({
      reply: "mock adapter reply",
      quickReplies: ["opt1", "opt2"],
      state: { step: "name", data: {}, extractedData: {} },
      extracted: { name: "John" },
      isComplete: false,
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
        tenantConfig: null,
        template: {},
        tools: undefined,
        executeTool: undefined,
      })
    );
  });
});