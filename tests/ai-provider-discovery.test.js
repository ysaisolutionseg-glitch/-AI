// Task 5 — Add-model flow: presets list, model discovery, batch create.
//
// HTTP-level tests (same mocking pattern as tests/ai-providers-api.test.js):
// the database and the SSRF guard/safe fetch are mocked, so no network call
// ever leaves the process. The safe fetch mock is the ONLY outbound path the
// discovery handler can use.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => true),
}));

// Mock the safe fetch to a controllable implementation (the discovery
// handler's only outbound path).
const { mockFetchImpl } = vi.hoisted(() => ({
  mockFetchImpl: vi.fn(),
}));

// Mock validatePublicUrl with the same contract as the real guard: HTTPS
// only, and hostnames that are loopback/private are blocked (so the SSRF
// pins below exercise the real rejection paths).
const validatePublicUrlMock = vi.hoisted(() => ({
  validatePublicUrl: vi.fn(async (url) => {
    let parsed;
    try {
      parsed = new URL(String(url || ""));
    } catch {
      throw new Error("Invalid URL");
    }
    if (parsed.protocol !== "https:") {
      throw new Error("URL must use HTTPS");
    }
    const host = parsed.hostname.toLowerCase();
    const blockedHosts = ["localhost", "localhost.localdomain", "0.0.0.0", "::1", "[::1]", "127.0.0.1"];
    if (blockedHosts.includes(host)) {
      throw new Error("Hostname is blocked");
    }
    const privateV4 = /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (privateV4) {
      throw new Error("URL resolves to private or reserved address");
    }
    return { ok: true };
  }),
}));

vi.mock("../lib/url-safety.js", () => ({
  createSafeFetch: () => mockFetchImpl,
  validatePublicUrl: validatePublicUrlMock.validatePublicUrl,
}));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { query } from "../lib/database.js";
import { encryptSecret, decryptSecret } from "../lib/ai/provider-secrets.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;
// Real fetch for the test HTTP client, so mocking globalThis.fetch in
// discovery tests does not break the client's own request to the server.
const realFetch = globalThis.fetch.bind(globalThis);
const TEST_KEY = "sk-discover-test-abcdef123456";
const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let stored = [];

// Fake ai_providers table: enough SQL surface for registry.create (the batch
// handler's only database path) — duplicate check + INSERT.
function resetStore() {
  stored = [];
  query.mockImplementation(async (sql, params) => {
    const s = String(sql || "");
    const lower = s.toLowerCase().trim();

    // INSERT ... RETURNING
    if (lower.startsWith("insert into ai_providers")) {
      const [id, tenantId, name, baseUrlVal, model, apiKeyEncrypted, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, preset, purpose, createdAt, updatedAt] = params;
      const row = {
        id, tenant_id: tenantId, name, base_url: baseUrlVal, model,
        api_key_encrypted: apiKeyEncrypted, enabled, priority,
        rate_limit_rpm: rateLimitRpm, rate_limit_tpm: rateLimitTpm,
        monthly_budget_usd: monthlyBudgetUsd,
        preset, purpose,
        status: "healthy", last_error: null, consecutive_failures: 0,
        last_checked_at: null, cooldown_until: null,
        created_at: createdAt, updated_at: updatedAt,
      };
      stored.push(row);
      return { rows: [row] };
    }

    // SELECT ... WHERE tenant_id = $1 AND name = $2 (duplicate check)
    if (lower.includes("where tenant_id = $1 and name = $2")) {
      const [tenantId, name] = params;
      const rows = stored.filter((r) => r.tenant_id === tenantId && r.name === name);
      return { rows };
    }

    return { rows: [] };
  });
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const response = await realFetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

beforeAll(async () => {
  process.env.AI_PROVIDER_ENCRYPTION_KEY = ENCRYPTION_KEY;
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
});

beforeEach(() => {
  resetStore();
  mockFetchImpl.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seedProvider(overrides = {}) {
  const row = {
    id: "prov-seed-1",
    tenant_id: "tenant-1",
    name: "openai",
    base_url: "https://api.openai.com",
    model: "gpt-4o-mini",
    api_key_encrypted: encryptSecret(TEST_KEY),
    enabled: true,
    priority: 10,
    rate_limit_rpm: 60,
    rate_limit_tpm: 100000,
    monthly_budget_usd: 100,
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
  };
  stored.push(row);
  return row;
}

describe("401 unauthenticated", () => {
  it("GET /api/ai-providers/presets requires admin", async () => {
    const { response } = await request("/api/ai-providers/presets", { auth: false });
    expect(response.status).toBe(401);
  });

  it("POST /api/ai-providers/discover requires admin", async () => {
    const { response } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
      auth: false,
    });
    expect(response.status).toBe(401);
  });

  it("POST /api/ai-providers/batch requires admin", async () => {
    const { response } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nvidia", apiKey: TEST_KEY, name: "x", models: ["m"] },
      auth: false,
    });
    expect(response.status).toBe(401);
  });
});

