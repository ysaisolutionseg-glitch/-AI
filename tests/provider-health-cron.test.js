// Task 4 — provider health probe cron route.
//
// HTTP-level tests: fake query over in-memory ai_providers rows, mocked
// safe fetch, requireCron auth via CRON_SECRET. No network, no real database.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../lib/database.js", () => ({
  query: vi.fn(),
  isDatabaseConfigured: vi.fn(() => false), // llm_events fall back to the memory store
}));

// Mock the safe fetch to use a controllable fetch for the probes.
const { mockFetchImpl } = vi.hoisted(() => ({
  mockFetchImpl: vi.fn(),
}));

// Mock validatePublicUrl to do basic validation (HTTPS required).
const validatePublicUrlMock = vi.hoisted(() => ({
  validatePublicUrl: vi.fn(async (url) => {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      throw new Error("URL must use HTTPS");
    }
    return { ok: true };
  }),
}));

vi.mock("../lib/url-safety.js", () => ({
  createSafeFetch: () => mockFetchImpl,
  validatePublicUrl: validatePublicUrlMock.validatePublicUrl,
}));

import { app } from "../src/server.js";
import { query } from "../lib/database.js";
import { encryptSecret } from "../lib/ai/provider-secrets.js";

let server;
let baseUrl;
let stored = [];

const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function resetStore() {
  stored = [];
  query.mockImplementation(async (sql, params) => {
    const s = String(sql || "").toLowerCase();

    // Recorder UPDATE ... SET <columns> WHERE id = $1 (checked before the
    // by-id SELECT: the UPDATE SQL also contains "where id = $1").
    if (s.startsWith("update ai_providers")) {
      const row = stored.find((r) => r.id === params[0]);
      if (!row) return { rows: [] };
      const setClause = s.slice(s.indexOf("set ") + 4, s.indexOf(" where"));
      const columns = setClause.split(",").map((part) => part.trim().split("=")[0].trim());
      const values = params.slice(1);
      columns.forEach((col, i) => {
        if (i < values.length) row[col] = values[i];
      });
      return { rows: [row] };
    }

    // listUnhealthy: SELECT ... WHERE status IN ('down', 'suspect') AND enabled = true
    if (s.includes("status in ('down', 'suspect')")) {
      return {
        rows: stored.filter((r) => (r.status === "down" || r.status === "suspect") && r.enabled !== false),
      };
    }

    // Recorder / probe SELECT ... WHERE id = $1
    if (s.includes("where id = $1")) {
      return { rows: stored.filter((r) => r.id === params[0]).map((r) => ({ ...r })) };
    }

    // Health events (memory fallback path should not reach here, but stay safe).
    if (s.startsWith("insert into llm_events")) {
      return { rows: [] };
    }

    return { rows: [] };
  });
}

function seedProvider(overrides = {}) {
  const row = {
    id: "prov-x",
    tenant_id: "tenant-1",
    name: "provider-x",
    base_url: "https://api.x.com",
    model: "m",
    api_key_encrypted: encryptSecret("sk-test-provider-key"),
    enabled: true,
    priority: 10,
    rate_limit_rpm: 60,
    rate_limit_tpm: 100000,
    monthly_budget_usd: 0,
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

async function request(path, { method = "GET", secret } = {}) {
  const headers = {};
  if (secret) headers["x-cron-secret"] = secret;
  const response = await fetch(`${baseUrl}${path}`, { method, headers });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

const CRON_SECRET = "test-provider-health-cron-secret";

beforeAll(async () => {
  process.env.CRON_SECRET = CRON_SECRET;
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
  delete process.env.CRON_SECRET;
  delete process.env.AI_PROVIDER_ENCRYPTION_KEY;
});

beforeEach(() => {
  resetStore();
  mockFetchImpl.mockReset();
});

describe("cron auth — /api/cron/provider-health", () => {
  it("rejects GET without a secret with CRON_UNAUTHORIZED", async () => {
    const { response, json } = await request("/api/cron/provider-health");
    expect(response.status).toBe(401);
    expect(json?.error?.code).toBe("CRON_UNAUTHORIZED");
  });

  it("rejects POST without a secret with CRON_UNAUTHORIZED", async () => {
    const { response, json } = await request("/api/cron/provider-health", { method: "POST" });
    expect(response.status).toBe(401);
    expect(json?.error?.code).toBe("CRON_UNAUTHORIZED");
  });

  it("rejects a wrong secret", async () => {
    const { response } = await request("/api/cron/provider-health", { secret: "wrong-secret" });
    expect(response.status).toBe(401);
  });
});

describe("provider health probe — /api/cron/provider-health", () => {
  it("probes only down/suspect rows and returns { probed, restored, stillDown }", async () => {
    seedProvider({ id: "prov-down", base_url: "https://api-down.example.com", status: "down", consecutive_failures: 2, cooldown_until: "2026-01-01T00:05:00.000Z" });
    seedProvider({ id: "prov-suspect", name: "provider-suspect", base_url: "https://api-suspect.example.com", status: "suspect", consecutive_failures: 1, last_error: "HTTP 500" });
    seedProvider({ id: "prov-healthy", base_url: "https://api-healthy.example.com", status: "healthy" });
    seedProvider({ id: "prov-disabled-down", base_url: "https://api-disabled.example.com", status: "down", enabled: false });

    mockFetchImpl.mockImplementation(async (url) => {
      if (url.includes("api-down.example.com")) return { ok: true, json: async () => ({}) };
      return { ok: false, status: 500 };
    });

    const { response, json } = await request("/api/cron/provider-health", { secret: CRON_SECRET });
    expect(response.status).toBe(200);
    expect(json).toEqual({ probed: 2, restored: 1, stillDown: 1 });

    // Only the two unhealthy enabled providers were probed.
    const probedUrls = mockFetchImpl.mock.calls.map((call) => call[0]);
    expect(probedUrls).toHaveLength(2);
    expect(probedUrls.some((url) => url.includes("api-down.example.com"))).toBe(true);
    expect(probedUrls.some((url) => url.includes("api-suspect.example.com"))).toBe(true);
    expect(probedUrls.some((url) => url.includes("api-healthy.example.com"))).toBe(false);
    expect(probedUrls.some((url) => url.includes("api-disabled.example.com"))).toBe(false);

    // The recovered provider is healthy again; the failing one is recorded.
    expect(stored.find((r) => r.id === "prov-down").status).toBe("healthy");
    expect(stored.find((r) => r.id === "prov-down").consecutive_failures).toBe(0);
    expect(stored.find((r) => r.id === "prov-suspect").status).toBe("down");
  });

  it("works over POST with the Bearer form of the secret", async () => {
    seedProvider({ id: "prov-down", status: "down", consecutive_failures: 2 });
    mockFetchImpl.mockResolvedValue({ ok: true, json: async () => ({}) });

    const response = await fetch(`${baseUrl}/api/cron/provider-health`, {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ probed: 1, restored: 1, stillDown: 0 });
  });

  it("returns zero counts when nothing is unhealthy", async () => {
    seedProvider({ id: "prov-healthy", status: "healthy" });
    const { response, json } = await request("/api/cron/provider-health", { secret: CRON_SECRET });
    expect(response.status).toBe(200);
    expect(json).toEqual({ probed: 0, restored: 0, stillDown: 0 });
    expect(mockFetchImpl).not.toHaveBeenCalled();
  });
});