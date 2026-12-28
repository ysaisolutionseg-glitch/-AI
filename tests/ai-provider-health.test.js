// Task 4 — provider health tracking, failover, purpose routing and probes.
//
// Registry-level tests: fake query (in-memory ai_providers rows), fake fetch
// and a recordEvent spy. No network, no database, no db-service import.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  createProviderRegistry,
  PROVIDER_COOLDOWN_MS,
  PROVIDER_TIMEOUT_MS,
  sanitizeProviderError,
} from "../lib/ai/provider-registry.js";
import { encryptSecret } from "../lib/ai/provider-secrets.js";

const TEST_KEY = "sk-test-1234567890abcdef";
const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("provider-registry health (Task 4)", () => {
  let encryptedTestKey;
  let mockQuery;
  let mockFetchImpl;
  let recordEvent;
  let factoryOnUsage;
  let registry;
  // In-memory ai_providers rows the fake query operates on.
  let rows;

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
    preset: "custom",
    purpose: "chat-fast",
    status: "healthy",
    last_error: null,
    consecutive_failures: 0,
    last_checked_at: null,
    cooldown_until: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  });

  // Fake query dispatcher over `rows`, mirroring the SQL the registry emits:
  // chain SELECTs (tenant/global), recorder/probe SELECT ... WHERE id = $1,
  // listUnhealthy SELECT ... status IN ('down','suspect'), and UPDATEs whose
  // SET clause is applied to the stored row column by column.
  function fakeQuery(sql, params) {
    const s = String(sql || "").toLowerCase();
    if (s.startsWith("update ai_providers")) {
      const id = params[0];
      const row = rows.find((r) => r.id === id);
      if (!row) return { rows: [] };
      const setClause = s.slice(s.indexOf("set ") + 4, s.indexOf(" where"));
      const columns = setClause.split(",").map((part) => part.trim().split("=")[0].trim());
      const values = params.slice(1);
      columns.forEach((col, i) => {
        if (i < values.length) row[col] = values[i];
      });
      return { rows: [row] };
    }
    if (s.includes("status in ('down', 'suspect')")) {
      return { rows: rows.filter((r) => (r.status === "down" || r.status === "suspect") && r.enabled !== false) };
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
  }

  beforeEach(async () => {
    vi.resetModules();
    process.env.AI_PROVIDER_ENCRYPTION_KEY = ENCRYPTION_KEY;
    encryptedTestKey = encryptSecret(TEST_KEY);
    rows = [];
    mockQuery = vi.fn(fakeQuery);
    mockFetchImpl = vi.fn();
    recordEvent = vi.fn().mockResolvedValue(null);
    factoryOnUsage = vi.fn().mockResolvedValue(null);
    registry = createProviderRegistry({
      query: mockQuery,
      validateBaseUrl: async () => true,
      fetchImpl: mockFetchImpl,
      recordEvent,
      onUsage: factoryOnUsage,
    });
  });

  afterEach(() => {
    delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
    vi.restoreAllMocks();
  });

  describe("module contracts", () => {
    it("exports PROVIDER_COOLDOWN_MS as five minutes", () => {
      expect(PROVIDER_COOLDOWN_MS).toBe(5 * 60 * 1000);
    });

    it("keeps the registry dependency-injected (no db-service/cost-tracking/shared-registry imports)", () => {
      const src = readFileSync(new URL("../lib/ai/provider-registry.js", import.meta.url), "utf8");
      expect(src).not.toMatch(/from\s+["'][^"']*db-service/);
      expect(src).not.toMatch(/from\s+["'][^"']*cost-tracking/);
      expect(src).not.toMatch(/from\s+["'][^"']*shared-registry/);
    });
  });

  describe("sanitizeProviderError", () => {
    it("maps thrown (network) errors to Connection failed", () => {
      expect(sanitizeProviderError(new Error("getaddrinfo ENOTFOUND api.internal.example"))).toBe("Connection failed");
    });

    it("collapses whitespace", () => {
      expect(sanitizeProviderError("  upstream   errored\nagain  ")).toBe("upstream errored again");
    });

    it("strips key-like tokens", () => {
      expect(sanitizeProviderError("rejected sk-abc123def for account")).toBe("rejected for account");
      expect(sanitizeProviderError("bad api_key=xyz789 value")).toBe("bad value");
      expect(sanitizeProviderError("Bearer sk-live-1234 header rejected")).toBe("header rejected");
      expect(sanitizeProviderError("api key nope")).not.toMatch(/sk-/i);
    });

    it("truncates to 200 chars", () => {
      const out = sanitizeProviderError("x".repeat(500));
      expect(out.length).toBe(200);
    });

    it("keeps plain HTTP status text", () => {
      expect(sanitizeProviderError("HTTP 502")).toBe("HTTP 502");
    });
  });

  describe("recordProviderSuccess", () => {
    it("resets counters, clears last_error/cooldown and stamps last_checked_at (no event when already healthy)", async () => {
      rows.push(makeRow({ status: "healthy", consecutive_failures: 0 }));
      await registry.recordProviderSuccess("prov-1");
      const row = rows[0];
      expect(row.status).toBe("healthy");
      expect(row.consecutive_failures).toBe(0);
      expect(row.last_error).toBeNull();
      expect(row.cooldown_until).toBeNull();
      expect(typeof row.last_checked_at).toBe("string");
      expect(recordEvent).not.toHaveBeenCalled();
    });

    it("emits provider_restored when the previous status was suspect", async () => {
      rows.push(makeRow({ status: "suspect", consecutive_failures: 1, last_error: "HTTP 500" }));
      await registry.recordProviderSuccess("prov-1", { source: "probe" });
      const row = rows[0];
      expect(row.status).toBe("healthy");
      expect(row.consecutive_failures).toBe(0);
      expect(row.last_error).toBeNull();
      expect(row.cooldown_until).toBeNull();
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "provider_restored", providerId: "prov-1", providerName: "openai", model: "gpt-4o-mini" }),
      );
    });

    it("emits provider_restored when the previous status was down", async () => {
      rows.push(makeRow({ status: "down", consecutive_failures: 2, cooldown_until: "2026-01-01T00:05:00.000Z" }));
      await registry.recordProviderSuccess("prov-1");
      expect(rows[0].status).toBe("healthy");
      expect(rows[0].cooldown_until).toBeNull();
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent.mock.calls[0][0].eventType).toBe("provider_restored");
    });

    it("does nothing when the provider row is missing", async () => {
      await registry.recordProviderSuccess("nope");
      expect(recordEvent).not.toHaveBeenCalled();
    });

    it("swallows and logs a failing recordEvent sink", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      recordEvent.mockRejectedValue(new Error("insert failed"));
      rows.push(makeRow({ status: "suspect", consecutive_failures: 1 }));
      await expect(registry.recordProviderSuccess("prov-1")).resolves.toBeUndefined();
      expect(rows[0].status).toBe("healthy"); // the UPDATE still landed
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe("recordProviderFailure", () => {
    it("first failure marks suspect, stores the sanitized error and emits provider_failure", async () => {
      rows.push(makeRow({ status: "healthy", consecutive_failures: 0 }));
      await registry.recordProviderFailure("prov-1", { error: "HTTP 502" });
      const row = rows[0];
      expect(row.status).toBe("suspect");
      expect(row.consecutive_failures).toBe(1);
      expect(row.last_error).toBe("HTTP 502");
      expect(row.cooldown_until).toBeNull();
      expect(typeof row.last_checked_at).toBe("string");
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "provider_failure", providerId: "prov-1", detail: "HTTP 502" }),
      );
    });

    it("second consecutive failure marks down with a 5-minute cooldown and emits provider_failure + provider_down", async () => {
      rows.push(makeRow({ status: "suspect", consecutive_failures: 1, last_error: "HTTP 500" }));
      const now = new Date("2026-01-01T00:00:00.000Z");
      await registry.recordProviderFailure("prov-1", { error: "HTTP 503", now });
      const row = rows[0];
      expect(row.status).toBe("down");
      expect(row.consecutive_failures).toBe(2);
      expect(row.last_error).toBe("HTTP 503");
      expect(row.cooldown_until).toBe("2026-01-01T00:05:00.000Z");
      expect(row.last_checked_at).toBe("2026-01-01T00:00:00.000Z");
      const eventTypes = recordEvent.mock.calls.map((call) => call[0].eventType);
      expect(eventTypes).toEqual(["provider_failure", "provider_down"]);
    });

    it("accepts the clock as milliseconds", async () => {
      rows.push(makeRow({ status: "suspect", consecutive_failures: 1 }));
      await registry.recordProviderFailure("prov-1", { error: "HTTP 500", now: Date.parse("2026-01-01T00:00:00.000Z") });
      expect(rows[0].status).toBe("down");
      expect(rows[0].cooldown_until).toBe("2026-01-01T00:05:00.000Z");
    });

    it("a failure while already down refreshes the cooldown and emits only provider_failure", async () => {
      rows.push(makeRow({
        status: "down",
        consecutive_failures: 2,
        cooldown_until: "2026-01-01T00:05:00.000Z",
      }));
      await registry.recordProviderFailure("prov-1", {
        error: "HTTP 500",
        now: new Date("2026-02-01T12:00:00.000Z"),
      });
      const row = rows[0];
      expect(row.status).toBe("down");
      expect(row.consecutive_failures).toBe(3);
      expect(row.cooldown_until).toBe("2026-02-01T12:05:00.000Z");
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent.mock.calls[0][0].eventType).toBe("provider_failure");
    });

    it("never stores key material from the error text", async () => {
      rows.push(makeRow());
      await registry.recordProviderFailure("prov-1", {
        error: "upstream rejected api_key=sk-live-abcdef123456 for this tenant",
      });
      expect(rows[0].last_error).not.toContain("sk-live");
      expect(rows[0].last_error).not.toMatch(/api[_-]?key/i);
      const detail = recordEvent.mock.calls[0][0].detail;
      expect(detail).not.toContain("sk-live");
      expect(detail).not.toMatch(/api[_-]?key/i);
    });

    it("maps thrown network errors to Connection failed in row and event", async () => {
      rows.push(makeRow());
      await registry.recordProviderFailure("prov-1", {
        error: new Error("getaddrinfo ENOTFOUND api.private-internal.example"),
      });
      expect(rows[0].last_error).toBe("Connection failed");
      const detail = recordEvent.mock.calls[0][0].detail;
      expect(detail).toBe("Connection failed");
      expect(detail).not.toContain("ENOTFOUND");
      expect(detail).not.toContain("private-internal");
    });

    it("truncates the stored error to 200 chars", async () => {
      rows.push(makeRow());
      await registry.recordProviderFailure("prov-1", { error: "y".repeat(400) });
      expect(rows[0].last_error.length).toBe(200);
    });

    it("does nothing when the provider row is missing", async () => {
      await registry.recordProviderFailure("nope", { error: "HTTP 500" });
      expect(recordEvent).not.toHaveBeenCalled();
    });
  });

  describe("selectProviderChain", () => {
    function seedChain() {
      rows.push(
        makeRow({ id: "t-fast", name: "tenant-fast", tenant_id: "tenant-1", purpose: "chat-fast", priority: 10 }),
        makeRow({ id: "t-strong", name: "tenant-strong", tenant_id: "tenant-1", purpose: "chat-strong", priority: 5 }),
        makeRow({ id: "g-fast", name: "global-fast", tenant_id: "", purpose: "chat-fast", priority: 1 }),
        makeRow({ id: "g-strong", name: "global-strong", tenant_id: "", purpose: "chat-strong", priority: 1 }),
      );
    }

    it("orders purpose match first, then tenant-before-global, then priority, then name", async () => {
      seedChain();
      const chain = await registry.selectProviderChain({ tenantId: "tenant-1", purpose: "chat-fast" });
      expect(chain.map((p) => p.id)).toEqual(["t-fast", "g-fast", "t-strong", "g-strong"]);
    });

    it("breaks priority ties by name within a group", async () => {
      rows.push(
        makeRow({ id: "t-b", name: "zzz-fast", tenant_id: "tenant-1", priority: 10 }),
        makeRow({ id: "t-a", name: "aaa-fast", tenant_id: "tenant-1", priority: 10 }),
      );
      const chain = await registry.selectProviderChain({ tenantId: "tenant-1", purpose: "chat-fast" });
      expect(chain.map((p) => p.id)).toEqual(["t-a", "t-b"]);
    });

    it("drops a down provider inside its cooldown and includes it after expiry (injectable clock)", async () => {
      seedChain();
      rows.push(
        makeRow({
          id: "t-down",
          name: "tenant-down",
          tenant_id: "tenant-1",
          purpose: "chat-fast",
          priority: 1,
          status: "down",
          consecutive_failures: 2,
          cooldown_until: "2026-06-01T00:00:00.000Z",
        }),
      );

      const during = await registry.selectProviderChain({
        tenantId: "tenant-1",
        purpose: "chat-fast",
        now: new Date("2026-05-01T00:00:00.000Z"),
      });
      expect(during.map((p) => p.id)).not.toContain("t-down");

      const after = await registry.selectProviderChain({
        tenantId: "tenant-1",
        purpose: "chat-fast",
        now: Date.parse("2026-07-01T00:00:00.000Z"),
      });
      // Expired cooldown: included, and its priority 1 puts it first among tenant-fast rows.
      expect(after.map((p) => p.id)).toEqual(["t-down", "t-fast", "g-fast", "t-strong", "g-strong"]);
    });

    it("excludes disabled rows and keeps suspect providers", async () => {
      rows.push(
        makeRow({ id: "t-off", name: "off", tenant_id: "tenant-1", enabled: false }),
        makeRow({ id: "t-suspect", name: "suspect", tenant_id: "tenant-1", status: "suspect", priority: 20 }),
      );
      const chain = await registry.selectProviderChain({ tenantId: "tenant-1", purpose: "chat-fast" });
      expect(chain.map((p) => p.id)).toContain("t-suspect");
      expect(chain.map((p) => p.id)).not.toContain("t-off");
    });

    it("keeps decrypted apiKeys for the failover loop", async () => {
      rows.push(makeRow({ id: "t-fast", tenant_id: "tenant-1" }));
      const chain = await registry.selectProviderChain({ tenantId: "tenant-1" });
      expect(chain[0].apiKey).toBe(TEST_KEY);
    });

    it("defaults purpose to chat-fast", async () => {
      seedChain();
      const chain = await registry.selectProviderChain({ tenantId: "tenant-1" });
      expect(chain[0].id).toBe("t-fast");
    });
  });

  describe("generateReplyWithProviders — failover, usage hook, cannotAnswer", () => {
    function allowRateLimit() {
      return vi.fn().mockResolvedValue({ allowed: true });
    }

    function okResponse(content, usage) {
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ reply: content, isComplete: false, ...(usage ? { cannotAnswer: usage.cannotAnswer } : {}) }) } }],
          ...(usage ? { usage: { total_tokens: usage.totalTokens } } : {}),
        }),
      };
    }

    it("fails over from HTTP 500 to the next provider and records failure + success + usage", async () => {
      rows.push(
        makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
        makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
      );
      const urls = [];
      mockFetchImpl.mockImplementation(async (url) => {
        urls.push(url);
        if (url.includes("api.provider-a.com")) return { ok: false, status: 500 };
        return okResponse("من المزود التاني", { totalTokens: 42 });
      });

      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: allowRateLimit(),
      });

      expect(result).not.toBeNull();
      expect(result.reply).toBe("من المزود التاني");
      expect(result.cannotAnswer).toBe(false);
      expect(urls).toHaveLength(2);
      // Provider A: first failure -> suspect with sanitized status error.
      const rowA = rows.find((r) => r.id === "prov-a");
      expect(rowA.status).toBe("suspect");
      expect(rowA.consecutive_failures).toBe(1);
      expect(rowA.last_error).toBe("HTTP 500");
      // Provider B: success recorded.
      const rowB = rows.find((r) => r.id === "prov-b");
      expect(rowB.status).toBe("healthy");
      expect(rowB.consecutive_failures).toBe(0);
      expect(typeof rowB.last_checked_at).toBe("string");
      // Events: exactly the failure of provider A.
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "provider_failure", providerId: "prov-a", providerName: "provider-a", tenantId: "tenant-1", detail: "HTTP 500" }),
      );
      // Usage hook called once with the winning response's total_tokens.
      expect(factoryOnUsage).toHaveBeenCalledTimes(1);
      expect(factoryOnUsage).toHaveBeenCalledWith({
        tenantId: "tenant-1",
        providerId: "prov-b",
        providerName: "provider-b",
        model: "gpt-4o-mini",
        totalTokens: 42,
      });
    });

    it("carries a provider-grade request timeout on chat, tool-round and probe fetches", async () => {
      // LLM generation routinely outlasts the SSRF-safe fetch's 5s default;
      // provider calls must send their own (larger) timeoutMs.
      rows.push(
        makeRow({ id: "prov-t", name: "provider-t", base_url: "https://api.provider-t.com", priority: 10 }),
      );
      const seenOptions = [];
      mockFetchImpl.mockImplementation(async (url, options) => {
        seenOptions.push({ url, options });
        return okResponse("من المزود", { totalTokens: 7 });
      });

      await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello", tools: undefined, executeTool: undefined },
        checkRateLimit: allowRateLimit(),
      });
      const chatCalls = seenOptions.filter((c) => c.url.includes("/chat/completions"));
      expect(chatCalls.length).toBe(1);
      expect(chatCalls[0].options.timeoutMs).toBe(PROVIDER_TIMEOUT_MS);

      seenOptions.length = 0;
      await registry.probeProvider("prov-t");
      const probeCalls = seenOptions.filter((c) => c.url.includes("/chat/completions"));
      expect(probeCalls.length).toBe(1);
      expect(probeCalls[0].options.timeoutMs).toBe(PROVIDER_TIMEOUT_MS);
    });

    it("records Connection failed for a thrown network error and still fails over", async () => {
      rows.push(
        makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
        makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
      );
      mockFetchImpl
        .mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.5:443"))
        .mockResolvedValueOnce(okResponse("ok"));

      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: allowRateLimit(),
      });

      expect(result?.reply).toBe("ok");
      expect(recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "provider_failure", providerId: "prov-a", detail: "Connection failed" }),
      );
    });

    it("surfaces cannotAnswer from the model JSON", async () => {
      rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
      mockFetchImpl.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"reply":"معلش،السؤال ده مش موجود","cannotAnswer":true}' } }],
        }),
      });
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: allowRateLimit(),
      });
      expect(result.cannotAnswer).toBe(true);
    });

    it("does not call onUsage when usage.total_tokens is missing or zero", async () => {
      rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
      mockFetchImpl.mockResolvedValueOnce(okResponse("no usage field"));
      await registry.generateReplyWithProviders({ tenantId: "tenant-1", args: { message: "hi" }, checkRateLimit: allowRateLimit() });
      expect(factoryOnUsage).not.toHaveBeenCalled();

      mockFetchImpl.mockResolvedValueOnce(okResponse("zero tokens", { totalTokens: 0 }));
      await registry.generateReplyWithProviders({ tenantId: "tenant-1", args: { message: "hi" }, checkRateLimit: allowRateLimit() });
      expect(factoryOnUsage).not.toHaveBeenCalled();
    });

    it("per-call onUsage overrides the factory-level hook", async () => {
      rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
      mockFetchImpl.mockResolvedValue(okResponse("ok", { totalTokens: 7 }));
      const perCall = vi.fn().mockResolvedValue(null);
      await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hi" },
        checkRateLimit: allowRateLimit(),
        onUsage: perCall,
      });
      expect(perCall).toHaveBeenCalledTimes(1);
      expect(perCall).toHaveBeenCalledWith(expect.objectContaining({ totalTokens: 7 }));
      expect(factoryOnUsage).not.toHaveBeenCalled();
    });

    it("swallows a failing onUsage hook without breaking the reply", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com" }));
      mockFetchImpl.mockResolvedValueOnce(okResponse("ok", { totalTokens: 5 }));
      const failing = vi.fn().mockRejectedValue(new Error("usage sink down"));
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hi" },
        checkRateLimit: allowRateLimit(),
        onUsage: failing,
      });
      expect(result?.reply).toBe("ok");
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it("still returns the reply when the recordEvent and onUsage sinks throw", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      // suspect → the success path emits provider_restored through recordEvent.
      rows.push(makeRow({ id: "prov-a", base_url: "https://api.provider-a.com", status: "suspect", consecutive_failures: 1 }));
      mockFetchImpl.mockResolvedValueOnce(okResponse("ok", { totalTokens: 5 }));
      recordEvent.mockImplementation(() => {
        throw new Error("event sink down");
      });
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hi" },
        checkRateLimit: allowRateLimit(),
        onUsage: vi.fn(() => {
          throw new Error("usage sink down");
        }),
      });
      // The reply survives both throwing sinks...
      expect(result?.reply).toBe("ok");
      // ...and the success was still recorded (the provider recovered) before
      // the usage hook ran — ordering pinned: result first, bookkeeping last.
      expect(rows[0].status).toBe("healthy");
      expect(rows[0].consecutive_failures).toBe(0);
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it("returns null when every provider fails and records each failure", async () => {
      rows.push(
        makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
        makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
      );
      mockFetchImpl.mockResolvedValue({ ok: false, status: 500 });
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: allowRateLimit(),
      });
      expect(result).toBeNull();
      expect(recordEvent).toHaveBeenCalledTimes(2);
      expect(recordEvent.mock.calls.every((call) => call[0].eventType === "provider_failure")).toBe(true);
      expect(rows.every((r) => r.status === "suspect")).toBe(true);
    });

    it("skips rate-limited providers without recording failures", async () => {
      rows.push(
        makeRow({ id: "prov-a", name: "provider-a", base_url: "https://api.provider-a.com", priority: 10 }),
        makeRow({ id: "prov-b", name: "provider-b", base_url: "https://api.provider-b.com", priority: 20 }),
      );
      mockFetchImpl.mockImplementation(async () => okResponse("from b"));
      const limited = vi.fn()
        .mockResolvedValueOnce({ allowed: false, reason: "rate_limit_exceeded" })
        .mockResolvedValueOnce({ allowed: true });
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: limited,
      });
      expect(result?.reply).toBe("from b");
      expect(recordEvent).not.toHaveBeenCalled();
    });

    it("uses purpose to prefer matching providers", async () => {
      rows.push(
        makeRow({ id: "g-strong", name: "global-strong", tenant_id: "", purpose: "chat-strong", priority: 1, base_url: "https://api.global-strong.example.com" }),
        makeRow({ id: "t-fast", name: "tenant-fast", tenant_id: "tenant-1", purpose: "chat-fast", priority: 50, base_url: "https://api.tenant-fast.example.com" }),
      );
      mockFetchImpl.mockImplementation(async (url) => okResponse(url.includes("global-strong") ? "strong" : "fast"));
      const result = await registry.generateReplyWithProviders({
        tenantId: "tenant-1",
        args: { message: "hello" },
        checkRateLimit: allowRateLimit(),
        purpose: "chat-strong",
      });
      // The strong global provider is tried first even though its priority is worse.
      expect(result.reply).toBe("strong");
    });
  });

  describe("probeProvider", () => {
    it("pings /v1/chat/completions with max_tokens 1 and marks the provider healthy", async () => {
      rows.push(makeRow({ id: "prov-1", base_url: "https://api.x.com", model: "m" }));
      mockFetchImpl.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

      const result = await registry.probeProvider("prov-1");

      expect(result).toMatchObject({ success: true, providerId: "prov-1", latencyMs: expect.any(Number) });
      expect(mockFetchImpl).toHaveBeenCalledTimes(1);
      const [url, options] = mockFetchImpl.mock.calls[0];
      expect(url).toBe("https://api.x.com/v1/chat/completions");
      expect(options.method).toBe("POST");
      expect(options.headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
      expect(JSON.parse(options.body)).toEqual({
        model: "m",
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
      });
      const row = rows[0];
      expect(row.status).toBe("healthy");
      expect(row.consecutive_failures).toBe(0);
      expect(row.last_error).toBeNull();
      expect(row.cooldown_until).toBeNull();
    });

    it("emits provider_restored when a down provider passes the probe", async () => {
      rows.push(makeRow({ status: "down", consecutive_failures: 2, cooldown_until: "2026-01-01T00:05:00.000Z" }));
      mockFetchImpl.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
      const result = await registry.probeProvider("prov-1");
      expect(result.success).toBe(true);
      expect(rows[0].status).toBe("healthy");
      expect(recordEvent).toHaveBeenCalledTimes(1);
      expect(recordEvent.mock.calls[0][0].eventType).toBe("provider_restored");
    });

    it("records the failure on an HTTP error and returns success false", async () => {
      rows.push(makeRow());
      mockFetchImpl.mockResolvedValueOnce({ ok: false, status: 500 });
      const result = await registry.probeProvider("prov-1");
      expect(result.success).toBe(false);
      expect(result.error).toBe("Connection failed");
      const row = rows[0];
      expect(row.status).toBe("suspect");
      expect(row.consecutive_failures).toBe(1);
      expect(row.last_error).toBe("HTTP 500");
      expect(recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "provider_failure", providerId: "prov-1", detail: "HTTP 500" }),
      );
    });

    it("maps probe network errors to Connection failed", async () => {
      rows.push(makeRow());
      mockFetchImpl.mockRejectedValueOnce(new Error("socket hang up"));
      const result = await registry.probeProvider("prov-1");
      expect(result.success).toBe(false);
      expect(rows[0].last_error).toBe("Connection failed");
      expect(recordEvent.mock.calls[0][0].detail).toBe("Connection failed");
    });

    it("builds the probe URL from the preset (google uses /v1beta/openai)", async () => {
      rows.push(makeRow({ base_url: "https://generativelanguage.googleapis.com", preset: "google" }));
      mockFetchImpl.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
      await registry.probeProvider("prov-1");
      expect(mockFetchImpl.mock.calls[0][0]).toBe(
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      );
    });

    it("rejects for a missing or disabled provider", async () => {
      await expect(registry.probeProvider("nope")).rejects.toThrow("Provider not found");
      rows.push(makeRow({ enabled: false }));
      await expect(registry.probeProvider("prov-1")).rejects.toThrow("Provider is disabled");
    });
  });

  describe("listUnhealthy", () => {
    it("returns only enabled down/suspect rows without keys", async () => {
      rows.push(
        makeRow({ id: "r-down", status: "down", consecutive_failures: 2 }),
        makeRow({ id: "r-suspect", status: "suspect", consecutive_failures: 1 }),
        makeRow({ id: "r-healthy", status: "healthy" }),
        makeRow({ id: "r-disabled", status: "down", enabled: false }),
      );
      const unhealthy = await registry.listUnhealthy();
      expect(unhealthy.map((p) => p.id).sort()).toEqual(["r-down", "r-suspect"]);
      expect(unhealthy.every((p) => p.apiKey === undefined)).toBe(true);
      const sql = mockQuery.mock.calls.find((call) => String(call[0]).includes("status IN"))[0];
      expect(sql).toContain("enabled = true");
    });
  });
});