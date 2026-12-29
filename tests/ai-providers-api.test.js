import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => true),
}));

// Mock the safe fetch to use a controllable fetch for connection tests
const { mockFetchImpl } = vi.hoisted(() => ({
  mockFetchImpl: vi.fn(),
}));

// Mock validatePublicUrl to do basic validation (HTTPS required)
const validatePublicUrlMock = vi.hoisted(() => ({
  validatePublicUrl: vi.fn(async (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") {
        throw new Error("URL must use HTTPS");
      }
      return { ok: true };
    } catch (e) {
      throw new Error(e.message || "Invalid URL");
    }
  }),
}));

vi.mock("../lib/url-safety.js", () => ({
  createSafeFetch: () => mockFetchImpl,
  validatePublicUrl: validatePublicUrlMock.validatePublicUrl,
}));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { query } from "../lib/database.js";
import { createProviderRegistry } from "../lib/ai/provider-registry.js";
import { encryptSecret, decryptSecret } from "../lib/ai/provider-secrets.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;
// Real fetch for the test HTTP client, so mocking globalThis.fetch in
// connection tests does not break the client's own request to the server.
const realFetch = globalThis.fetch.bind(globalThis);
const MASK_KEY = "sk-test-1234567890abcdef";
const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const API_KEY_MASK = "********";

let stored = [];
let seededEvents = [];

