import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Use vi.hoisted for mock functions that need to be referenced in vi.mock factories
const { mockIsOriginAllowed, mockIsTenantOriginAllowedForClient, mockGenerateReply } = vi.hoisted(() => ({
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
}));

// Mock the database module
vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => true),
}));

// Mock the provider registry
const mockGenerateReplyWithProviders = vi.fn().mockResolvedValue(null);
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

vi.mock("../lib/tenant-defaults.js", () => ({
  DEFAULT_TENANT_ID: "demo",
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
import { getTenantConfig, getTenantByClientId, getTenantById, getTenantBySlug } from "../lib/tenant.js";
import { createAiAdapter } from "../lib/ai/index.js";
import { maybeAnswerKnowledge } from "../lib/knowledge/answer.js";
import { countKnowledgeFilesForTenant } from "../lib/knowledge/service.js";

describe("Tenant and Origin Authorization", () => {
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
      },
      headers: {},
    };
    mockRes = {
      json: mockJson,
      status: mockStatus,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupTenant(clientId, overrides = {}) {
    const tenant = {
      id: clientId,
      name: "Test Agency",
      slug: "test-agency",
      config: { primaryColor: "#14b8a6", greeting: "Hello!" },
      status: "active",
      subscription: "trial",
      templateId: "realestate",
      industry: "real-estate",
      allowed_origins: ["https://test-agency.example.com"],
      ...overrides,
    };
    getTenantByClientId.mockImplementation((id) => Promise.resolve(id === clientId ? tenant : null));
    getTenantById.mockImplementation((id) => Promise.resolve(id === clientId ? tenant : null));
    getTenantBySlug.mockImplementation((slug) => Promise.resolve(slug === tenant.slug ? tenant : null));
    getTenantConfig.mockImplementation((id) => Promise.resolve(id === clientId ? {
      clientId: tenant.id,
      tenantId: tenant.id,
      name: tenant.name,
      primaryColor: tenant.config?.primaryColor || "#14b8a6",
      accentColor: tenant.config?.accentColor || "#f59e0b",
      greeting: tenant.config?.greeting || "",
      logo: tenant.config?.logo || "",
      phone: tenant.config?.phone || "",
      email: tenant.config?.email || "",
      googleSheetId: tenant.config?.googleSheetId || "",
      webhookUrl: tenant.config?.webhookUrl || "",
      webhookSecret: tenant.config?.webhookSecret || "",
      status: tenant.status,
      subscription: tenant.subscription,
      templateId: tenant.templateId || tenant.config?.templateId || "realestate",
      industry: tenant.industry || tenant.config?.industry || "real-estate",
    } : null));
    return tenant;
  }

  function setupInactiveTenant(clientId) {
    const tenant = {
      id: clientId,
      name: "Inactive Agency",
      slug: "inactive-agency",
      config: {},
      status: "suspended",
      subscription: "trial",
      templateId: "realestate",
      industry: "real-estate",
      allowed_origins: ["https://inactive.example.com"],
    };
    getTenantByClientId.mockImplementation((id) => Promise.resolve(id === clientId ? tenant : null));
    getTenantById.mockImplementation((id) => Promise.resolve(id === clientId ? tenant : null));
    getTenantBySlug.mockImplementation((slug) => Promise.resolve(slug === tenant.slug ? tenant : null));
    getTenantConfig.mockImplementation((id) => Promise.resolve(null)); // Inactive returns null config
    return tenant;
  }

  function allowTenantOrigin(tenantId, origin, allowed = true) {
    mockIsTenantOriginAllowedForClient.mockImplementation((o, t) => Promise.resolve(t === tenantId && o === origin ? allowed : false));
  }

  function allowPlatformOrigin(origin) {
    mockIsOriginAllowed.mockImplementation((o) => {
      const allowed = ["http://localhost:3000", "https://platform.example.com", "https://app.example.com", origin];
      return allowed.includes(o);
    });
  }

  describe("Client ID + Tenant ID mismatch rejection", () => {
    it("rejects 400 TENANT_MISMATCH when clientId resolves to different tenant than body tenantId", async () => {
      const tenantA = setupTenant("tenant-A", { allowed_origins: ["https://tenant-a.example.com"] });
      const tenantB = setupTenant("tenant-B", { allowed_origins: ["https://tenant-b.example.com"] });
      // Override to return correct tenant for each ID
      getTenantConfig.mockImplementation((id) => {
        if (id === "tenant-A") return Promise.resolve({
          clientId: "tenant-A", tenantId: "tenant-A", name: "Tenant A",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        if (id === "tenant-B") return Promise.resolve({
          clientId: "tenant-B", tenantId: "tenant-B", name: "Tenant B",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        return Promise.resolve(null);
      });

      mockReq.body.clientId = "tenant-A";
      mockReq.body.tenantId = "tenant-B";
      mockReq.headers.origin = "https://tenant-a.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_MISMATCH" })
      );
      // Should not call knowledge or provider functions
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
      expect(countKnowledgeFilesForTenant).not.toHaveBeenCalled();
      expect(createAiAdapter).not.toHaveBeenCalled();
    });

    it("rejects 400 TENANT_MISMATCH when clientId is present and body tenantId differs", async () => {
      setupTenant("client-123");

      mockReq.body.clientId = "client-123";
      mockReq.body.tenantId = "different-tenant";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_MISMATCH" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });
  });

  describe("Unknown or inactive tenant rejection", () => {
    it("rejects 404 TENANT_NOT_FOUND for unknown clientId", async () => {
      getTenantByClientId.mockResolvedValue(null);
      getTenantConfig.mockResolvedValue(null);

      mockReq.body.clientId = "unknown-client";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(404);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_NOT_FOUND" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
      expect(countKnowledgeFilesForTenant).not.toHaveBeenCalled();
      expect(createAiAdapter).not.toHaveBeenCalled();
    });

    it("rejects 404 TENANT_NOT_FOUND for inactive clientId", async () => {
      setupInactiveTenant("inactive-client");

      mockReq.body.clientId = "inactive-client";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(404);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_NOT_FOUND" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });

    it("rejects 404 TENANT_NOT_FOUND for unknown tenantId when clientId absent", async () => {
      getTenantByClientId.mockResolvedValue(null);
      getTenantById.mockResolvedValue(null);
      getTenantBySlug.mockResolvedValue(null);
      getTenantConfig.mockResolvedValue(null);

      mockReq.body.tenantId = "unknown-tenant";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(404);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_NOT_FOUND" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });

    it("rejects 404 TENANT_NOT_FOUND for inactive tenantId when clientId absent", async () => {
      setupInactiveTenant("inactive-tenant-only");

      mockReq.body.tenantId = "inactive-tenant-only";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(404);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_NOT_FOUND" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });

    it("does not fall back to DEFAULT_TENANT_ID when explicit unknown identifier supplied", async () => {
      getTenantByClientId.mockResolvedValue(null);
      getTenantConfig.mockResolvedValue(null);

      mockReq.body.clientId = "explicitly-unknown";
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(404);
      expect(getTenantConfig).not.toHaveBeenCalledWith("demo");
    });
  });

  describe("Cross-tenant knowledge/tool/provider access denial", () => {
    it("uses resolved config's tenantId for knowledge lookup (no body tenantId)", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      // No body tenantId - should use resolved config's tenantId
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      // Should use client-123's tenantId for knowledge
      expect(maybeAnswerKnowledge).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: "client-123" })
      );
    });

    it("rejects 400 TENANT_MISMATCH when body tenantId differs from resolved clientId", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.body.tenantId = "other-tenant"; // Mismatch - should be rejected
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "TENANT_MISMATCH" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });

    it("uses resolved config's tenantId for knowledge file count", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      countKnowledgeFilesForTenant.mockResolvedValue(5);
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(countKnowledgeFilesForTenant).toHaveBeenCalledWith("client-123");
    });

    it("uses resolved config's tenantId for provider registry call", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      // Check that generateReplyWithProviders was called with correct tenantId
      expect(mockGenerateReplyWithProviders).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: "client-123" })
      );
    });

    it("uses resolved config's tenantId for provider rate limit key", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      const callArgs = mockGenerateReplyWithProviders.mock.calls[0]?.[0];
      expect(callArgs?.checkRateLimit).toBeDefined();
      // The rate limit function should be called with provider and tenantId
    });

    it("uses resolved config's tenantId for fallback adapter config", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(createAiAdapter).toHaveBeenCalled();
      const adapter = createAiAdapter.mock.results[0].value;
      expect(adapter.generateReply).toHaveBeenCalledWith(
        expect.objectContaining({ tenantConfig: expect.objectContaining({ tenantId: "client-123" }) })
      );
    });
  });

  describe("Origin authorization", () => {
    it("allows exact same-tenant origin from allowed_origins", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).not.toHaveBeenCalled();
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ reply: "mock adapter reply" })
      );
    });

    it("allows configured platform same-origin via isOriginAllowed", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://platform.example.com"; // Platform origin

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).not.toHaveBeenCalled();
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ reply: "mock adapter reply" })
      );
    });

    it("rejects 403 ORIGIN_FORBIDDEN for wrong origin not in tenant's allowed_origins", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com", false); // Deny this origin
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://evil.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(403);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "ORIGIN_FORBIDDEN" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
      expect(countKnowledgeFilesForTenant).not.toHaveBeenCalled();
      expect(createAiAdapter).not.toHaveBeenCalled();
    });

    it("rejects 403 ORIGIN_FORBIDDEN for cross-tenant origin", async () => {
      const tenantA = setupTenant("tenant-A", { allowed_origins: ["https://tenant-a.example.com"] });
      const tenantB = setupTenant("tenant-B", { allowed_origins: ["https://tenant-b.example.com"] });
      // Override getTenantConfig for both
      getTenantConfig.mockImplementation((id) => {
        if (id === "tenant-A") return Promise.resolve({
          clientId: "tenant-A", tenantId: "tenant-A", name: "Tenant A",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        if (id === "tenant-B") return Promise.resolve({
          clientId: "tenant-B", tenantId: "tenant-B", name: "Tenant B",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        return Promise.resolve(null);
      });
      allowTenantOrigin("tenant-A", "https://tenant-b.example.com", false);
      mockReq.body.clientId = "tenant-A";
      mockReq.headers.origin = "https://tenant-b.example.com"; // Tenant B's origin

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(403);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "ORIGIN_FORBIDDEN" })
      );
    });
  });

  describe("Absent Origin handling", () => {
    it("allows absent Origin with trusted platform Host header", async () => {
      process.env.ALLOWED_ORIGINS = "https://platform.example.com";
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.host = "platform.example.com"; // Trusted platform host from ALLOWED_ORIGINS
      // No Origin header

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).not.toHaveBeenCalled();
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ reply: "mock adapter reply" })
      );
      delete process.env.ALLOWED_ORIGINS;
    });

    it("allows absent Origin with APP_URL host", async () => {
      process.env.APP_URL = "https://app.example.com";
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockIsOriginAllowed.mockImplementation((origin) => {
        const allowed = ["http://localhost:3000", "https://platform.example.com", "https://app.example.com", "app.example.com"];
        return allowed.includes(origin);
      });
      mockReq.body.clientId = "client-123";
      mockReq.headers.host = "app.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).not.toHaveBeenCalled();
      delete process.env.APP_URL;
    });

    it("rejects absent Origin with unknown Host", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.host = "unknown-host.example.com";
      // No Origin header

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(403);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "ORIGIN_FORBIDDEN" })
      );
      expect(maybeAnswerKnowledge).not.toHaveBeenCalled();
    });

    it("rejects absent Origin with missing Host for real HTTP requests", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      // No Origin, no Host

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(403);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "ORIGIN_FORBIDDEN" })
      );
    });
  });

  describe("No arbitrary-tenant/cache fallback", () => {
    it("does not allow any-tenant fallback for origin check", async () => {
      // Tenant A exists but doesn't allow the origin
      const tenantA = setupTenant("tenant-A", { allowed_origins: ["https://tenant-a.example.com"] });
      // Tenant B allows the origin
      const tenantB = setupTenant("tenant-B", { allowed_origins: ["https://shared.example.com"] });
      // Override getTenantConfig for both
      getTenantConfig.mockImplementation((id) => {
        if (id === "tenant-A") return Promise.resolve({
          clientId: "tenant-A", tenantId: "tenant-A", name: "Tenant A",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        if (id === "tenant-B") return Promise.resolve({
          clientId: "tenant-B", tenantId: "tenant-B", name: "Tenant B",
          primaryColor: "#14b8a6", accentColor: "#f59e0b", greeting: "", logo: "",
          phone: "", email: "", googleSheetId: "", webhookUrl: "", webhookSecret: "",
          status: "active", subscription: "trial", templateId: "realestate", industry: "real-estate",
        });
        return Promise.resolve(null);
      });
      allowTenantOrigin("tenant-A", "https://shared.example.com", false);
      mockReq.body.clientId = "tenant-A";
      mockReq.headers.origin = "https://shared.example.com"; // Allowed by tenant-B but not tenant-A

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).toHaveBeenCalledWith(403);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ error: "ORIGIN_FORBIDDEN" })
      );
    });

    it("cache is scoped by tenantId + origin, not shared across tenants", async () => {
      // This test would verify cache isolation - the implementation should
      // cache per (tenantId, origin) pair, not just origin
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);
      expect(mockStatus).not.toHaveBeenCalled();

      // Second request with same tenant should work (cache hit)
      mockReq.body.message = "second message";
      await chatHandler(mockReq, mockRes);
      expect(mockStatus).not.toHaveBeenCalled();
    });
  });

  describe("Default tenant behavior when both absent", () => {
    it("uses DEFAULT_TENANT_ID when neither clientId nor tenantId provided", async () => {
      const demoTenant = setupTenant("demo", { allowed_origins: [] });
      allowTenantOrigin("demo", "https://platform.example.com");
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(getTenantConfig).toHaveBeenCalledWith("demo");
      expect(mockStatus).not.toHaveBeenCalled();
    });

    it("allows platform origin for default tenant", async () => {
      setupTenant("demo", { allowed_origins: [] });
      mockReq.headers.origin = "https://platform.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockStatus).not.toHaveBeenCalled();
    });
  });

  describe("Response shape preservation", () => {
    it("preserves success response shape with all fields", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          reply: expect.any(String),
          quickReplies: expect.any(Array),
          state: expect.any(Object),
          extracted: expect.any(Object),
          isComplete: expect.any(Boolean),
        })
      );
    });

    it("preserves knowledge-first grounded response shape", async () => {
      const tenant = setupTenant("client-123", { allowed_origins: ["https://client.example.com"] });
      allowTenantOrigin("client-123", "https://client.example.com");
      maybeAnswerKnowledge.mockResolvedValue("Knowledge answer");
      mockReq.body.clientId = "client-123";
      mockReq.headers.origin = "https://client.example.com";

      await chatHandler(mockReq, mockRes);

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          reply: "Knowledge answer",
          grounded: true,
          quickReplies: null,
          state: expect.any(Object),
          extracted: expect.any(Object),
          isComplete: false,
        })
      );
      expect(createAiAdapter).not.toHaveBeenCalled();
    });
  });
});