describe("GET /api/ai-providers/presets — preset list shape", () => {
  it("returns the five presets with requiresBaseUrl only on custom", async () => {
    const { response, json } = await request("/api/ai-providers/presets");
    expect(response.status).toBe(200);
    expect(Array.isArray(json.presets)).toBe(true);
    expect(json.presets.map((p) => p.id)).toEqual(["nvidia", "deepseek", "google", "openai", "custom"]);
    for (const preset of json.presets) {
      expect(preset).toHaveProperty("baseUrl");
      expect(preset).toHaveProperty("apiPrefix");
      expect(preset).toHaveProperty("defaults");
      expect(preset.defaults).toMatchObject({ rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0 });
      expect(typeof preset.requiresBaseUrl).toBe("boolean");
    }
    expect(json.presets.find((p) => p.id === "custom").requiresBaseUrl).toBe(true);
    for (const preset of json.presets.filter((p) => p.id !== "custom")) {
      expect(preset.requiresBaseUrl).toBe(false);
    }
    expect(json.presets.find((p) => p.id === "nvidia").baseUrl).toBe("https://integrate.api.nvidia.com");
    expect(json.presets.find((p) => p.id === "google").apiPrefix).toBe("/v1beta/openai");
  });
});

describe("POST /api/ai-providers/discover — model discovery", () => {
  it("returns deduped sorted model ids from the preset's /models endpoint without ever echoing the key", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: "zeta-model" },
          { id: "alpha-model" },
          { id: "zeta-model" }, // duplicate — must collapse
          { id: "mid-model" },
        ],
      }),
    });

    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(200);
    expect(json.models).toEqual([{ id: "alpha-model" }, { id: "mid-model" }, { id: "zeta-model" }]);
    // The key went ONLY in the Authorization header of the provider's own URL.
    expect(mockFetchImpl).toHaveBeenCalledTimes(1);
    expect(mockFetchImpl).toHaveBeenCalledWith(
      "https://integrate.api.nvidia.com/v1/models",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: `Bearer ${TEST_KEY}` }),
      }),
    );
    expect(String(mockFetchImpl.mock.calls[0][0])).not.toContain(TEST_KEY);
    // The key never appears in the response body.
    expect(JSON.stringify(json)).not.toContain(TEST_KEY);
    // Discovery never persists a provider. (The audit middleware may record
    // the action itself, with the key redacted — that is not a provider row.)
    expect(stored).toHaveLength(0);
    const providerWrites = query.mock.calls.filter((call) => /ai_providers/i.test(String(call[0])));
    expect(providerWrites).toHaveLength(0);
  });

  it("builds the models URL through the preset's versioned prefix (google)", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "gemini-2.0-flash" }] }),
    });
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "google", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(200);
    expect(json.models).toEqual([{ id: "gemini-2.0-flash" }]);
    expect(mockFetchImpl).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/openai/models",
      expect.any(Object),
    );
  });

  it("returns 400 DISCOVERY_FAILED for an upstream HTTP error without leaking the upstream body", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      json: async () => ({ error: { message: "invalid api key sk-secret-upstream-detail" } }),
    });
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("DISCOVERY_FAILED");
    const text = JSON.stringify(json);
    expect(text).not.toContain("sk-secret-upstream-detail");
    expect(text).not.toContain(TEST_KEY);
    expect(text).not.toContain("Unauthorized");
  });

  it("returns 400 DISCOVERY_FAILED for a non-JSON upstream body", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Unexpected token < in JSON");
      },
    });
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("DISCOVERY_FAILED");
    expect(JSON.stringify(json)).not.toContain("Unexpected token");
  });

  it("returns 400 DISCOVERY_FAILED for network errors with no internal details", async () => {
    mockFetchImpl.mockRejectedValueOnce(new Error("ENOTFOUND getaddrinfo ENOTFOUND integrate.api.nvidia.com"));
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("DISCOVERY_FAILED");
    const text = JSON.stringify(json);
    expect(text).not.toContain("ENOTFOUND");
    expect(text).not.toContain("getaddrinfo");
  });

  it("returns 400 DISCOVERY_FAILED for an unexpected upstream shape", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ surprise: "not a model list" }),
    });
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("DISCOVERY_FAILED");
  });

  it("returns 400 VALIDATION_FAILED when the preset is missing or unknown", async () => {
    const missing = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { apiKey: TEST_KEY },
    });
    expect(missing.response.status).toBe(400);
    expect(missing.json.error.code).toBe("VALIDATION_FAILED");

    const unknown = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nope", apiKey: TEST_KEY },
    });
    expect(unknown.response.status).toBe(400);
    expect(unknown.json.error.code).toBe("VALIDATION_FAILED");
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });

  it("returns 400 VALIDATION_FAILED when the apiKey is missing", async () => {
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "nvidia" },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });

  it("returns 400 VALIDATION_FAILED for custom without a baseUrl", async () => {
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "custom", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an http:// custom baseUrl (SSRF) with 400", async () => {
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "custom", baseUrl: "http://api.example.com", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a private-range custom baseUrl (SSRF) with 400", async () => {
    for (const url of ["https://localhost:11434", "https://127.0.0.1:8080", "https://192.168.1.10"]) {
      const { response, json } = await request("/api/ai-providers/discover", {
        method: "POST",
        body: { preset: "custom", baseUrl: url, apiKey: TEST_KEY },
      });
      expect(response.status, url).toBe(400);
      expect(json.error.code, url).toBe("VALIDATION_FAILED");
    }
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });

  it("discovers against a validated custom baseUrl", async () => {
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "local-ish" }] }),
    });
    const { response, json } = await request("/api/ai-providers/discover", {
      method: "POST",
      body: { preset: "custom", baseUrl: "https://gateway.example.com/v1", apiKey: TEST_KEY },
    });
    expect(response.status).toBe(200);
    expect(json.models).toEqual([{ id: "local-ish" }]);
    // The custom /v1 suffix is normalized away, then the /v1 prefix re-added.
    expect(mockFetchImpl).toHaveBeenCalledWith("https://gateway.example.com/v1/models", expect.any(Object));
  });
});