function resetStore() {
  stored = [];
  seededEvents = [];
  query.mockImplementation(async (sql, params) => {
    const s = String(sql || "");
    const lower = s.toLowerCase().trim();

    // SELECT ... FROM llm_events (admin events endpoint via listLLMEvents)
    if (lower.includes("from llm_events")) {
      let rows = [...seededEvents];
      if (lower.includes("tenant_id is null or tenant_id = ''")) {
        // Global bucket: NULL and '' tenant rows (constant SQL, no param).
        rows = rows.filter((r) => r.tenant_id === null || r.tenant_id === "");
      } else if (lower.includes("tenant_id = $1")) {
        rows = rows.filter((r) => r.tenant_id === params[0]);
      }
      if (lower.includes("event_type = $")) {
        const typeParam = lower.includes("tenant_id = $1") ? params[1] : params[0];
        rows = rows.filter((r) => r.event_type === typeParam);
      }
      const limitParam = Number(params[params.length - 1]) || 50;
      return { rows: rows.slice(0, limitParam) };
    }

    // INSERT ... RETURNING
    if (lower.startsWith("insert into ai_providers")) {
      const [id, tenantId, name, baseUrlVal, model, apiKeyEncrypted, enabled, priority, rateLimitRpm, rateLimitTpm, monthlyBudgetUsd, preset, purpose, createdAt, updatedAt] = params;
      const row = {
        id, tenant_id: tenantId, name, base_url: baseUrlVal, model,
        api_key_encrypted: apiKeyEncrypted, enabled, priority,
        rate_limit_rpm: rateLimitRpm, rate_limit_tpm: rateLimitTpm,
        monthly_budget_usd: monthlyBudgetUsd,
        // Milestone-2 columns: preset/purpose are inserted; the health
        // columns take their DB defaults (migration v7).
        preset, purpose,
        status: "healthy", last_error: null, consecutive_failures: 0,
        last_checked_at: null, cooldown_until: null,
        created_at: createdAt, updated_at: updatedAt,
      };
      stored.push(row);
      return { rows: [row] };
    }

    // UPDATE ... RETURNING
    if (lower.startsWith("update ai_providers")) {
      const id = params[0];
      const row = stored.find((r) => r.id === id);
      if (!row) return { rows: [] };
      // Parse SET columns from the SQL so each value maps to its real field.
      const setClause = lower.slice(lower.indexOf("set ") + 4, lower.indexOf(" where"));
      const columns = setClause.split(",").map((part) => part.trim().split("=")[0].trim());
      const setValues = params.slice(1, -1);
      const updatedAt = params[params.length - 1];
      row.updated_at = updatedAt;
      setValues.forEach((value, i) => {
        const col = columns[i];
        if (col === "enabled") row.enabled = value;
        else if (col === "priority") row.priority = value;
        else if (col === "rate_limit_rpm") row.rate_limit_rpm = value;
        else if (col === "rate_limit_tpm") row.rate_limit_tpm = value;
        else if (col === "monthly_budget_usd") row.monthly_budget_usd = value;
        else if (col === "base_url") row.base_url = value;
        else if (col === "api_key_encrypted") row.api_key_encrypted = value;
        else if (col === "model") row.model = value;
        else if (col === "preset") row.preset = value;
        else if (col === "purpose") row.purpose = value;
      });
      return { rows: [row] };
    }

    // SELECT ... WHERE id = $1  (getById / testConnection fetch)
    if (lower.includes("where id = $1")) {
      const id = params[0];
      const row = stored.find((r) => r.id === id);
      return { rows: row ? [row] : [] };
    }

    // SELECT ... WHERE tenant_id = $1 AND name = $2 (duplicate check)
    if (lower.includes("where tenant_id = $1 and name = $2")) {
      const [tenantId, name] = params;
      const rows = stored.filter((r) => r.tenant_id === tenantId && r.name === name);
      return { rows };
    }

    // SELECT ... WHERE tenant_id = $1 (list)
    if (lower.includes("where tenant_id = $1")) {
      const tenantId = params[0];
      let rows = stored.filter((r) => r.tenant_id === tenantId);
      const enabledIdx = lower.indexOf("enabled =");
      if (enabledIdx !== -1) {
        const wantEnabled = lower.includes("enabled = true") || lower.includes("enabled = $") && String(params[params.length - 2]) === "true";
        // Simplify: if there's an enabled filter param, find boolean param
        for (const p of params) {
          if (p === true || p === false) {
            rows = rows.filter((r) => r.enabled === p);
            break;
          }
        }
      }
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
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seedEvent(overrides = {}) {
  const row = {
    id: "evt-1",
    tenant_id: "tenant-1",
    provider_id: "prov-seed-1",
    provider_name: "openai",
    model: "gpt-4o-mini",
    event_type: "provider_failure",
    detail: "HTTP 500",
    created_at: new Date().toISOString(),
    ...overrides,
  };
  seededEvents.push(row);
  return row;
}

function seedProvider(overrides = {}) {
  const row = {
    id: "prov-seed-1",
    tenant_id: "tenant-1",
    name: "openai",
    base_url: "https://api.openai.com",
    model: "gpt-4o-mini",
    api_key_encrypted: encryptSecret(MASK_KEY),
    enabled: true,
    priority: 10,
    rate_limit_rpm: 60,
    rate_limit_tpm: 100000,
    monthly_budget_usd: 100,
    // Milestone-2 columns (migration v7 defaults)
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
  it("GET /api/ai-providers requires admin", async () => {
    const { response } = await request("/api/ai-providers", { auth: false });
    expect(response.status).toBe(401);
  });

  it("POST /api/ai-providers requires admin", async () => {
    const { response } = await request("/api/ai-providers", {
      method: "POST",
      body: { name: "x", baseUrl: "https://api.example.com", apiKey: "k", model: "m" },
      auth: false,
    });
    expect(response.status).toBe(401);
  });

  it("PATCH /api/ai-providers/:id requires admin", async () => {
    const { response } = await request("/api/ai-providers/prov-1", {
      method: "PATCH",
      body: { enabled: false },
      auth: false,
    });
    expect(response.status).toBe(401);
  });

  it("DELETE /api/ai-providers/:id requires admin", async () => {
    const { response } = await request("/api/ai-providers/prov-1", { method: "DELETE", auth: false });
    expect(response.status).toBe(401);
  });

  it("POST /api/ai-providers/:id/test requires admin", async () => {
    const { response } = await request("/api/ai-providers/prov-1/test", { method: "POST", auth: false });
    expect(response.status).toBe(401);
  });

  it("GET /api/ai-providers/events requires admin", async () => {
    const { response } = await request("/api/ai-providers/events", { auth: false });
    expect(response.status).toBe(401);
  });
});

describe("GET /api/ai-providers — masked list", () => {
  it("lists providers without apiKey or encrypted payload", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toHaveLength(1);
    const p = json.providers[0];
    expect(p.id).toBe("prov-seed-1");
    expect(p.name).toBe("openai");
    expect(p.apiKey).toBeUndefined();
    expect(p.api_key_encrypted).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain(MASK_KEY);
    expect(JSON.stringify(json)).not.toContain("api_key_encrypted");
  });

  it("returns empty array when no providers", async () => {
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toEqual([]);
  });

  it("exposes preset/purpose/status/health fields and never the key", async () => {
    seedProvider({
      preset: "nvidia",
      purpose: "chat-strong",
      status: "suspect",
      last_error: "Connection failed",
      consecutive_failures: 2,
    });
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    const p = json.providers[0];
    expect(p.preset).toBe("nvidia");
    expect(p.purpose).toBe("chat-strong");
    expect(p.status).toBe("suspect");
    expect(p.lastError).toBe("Connection failed");
    expect(p.consecutiveFailures).toBe(2);
    expect(p.apiKey).toBeUndefined();
    expect(p.api_key_encrypted).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain(MASK_KEY);
  });
});

describe("GET /api/ai-providers — read-side name sanitization (legacy rows)", () => {
  it("returns a sanitized name for a legacy row carrying HTML-special characters", async () => {
    seedProvider({ id: "prov-legacy-html", name: "<script>evil</script>" });
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toHaveLength(1);
    expect(json.providers[0].name).not.toContain("<");
    expect(json.providers[0].name).not.toContain(">");
    expect(json.providers[0].name).not.toContain("&");
  });

  it("strips a javascript: scheme prefix from a legacy name (case-insensitive)", async () => {
    seedProvider({ id: "prov-legacy-js", name: "JAVASCRIPT:alert(1)" });
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toHaveLength(1);
    expect(json.providers[0].name).toBe("alert(1)");
  });

  it("strips a data: scheme prefix from a legacy name", async () => {
    seedProvider({ id: "prov-legacy-data", name: "data:text/html,<script>alert(1)</script>" });
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toHaveLength(1);
    expect(json.providers[0].name).not.toContain("data:");
    expect(json.providers[0].name).not.toContain("<");
  });

  it("collapses whitespace and caps a long legacy name at 80 chars on read", async () => {
    seedProvider({ id: "prov-legacy-long", name: "  ".repeat(5) + "a".repeat(90) });
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers).toHaveLength(1);
    expect(json.providers[0].name).toHaveLength(80);
    expect(json.providers[0].name).toBe("a".repeat(80));
  });

  it("leaves a normal provider name unchanged on read", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers?tenantId=tenant-1");
    expect(response.status).toBe(200);
    expect(json.providers[0].name).toBe("openai");
  });
});

describe("GET /api/ai-providers/events — admin model events", () => {
  it("returns events mapped from listLLMEvents with filters passed through", async () => {
    seedEvent({ id: "evt-a", event_type: "provider_failure", detail: "HTTP 500" });
    seedEvent({ id: "evt-b", event_type: "provider_down", detail: "HTTP 503" });
    seedEvent({ id: "evt-c", tenant_id: "tenant-2", event_type: "provider_failure" });

    const { response, json } = await request("/api/ai-providers/events?tenantId=tenant-1&type=provider_failure&limit=10");
    expect(response.status).toBe(200);
    expect(Array.isArray(json.events)).toBe(true);
    expect(json.events).toHaveLength(1);
    expect(json.events[0]).toMatchObject({
      id: "evt-a",
      tenantId: "tenant-1",
      providerName: "openai",
      eventType: "provider_failure",
      detail: "HTTP 500",
    });
    // The events SELECT ran with the limit as the final parameter.
    const eventsCall = query.mock.calls.find((call) => String(call[0]).includes("FROM llm_events"));
    expect(eventsCall).toBeDefined();
    expect(eventsCall[1][eventsCall[1].length - 1]).toBe(10);
  });

  it("defaults the limit and returns an empty list when nothing is recorded", async () => {
    const { response, json } = await request("/api/ai-providers/events");
    expect(response.status).toBe(200);
    expect(json.events).toEqual([]);
  });

  it("distinguishes absent tenantId (all events), empty ?tenantId= (global bucket) and ?tenantId=x (exact match)", async () => {
    seedEvent({ id: "evt-tenant", tenant_id: "tenant-1", event_type: "provider_failure", detail: "HTTP 500" });
    seedEvent({ id: "evt-null-tenant", tenant_id: null, event_type: "provider_restored", detail: "Recovered via health probe" });
    seedEvent({ id: "evt-empty-tenant", tenant_id: "", event_type: "provider_down", detail: "cooldown applied" });

    // Absent parameter → no tenant filter → every event.
    const all = await request("/api/ai-providers/events?limit=10");
    expect(all.response.status).toBe(200);
    expect(all.json.events).toHaveLength(3);

    // Present but empty → the global bucket: NULL and '' tenant rows only —
    // must NOT collapse into "no filter" and must match production rows
    // (insertLLMEvent stores the no-tenant representation as NULL).
    const globalOnly = await request("/api/ai-providers/events?tenantId=&limit=10");
    expect(globalOnly.response.status).toBe(200);
    expect(globalOnly.json.events).toHaveLength(2);
    expect(globalOnly.json.events.map((event) => event.id).sort()).toEqual(["evt-empty-tenant", "evt-null-tenant"]);
    expect(globalOnly.json.events.find((event) => event.id === "evt-null-tenant").tenantId).toBeNull();
    expect(globalOnly.json.events.find((event) => event.id === "evt-empty-tenant").tenantId).toBe("");

    // Present with a value → exact match.
    const exact = await request("/api/ai-providers/events?tenantId=tenant-1&limit=10");
    expect(exact.response.status).toBe(200);
    expect(exact.json.events).toHaveLength(1);
    expect(exact.json.events[0]).toMatchObject({ id: "evt-tenant", tenantId: "tenant-1" });
  });
});

describe("POST /api/ai-providers — create", () => {
  it("creates a provider and returns it masked", async () => {
    const { response, json } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name: "openai",
        baseUrl: "https://api.openai.com",
        apiKey: MASK_KEY,
        model: "gpt-4o-mini",
        enabled: true,
        priority: 10,
        rateLimitRpm: 60,
        rateLimitTpm: 100000,
        monthlyBudgetUsd: 100,
      },
    });
    expect(response.status).toBe(201);
    expect(json.provider).toMatchObject({
      name: "openai",
      baseUrl: "https://api.openai.com",
      model: "gpt-4o-mini",
      enabled: true,
    });
    expect(json.provider.apiKey).toBeUndefined();
    expect(json.provider.api_key_encrypted).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain(MASK_KEY);
    expect(json.provider.id).toBeDefined();
  });

  it("rejects invalid baseUrl (SSRF)", async () => {
    const { response } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name: "local",
        baseUrl: "http://localhost:11434",
        apiKey: MASK_KEY,
        model: "m",
      },
    });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response)).not.toContain("stack");
  });

  it("requires apiKey and model", async () => {
    const noKey = await request("/api/ai-providers", {
      method: "POST",
      body: { tenantId: "tenant-1", name: "x", baseUrl: "https://api.example.com", model: "m" },
    });
    expect(noKey.response.status).toBe(400);

    const noModel = await request("/api/ai-providers", {
      method: "POST",
      body: { tenantId: "tenant-1", name: "x", baseUrl: "https://api.example.com", apiKey: "k" },
    });
    expect(noModel.response.status).toBe(400);
  });

  it("creates with a preset: normalizes the base URL and applies the purpose heuristic", async () => {
    const { response, json } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name: "nvidia-qwen",
        baseUrl: "https://integrate.api.nvidia.com/v1",
        apiKey: MASK_KEY,
        model: "qwen/qwen3-235b-a22b",
        preset: "nvidia",
      },
    });
    expect(response.status).toBe(201);
    expect(json.provider).toMatchObject({
      name: "nvidia-qwen",
      baseUrl: "https://integrate.api.nvidia.com",
      model: "qwen/qwen3-235b-a22b",
      preset: "nvidia",
      purpose: "chat-strong",
      status: "healthy",
    });
    expect(json.provider.apiKey).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain(MASK_KEY);
  });

  it("rejects an unknown preset", async () => {
    const { response } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name: "x",
        baseUrl: "https://api.example.com",
        apiKey: MASK_KEY,
        model: "m",
        preset: "nope",
      },
    });
    expect(response.status).toBe(400);
  });
});

