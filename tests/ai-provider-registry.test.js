import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { encryptSecret, decryptSecret } from "../lib/ai/provider-secrets.js";

describe("provider-registry", () => {
  let mockQuery;
  let mockValidateBaseUrl;
  let mockFetchImpl;
  let registry;

  // Helper to create a properly encrypted key for tests
  const testKey = "sk-test-1234567890abcdef";
  let encryptedTestKey;

  beforeEach(async () => {
    vi.resetModules();
    // Set encryption key for tests
    process.env.AI_PROVIDER_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    encryptedTestKey = encryptSecret(testKey);

    mockQuery = vi.fn();
    mockValidateBaseUrl = vi.fn((url) => {
      try {
        const u = new URL(url);
        if (u.protocol !== "https:") return false;
        const hostname = u.hostname;
        if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") return false;
        if (hostname.startsWith("10.") || hostname.startsWith("192.168.") || hostname.match(/^172\.(1[6-9]|2[0-9]|3[0-1])\./)) return false;
        if (hostname.startsWith("169.254.")) return false;
        return true;
      } catch {
        return false;
      }
    });
    mockFetchImpl = vi.fn();

    registry = createProviderRegistry({
      query: mockQuery,
      validateBaseUrl: mockValidateBaseUrl,
      fetchImpl: mockFetchImpl,
    });
  });

  afterEach(() => {
    delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    vi.restoreAllMocks();
  });

  describe("create", () => {
    it("creates a new provider with encrypted apiKey and model", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // No existing
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: testKey,
        model: "gpt-4o-mini",
        enabled: true,
        priority: 10,
        rateLimitRpm: 60,
        rateLimitTpm: 100000,
        monthlyBudgetUsd: 100,
      });

      expect(provider).toMatchObject({
        id: "prov-1",
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        model: "gpt-4o-mini",
        enabled: true,
        priority: 10,
        rateLimitRpm: 60,
        rateLimitTpm: 100000,
        monthlyBudgetUsd: 100,
      });
      expect(provider.apiKey).toBeUndefined(); // Never returned
      expect(mockQuery).toHaveBeenCalledTimes(2);
      const insertCall = mockQuery.mock.calls[1];
      expect(insertCall[0]).toContain("INSERT INTO ai_providers");
      // apiKey should be encrypted in the insert (6th param, index 5, after model)
      const encryptedParam = insertCall[1][5];
      expect(typeof encryptedParam).toBe("string");
      expect(encryptedParam.length).toBeGreaterThan(0);
      // Should be valid base64
      expect(() => Buffer.from(encryptedParam, "base64")).not.toThrow();
      // Should decrypt to original key
      expect(decryptSecret(encryptedParam)).toBe(testKey);
      // model should be in the insert params
      expect(insertCall[1]).toContain("gpt-4o-mini");
    });

    it("rejects duplicate provider name for same tenant", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "existing" }] }); // Existing found

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: testKey,
        model: "gpt-4o-mini",
      })).rejects.toThrow("Provider 'openai' already exists for this tenant");
    });

    it("rejects invalid baseUrl (SSRF protection)", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "local",
        baseUrl: "http://localhost:11434", // HTTP + localhost
        apiKey: testKey,
        model: "test-model",
      })).rejects.toThrow("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "local2",
        baseUrl: "https://10.0.0.1", // Private IP
        apiKey: testKey,
        model: "test-model",
      })).rejects.toThrow("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "local3",
        baseUrl: "https://192.168.1.1", // Private IP
        apiKey: testKey,
        model: "test-model",
      })).rejects.toThrow("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "local4",
        baseUrl: "https://169.254.169.254", // Link-local (AWS metadata)
        apiKey: testKey,
        model: "test-model",
      })).rejects.toThrow("Invalid baseUrl: must be HTTPS and not point to localhost/private IPs");
    });

    it("accepts valid HTTPS URLs", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "custom", base_url: "https://api.example.com", model: "custom-model", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.create({
        tenantId: "tenant-1",
        name: "custom",
        baseUrl: "https://api.example.com",
        apiKey: testKey,
        model: "custom-model",
      });

      expect(provider.baseUrl).toBe("https://api.example.com");
      expect(provider.model).toBe("custom-model");
    });

    it("requires apiKey", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: "",
        model: "gpt-4o-mini",
      })).rejects.toThrow("apiKey is required");
    });

    it("requires model", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await expect(registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: testKey,
        model: "",
      })).rejects.toThrow("model is required");
    });

    it("requires model on update when provided", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] });

      await expect(registry.update("prov-1", { model: "" })).rejects.toThrow("model cannot be empty");
    });

    it("uses default values for optional fields", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 100, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 0, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: testKey,
        model: "gpt-4o-mini", // model is required, no default
      });

      expect(provider.enabled).toBe(true);
      expect(provider.priority).toBe(100); // Default priority
      expect(provider.rateLimitRpm).toBe(60);
      expect(provider.rateLimitTpm).toBe(100000);
      expect(provider.monthlyBudgetUsd).toBe(0);
      expect(provider.model).toBe("gpt-4o-mini");
    });
  });

  describe("generateReplyWithProviders — rate limit handling", () => {
    // Helper to create a mock provider row (mirror from ai-provider-chat.test.js)
    const makeRow = (overrides = {}) => ({
      id: "prov-1",
      tenant_id: "tenant-1",
      name: "openai",
      base_url: "https://api.openai.com",
      model: "gpt-4o-mini",
      enabled: true,
      priority: 10,
      rate_limit_rpm: 60,
      rate_limit_tpm: 100000,
      monthly_budget_usd: 100,
      api_key_encrypted: encryptedTestKey,
      created_at: new Date(),
      updated_at: new Date(),
      ...overrides,
    });

    it("continues to next provider when current provider is rate limited", async () => {
      // Provider A is rate limited, Provider B succeeds
      const providerA = makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com" });
      const providerB = makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com" });
      mockQuery.mockResolvedValueOnce({ rows: [providerA, providerB] });
      mockQuery.mockResolvedValueOnce({ rows: [] });

      let callOrder = [];
      mockFetchImpl.mockImplementation(async (url) => {
        callOrder.push(url);
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{"reply": "from provider B"}' } }] }) };
      });

      const checkRateLimit = vi.fn()
        .mockResolvedValueOnce({ allowed: false, reason: "rate_limit_exceeded" }) // Provider A rate limited
        .mockResolvedValueOnce({ allowed: true }); // Provider B allowed

      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit,
      });

      // Should skip rate-limited provider A and use provider B
      expect(result).not.toBeNull();
      expect(result.reply).toBe("from provider B");
      // Provider A was checked for rate limit but fetch not called
      // Provider B was called
      expect(callOrder).toHaveLength(1);
      expect(callOrder[0]).toContain("api.provider-b.com");
      expect(checkRateLimit).toHaveBeenCalledTimes(2);
    });

    it("returns null when all providers are rate limited", async () => {
      const providerA = makeRow({ id: "prov-a", name: "provider-a" });
      const providerB = makeRow({ id: "prov-b", name: "provider-b" });
      mockQuery.mockResolvedValueOnce({ rows: [providerA, providerB] });
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const checkRateLimit = vi.fn().mockResolvedValue({ allowed: false, reason: "rate_limit_exceeded" });

      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit,
      });

      expect(result).toBeNull();
      expect(checkRateLimit).toHaveBeenCalledTimes(2);
      expect(mockFetchImpl).not.toHaveBeenCalled();
    });
  });

  describe("getChain — error logging", () => {
    it("logs sanitized error on database failure and returns empty chain", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockQuery.mockRejectedValueOnce(new Error("ECONNREFUSED: connection refused to db.internal:5432"));
      mockQuery.mockRejectedValueOnce(new Error("ECONNREFUSED: connection refused to db.internal:5432"));

      const chain = await registry.getChain({ tenantId: "tenant-1" });

      expect(chain).toEqual([]);
      expect(consoleSpy).toHaveBeenCalled();
      // Inspect ALL console.error arguments joined together
      const logged = consoleSpy.mock.calls.flat().join(" ");
      // Should log event name only, no sensitive details
      expect(logged).toContain("getChain");
      expect(logged).not.toContain("ECONNREFUSED");
      expect(logged).not.toContain("db.internal");
      expect(logged).not.toContain("5432");
      expect(logged).not.toContain("connection refused");
      consoleSpy.mockRestore();
    });
  });

  describe("list", () => {
    it("returns providers for a tenant ordered by priority then name", async () => {
      // Mock returns pre-sorted data (as the SQL ORDER BY would produce)
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "3", tenant_id: "tenant-1", name: "groq", base_url: "https://api.groq.com", model: "llama-3.1-70b-versatile", enabled: true, priority: 5, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
          { id: "2", tenant_id: "tenant-1", name: "anthropic", base_url: "https://api.anthropic.com", model: "claude-3-haiku", enabled: false, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
          { id: "1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const providers = await registry.list({ tenantId: "tenant-1" });

      expect(providers).toHaveLength(3);
      // Ordered by priority ASC, then name ASC
      expect(providers[0].name).toBe("groq"); // priority 5
      expect(providers[0].model).toBe("llama-3.1-70b-versatile");
      expect(providers[1].name).toBe("anthropic"); // priority 10, name "anthropic" < "openai"
      expect(providers[1].model).toBe("claude-3-haiku");
      expect(providers[2].name).toBe("openai");
      expect(providers[2].model).toBe("gpt-4o-mini");
      // apiKey never returned
      providers.forEach(p => expect(p.apiKey).toBeUndefined());
    });

    it("returns global providers when tenantId is empty string", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "1", tenant_id: "", name: "global-openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const providers = await registry.list({ tenantId: "" });

      expect(providers).toHaveLength(1);
      expect(providers[0].tenantId).toBe("");
      expect(providers[0].name).toBe("global-openai");
      expect(providers[0].model).toBe("gpt-4o-mini");
    });

    it("filters by enabled status", async () => {
      // When enabled=true, query should filter
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "1", tenant_id: "tenant-1", name: "enabled-one", base_url: "https://api.example.com", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const enabled = await registry.list({ tenantId: "tenant-1", enabled: true });
      expect(enabled).toHaveLength(1);
      expect(enabled[0].name).toBe("enabled-one");

      // When enabled=false
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "2", tenant_id: "tenant-1", name: "disabled-one", base_url: "https://api.example.com", enabled: false, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const disabled = await registry.list({ tenantId: "tenant-1", enabled: false });
      expect(disabled).toHaveLength(1);
      expect(disabled[0].name).toBe("disabled-one");
    });

    it("returns empty array when no providers", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const providers = await registry.list({ tenantId: "tenant-1" });
      expect(providers).toEqual([]);
    });
  });

  describe("update", () => {
    it("updates provider fields except apiKey", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] }); // EXISTS check
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o", enabled: false, priority: 20, rate_limit_rpm: 120, rate_limit_tpm: 200000, monthly_budget_usd: 200, created_at: new Date(), updated_at: new Date() }] }); // UPDATE return

      const provider = await registry.update("prov-1", {
        enabled: false,
        priority: 20,
        rateLimitRpm: 120,
        rateLimitTpm: 200000,
        monthlyBudgetUsd: 200,
        model: "gpt-4o",
      });

      expect(provider.enabled).toBe(false);
      expect(provider.priority).toBe(20);
      expect(provider.rateLimitRpm).toBe(120);
      expect(provider.rateLimitTpm).toBe(200000);
      expect(provider.monthlyBudgetUsd).toBe(200);
      expect(provider.model).toBe("gpt-4o");
    });

    it("updates apiKey when provided (re-encrypts)", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] });
      const newKey = "sk-new-key-abcdef123456";
      const encryptedNewKey = encryptSecret(newKey);
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.update("prov-1", {
        apiKey: newKey,
      });

      expect(provider.id).toBe("prov-1");
      // Verify the update query was called with encrypted key
      const updateCall = mockQuery.mock.calls[1];
      expect(updateCall[0]).toContain("UPDATE ai_providers");
      // Find the encrypted key in params (should be the api_key_encrypted param)
      const encryptedParam = updateCall[1].find(p => typeof p === "string" && p.length > 20 && p !== "prov-1" && !p.includes("2026"));
      expect(encryptedParam).toBeDefined();
      expect(decryptSecret(encryptedParam)).toBe(newKey);
    });

    it("updates model when provided", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.update("prov-1", {
        model: "gpt-4o",
      });

      expect(provider.model).toBe("gpt-4o");
      const updateCall = mockQuery.mock.calls[1];
      expect(updateCall[0]).toContain("UPDATE ai_providers");
      expect(updateCall[1]).toContain("gpt-4o");
    });

    it("rejects update to non-existent provider", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // Not found

      await expect(registry.update("non-existent", { enabled: false })).rejects.toThrow("Provider not found");
    });

    it("rejects baseUrl change to invalid URL", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] });

      await expect(registry.update("prov-1", { baseUrl: "http://localhost:11434" })).rejects.toThrow("Invalid baseUrl");
    });

    it("does not allow changing tenantId or name", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai" }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", enabled: true, priority: 5, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] });

      // Should ignore tenantId and name in update payload
      const provider = await registry.update("prov-1", {
        tenantId: "tenant-2", // Should be ignored
        name: "anthropic", // Should be ignored
        priority: 5,
      });

      expect(provider.tenantId).toBe("tenant-1");
      expect(provider.name).toBe("openai");
      expect(provider.priority).toBe(5);
    });
  });

  describe("setEnabled", () => {
    it("enables a provider", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.setEnabled("prov-1", true);
      expect(provider.enabled).toBe(true);
    });

    it("disables a provider", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", enabled: false, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] });

      const provider = await registry.setEnabled("prov-1", false);
      expect(provider.enabled).toBe(false);
    });

    it("rejects for non-existent provider", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await expect(registry.setEnabled("non-existent", true)).rejects.toThrow("Provider not found");
    });
  });

  describe("getChain", () => {
    it("returns enabled tenant providers ordered by priority, then global providers", async () => {
      // Tenant providers (only enabled ones returned by SQL)
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "1", tenant_id: "tenant-1", name: "tenant-groq", base_url: "https://api.groq.com", model: "llama-3.1-70b-versatile", enabled: true, priority: 5, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      // Global providers (only enabled ones returned by SQL)
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "4", tenant_id: "", name: "global-openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 5, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
          { id: "3", tenant_id: "", name: "global-anthropic", base_url: "https://api.anthropic.com", model: "claude-3-haiku", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const chain = await registry.getChain({ tenantId: "tenant-1" });

      expect(chain).toHaveLength(3);
      // Tenant enabled first (priority 5)
      expect(chain[0].name).toBe("tenant-groq");
      expect(chain[0].model).toBe("llama-3.1-70b-versatile");
      expect(chain[0].tenantId).toBe("tenant-1");
      // Global enabled ordered by priority
      expect(chain[1].name).toBe("global-openai"); // priority 5
      expect(chain[1].model).toBe("gpt-4o-mini");
      expect(chain[1].tenantId).toBe("");
      expect(chain[2].name).toBe("global-anthropic"); // priority 10
      expect(chain[2].model).toBe("claude-3-haiku");
      expect(chain[2].tenantId).toBe("");
      // All providers in chain are enabled
      chain.forEach(p => expect(p.enabled).toBe(true));
    });

    it("returns only global providers when tenant has none", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // No tenant providers
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "1", tenant_id: "", name: "global-openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });

      const chain = await registry.getChain({ tenantId: "tenant-1" });
      expect(chain).toHaveLength(1);
      expect(chain[0].tenantId).toBe("");
      expect(chain[0].model).toBe("gpt-4o-mini");
    });

    it("decrypts apiKey for each provider in chain", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockQuery.mockResolvedValueOnce({ rows: [] });

      const chain = await registry.getChain({ tenantId: "tenant-1" });
      expect(chain[0].apiKey).toBe(testKey);
      expect(chain[0].model).toBe("gpt-4o-mini");
    });
  });

  describe("testConnection", () => {
    it("returns success for valid connection", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockFetchImpl.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [{ id: "model-1" }] }),
      });

      const result = await registry.testConnection("prov-1");

      expect(result).toMatchObject({
        success: true,
        providerId: "prov-1",
        latencyMs: expect.any(Number),
      });
      expect(mockFetchImpl).toHaveBeenCalledWith(
        "https://api.openai.com/v1/models",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({
            Authorization: `Bearer ${testKey}`,
          }),
        })
      );
    });

    it("returns failure for HTTP error", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockFetchImpl.mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      });

      const result = await registry.testConnection("prov-1");
      expect(result).toMatchObject({
        success: false,
        providerId: "prov-1",
        error: "Connection failed",
      });
      // Regression: upstream status/statusText must not leak.
      expect(result.error).not.toContain("401");
      expect(result.error).not.toContain("Unauthorized");
      expect(result.error).not.toContain("statusText");
    });

    it("returns failure for network error with sanitized message", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockFetchImpl.mockRejectedValueOnce(new Error("ENOTFOUND: getaddrinfo ENOTFOUND api.openai.com"));

      const result = await registry.testConnection("prov-1");
      expect(result).toMatchObject({
        success: false,
        providerId: "prov-1",
        error: "Connection failed",
      });
      // Regression test: error should NOT leak raw network details
      expect(result.error).not.toContain("ENOTFOUND");
      expect(result.error).not.toContain("getaddrinfo");
      expect(result.error).not.toContain("api.openai.com");
    });

    it("returns failure for network error with generic message for various error types", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockFetchImpl.mockRejectedValueOnce(new Error("ECONNREFUSED: Connection refused to 10.0.0.1:443"));

      const result = await registry.testConnection("prov-1");
      expect(result.error).toBe("Connection failed");
      expect(result.error).not.toContain("ECONNREFUSED");
      expect(result.error).not.toContain("10.0.0.1");
    });

    it("rejects for non-existent provider", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      await expect(registry.testConnection("non-existent")).rejects.toThrow("Provider not found");
    });

    it("rejects for disabled provider", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: false, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      await expect(registry.testConnection("prov-1")).rejects.toThrow("Provider is disabled");
    });

    it("uses /v1/models endpoint by default for OpenAI-compatible", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [
          { id: "prov-1", tenant_id: "tenant-1", name: "custom", base_url: "https://api.custom.com", model: "custom-model", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() },
        ],
      });
      mockFetchImpl.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

      await registry.testConnection("prov-1");
      expect(mockFetchImpl).toHaveBeenCalledWith(
        "https://api.custom.com/v1/models",
        expect.any(Object)
      );
    });
  });

  describe("key preservation", () => {
    it("create -> getChain preserves and decrypts apiKey", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // No existing for create
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, created_at: new Date(), updated_at: new Date() }] }); // Create return
      mockQuery.mockResolvedValueOnce({ rows: [{ id: "prov-1", tenant_id: "tenant-1", name: "openai", base_url: "https://api.openai.com", model: "gpt-4o-mini", enabled: true, priority: 10, rate_limit_rpm: 60, rate_limit_tpm: 100000, monthly_budget_usd: 100, api_key_encrypted: encryptedTestKey, created_at: new Date(), updated_at: new Date() }] }); // getChain tenant
      mockQuery.mockResolvedValueOnce({ rows: [] }); // getChain global

      await registry.create({
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: testKey,
        model: "gpt-4o-mini",
      });

      const chain = await registry.getChain({ tenantId: "tenant-1" });
      expect(chain[0].apiKey).toBe(testKey);
      expect(chain[0].model).toBe("gpt-4o-mini");
    });
  });
});