describe("POST /api/ai-providers/batch — batch create", () => {
  it("accepts a request carrying ONLY { tenantId, preset, apiKey, name, models } (acceptance criterion 3)", async () => {
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "nvidia",
        apiKey: TEST_KEY,
        name: "nvidia-pool",
        models: ["meta-llama/Llama-3.1-8B-Instruct", "qwen/qwen3-235b-a22b"],
      },
    });
    expect(response.status).toBe(201);
    expect(json.providers).toHaveLength(2);
    expect(json.failed).toEqual([]);

    // Selection order → priorities 100/101; purpose heuristic per model.
    expect(json.providers[0]).toMatchObject({
      name: "nvidia-pool - meta-llama/Llama-3.1-8B-Instruct",
      model: "meta-llama/Llama-3.1-8B-Instruct",
      priority: 100,
      preset: "nvidia",
      purpose: "chat-fast",
      baseUrl: "https://integrate.api.nvidia.com",
      rateLimitRpm: 60,
      rateLimitTpm: 100000,
      monthlyBudgetUsd: 0,
      status: "healthy",
    });
    expect(json.providers[1]).toMatchObject({
      name: "nvidia-pool - qwen/qwen3-235b-a22b",
      priority: 101,
      purpose: "chat-strong",
    });

    // Masked responses + stored rows encrypted, key never echoed.
    for (const provider of json.providers) {
      expect(provider.apiKey).toBeUndefined();
      expect(provider.api_key_encrypted).toBeUndefined();
    }
    expect(JSON.stringify(json)).not.toContain(TEST_KEY);
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row.api_key_encrypted).not.toContain(TEST_KEY);
      expect(decryptSecret(row.api_key_encrypted)).toBe(TEST_KEY);
    }
  });

  it("accepts { id, purpose? } objects and honours the per-model purpose override", async () => {
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "openai",
        apiKey: TEST_KEY,
        name: "openai-pool",
        models: [
          { id: "gpt-4o" },
          { id: "gpt-4o-mini", purpose: "chat-strong" }, // override beats the fast hint
        ],
      },
    });
    expect(response.status).toBe(201);
    expect(json.providers[0]).toMatchObject({ purpose: "chat-strong" }); // gpt-4o → strong hint
    expect(json.providers[1]).toMatchObject({ purpose: "chat-strong" }); // explicit override
  });

  it("reports a duplicate resulting name as a failed entry (409 when nothing is created)", async () => {
    seedProvider({ name: "pool - m-dup" });
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "nvidia",
        apiKey: TEST_KEY,
        name: "pool",
        models: ["m-dup"],
      },
    });
    expect(response.status).toBe(409);
    expect(json.failed).toEqual([{ model: "m-dup", error: "PROVIDER_NAME_TAKEN" }]);
    expect(json.providers).toEqual([]);
  });

  it("creates the non-duplicates and reports the failed entry with 201 (partial success)", async () => {
    seedProvider({ name: "pool - m-dup" });
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "nvidia",
        apiKey: TEST_KEY,
        name: "pool",
        models: ["m-fresh", "m-dup"],
      },
    });
    expect(response.status).toBe(201);
    expect(json.providers).toHaveLength(1);
    expect(json.providers[0]).toMatchObject({ name: "pool - m-fresh", priority: 100 });
    expect(json.failed).toEqual([{ model: "m-dup", error: "PROVIDER_NAME_TAKEN" }]);
  });

  it("returns 400 INVALID_BASE_URL entries when the custom baseUrl fails SSRF validation", async () => {
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "custom",
        baseUrl: "http://localhost:11434",
        apiKey: TEST_KEY,
        name: "local",
        models: ["m-1"],
      },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("INVALID_BASE_URL");
    expect(json.failed).toEqual([{ model: "m-1", error: "INVALID_BASE_URL" }]);
    expect(json.providers).toEqual([]);
    expect(stored).toHaveLength(0);
  });

  it("returns 400 for an empty or missing models array", async () => {
    const empty = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nvidia", apiKey: TEST_KEY, name: "x", models: [] },
    });
    expect(empty.response.status).toBe(400);
    expect(empty.json.error.code).toBe("VALIDATION_FAILED");

    const missing = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nvidia", apiKey: TEST_KEY, name: "x" },
    });
    expect(missing.response.status).toBe(400);
    expect(missing.json.error.code).toBe("VALIDATION_FAILED");
    expect(stored).toHaveLength(0);
  });

  it("returns 400 when required fields are missing", async () => {
    const noKey = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nvidia", name: "x", models: ["m"] },
    });
    expect(noKey.response.status).toBe(400);
    expect(noKey.json.error.code).toBe("VALIDATION_FAILED");

    const noName = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nvidia", apiKey: TEST_KEY, models: ["m"] },
    });
    expect(noName.response.status).toBe(400);

    const unknownPreset = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "nope", apiKey: TEST_KEY, name: "x", models: ["m"] },
    });
    expect(unknownPreset.response.status).toBe(400);
    expect(unknownPreset.json.error.code).toBe("VALIDATION_FAILED");

    const customNoBase = await request("/api/ai-providers/batch", {
      method: "POST",
      body: { tenantId: "tenant-1", preset: "custom", apiKey: TEST_KEY, name: "x", models: ["m"] },
    });
    expect(customNoBase.response.status).toBe(400);
    expect(customNoBase.json.error.code).toBe("VALIDATION_FAILED");
    expect(stored).toHaveLength(0);
  });

  it("returns 400 for malformed model entries", async () => {
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "nvidia",
        apiKey: TEST_KEY,
        name: "x",
        models: [{ id: "" }],
      },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");

    const badPurpose = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "nvidia",
        apiKey: TEST_KEY,
        name: "x",
        models: [{ id: "m", purpose: "smart" }],
      },
    });
    expect(badPurpose.response.status).toBe(400);
    expect(badPurpose.json.error.code).toBe("VALIDATION_FAILED");
  });
});