describe("POST /api/ai-providers — provider name validation (XSS defense in depth)", () => {
  const longName = "x".repeat(81);
  const maxName = "x".repeat(80);

  it.each([
    ["name with <script>", "x<script>y"],
    ["name with double quote", 'x"y'],
    ["name with single quote", "x'y"],
    ["name with ampersand", "x&y"],
    ["name with angle brackets", "x<y>z"],
    ["name longer than 80 chars", longName],
  ])("rejects %s with 400", async (_label, name) => {
    const { response, json } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name,
        baseUrl: "https://api.example.com",
        apiKey: MASK_KEY,
        model: "m",
      },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
    expect(json.error.message).toContain("اسم المزود غير صالح");
    // Nothing reached the database.
    const insertCall = query.mock.calls.find((call) => String(call[0]).includes("INSERT INTO ai_providers"));
    expect(insertCall).toBeUndefined();
  });

  it("accepts a name of exactly 80 characters", async () => {
    const { response } = await request("/api/ai-providers", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        name: maxName,
        baseUrl: "https://api.example.com",
        apiKey: MASK_KEY,
        model: "m",
      },
    });
    expect(response.status).toBe(201);
  });

  it("rejects an unsafe name in batch create", async () => {
    const { response, json } = await request("/api/ai-providers/batch", {
      method: "POST",
      body: {
        tenantId: "tenant-1",
        preset: "openai",
        name: "bad<name",
        apiKey: MASK_KEY,
        models: ["gpt-4o-mini"],
      },
    });
    expect(response.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("PATCH /api/ai-providers/:id — masked edit preserving the key", () => {
  it("updates enabled and preserves the stored apiKey (masked input keeps real key)", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { enabled: false },
    });
    expect(response.status).toBe(200);
    expect(json.provider.enabled).toBe(false);
    expect(json.provider.apiKey).toBeUndefined();
    expect(json.provider.api_key_encrypted).toBeUndefined();
  });

  it("rejects updates to non-existent provider", async () => {
    const { response } = await request("/api/ai-providers/does-not-exist", {
      method: "PATCH",
      body: { enabled: false },
    });
    expect(response.status).toBe(404);
  });

  it("rejects invalid baseUrl change", async () => {
    seedProvider();
    const { response } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { baseUrl: "http://localhost:11434" },
    });
    expect(response.status).toBe(400);
  });

  it("PATCH with mask literal preserves the stored apiKey", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { enabled: false, apiKey: API_KEY_MASK },
    });
    expect(response.status).toBe(200);
    expect(json.provider.enabled).toBe(false);
    // The stored key must be untouched: the UPDATE must not touch api_key_encrypted.
    const updateCall = query.mock.calls.find((call) =>
      String(call[0]).includes("UPDATE ai_providers"),
    );
    expect(updateCall).toBeDefined();
    expect(String(updateCall[0])).not.toContain("api_key_encrypted");
    const row = stored.find((r) => r.id === "prov-seed-1");
    expect(decryptSecret(row.api_key_encrypted)).toBe(MASK_KEY);
  });

  it("PATCH with a new apiKey replaces the stored key", async () => {
    seedProvider();
    const newKey = "sk-new-replacement-key-abcdef";
    const { response } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { apiKey: newKey },
    });
    expect(response.status).toBe(200);
    const row = stored.find((r) => r.id === "prov-seed-1");
    expect(decryptSecret(row.api_key_encrypted)).toBe(newKey);
  });

  it("PATCH with apiKey null preserves the stored key", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { enabled: false, apiKey: null },
    });
    expect(response.status).toBe(200);
    expect(json.provider.enabled).toBe(false);
    const row = stored.find((r) => r.id === "prov-seed-1");
    expect(decryptSecret(row.api_key_encrypted)).toBe(MASK_KEY);
  });

  it("PATCH updates preset and purpose", async () => {
    seedProvider();
    const { response, json } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { preset: "openai", purpose: "chat-strong" },
    });
    expect(response.status).toBe(200);
    expect(json.provider.preset).toBe("openai");
    expect(json.provider.purpose).toBe("chat-strong");
    const row = stored.find((r) => r.id === "prov-seed-1");
    expect(row.preset).toBe("openai");
    expect(row.purpose).toBe("chat-strong");
  });

  it("PATCH rejects an unknown preset", async () => {
    seedProvider();
    const { response } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { preset: "nope" },
    });
    expect(response.status).toBe(400);
  });

  it("PATCH rejects an invalid purpose", async () => {
    seedProvider();
    const { response } = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { purpose: "smart" },
    });
    expect(response.status).toBe(400);
  });
});

describe("enable/disable", () => {
  it("disables then enables a provider via PATCH", async () => {
    seedProvider();
    const off = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { enabled: false },
    });
    expect(off.response.status).toBe(200);
    expect(off.json.provider.enabled).toBe(false);

    const on = await request("/api/ai-providers/prov-seed-1", {
      method: "PATCH",
      body: { enabled: true },
    });
    expect(on.response.status).toBe(200);
    expect(on.json.provider.enabled).toBe(true);
  });
});

describe("POST /api/ai-providers/:id/test — sanitized connection tests", () => {
  beforeEach(() => {
    mockFetchImpl.mockReset();
  });

  it("returns success with no upstream body leakage", async () => {
    seedProvider();
    mockFetchImpl.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: "m-1" }] }),
      headers: new Headers({ "content-type": "application/json" }),
    });

    const { response, json } = await request("/api/ai-providers/prov-seed-1/test", { method: "POST" });
    expect(response.status).toBe(200);
    expect(json).toMatchObject({ success: true, providerId: "prov-seed-1", latencyMs: expect.any(Number) });
    expect(json.error).toBeUndefined();
    // No upstream body leaked
    expect(JSON.stringify(json)).not.toContain("m-1");
    expect(JSON.stringify(json)).not.toContain("data");
    // Authorization header used the real key
    expect(mockFetchImpl).toHaveBeenCalledWith(
      "https://api.openai.com/v1/models",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: `Bearer ${MASK_KEY}` }),
      })
    );
  });

  it("returns failure for HTTP error without leaking status text details beyond generic", async () => {
    seedProvider();
    mockFetchImpl.mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      json: async () => ({}),
      headers: new Headers(),
    });

    const { response, json } = await request("/api/ai-providers/prov-seed-1/test", { method: "POST" });
    expect(response.status).toBe(200);
    expect(json.success).toBe(false);
    expect(json.error).toBe("Connection failed");
    expect(json.error).not.toContain("401");
    expect(json.error).not.toContain("Unauthorized");
    expect(json.error).not.toContain("statusText");
    expect(json.apiKey).toBeUndefined();
  });

  it("returns sanitized 'Connection failed' for network errors with no body leakage", async () => {
    seedProvider();
    mockFetchImpl.mockRejectedValueOnce(new Error("ENOTFOUND getaddrinfo ENOTFOUND api.openai.com"));

    const { response, json } = await request("/api/ai-providers/prov-seed-1/test", { method: "POST" });
    expect(response.status).toBe(200);
    expect(json.success).toBe(false);
    expect(json.error).toBe("Connection failed");
    expect(json.error).not.toContain("ENOTFOUND");
    expect(json.error).not.toContain("getaddrinfo");
    expect(json.error).not.toContain("api.openai.com");
    expect(json.apiKey).toBeUndefined();
  });

  it("rejects for disabled provider", async () => {
    seedProvider({ enabled: false });
    const { response, json } = await request("/api/ai-providers/prov-seed-1/test", { method: "POST" });
    expect(response.status).toBe(400);
    expect(json.success).toBeUndefined();
  });

  it("rejects for non-existent provider", async () => {
    const { response } = await request("/api/ai-providers/nope/test", { method: "POST" });
    expect(response.status).toBe(404);
  });
});
