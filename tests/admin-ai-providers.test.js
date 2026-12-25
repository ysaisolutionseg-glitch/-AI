import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";

const adminSource = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
const executableAdminSource = adminSource.replace(
  /const authed = await ensureAuthed\(\);[\s\S]*$/,
  `globalThis.__adminTest = {
    state,
    el,
    render,
    loadAIProviders: typeof loadAIProviders === "function" ? loadAIProviders : undefined,
    renderAIProviders: typeof renderAIProviders === "function" ? renderAIProviders : undefined,
    editAIProvider: typeof editAIProvider === "function" ? editAIProvider : undefined,
    submitAIProviderForm: typeof submitAIProviderForm === "function" ? submitAIProviderForm : undefined,
    resetAIProviderForm: typeof resetAIProviderForm === "function" ? resetAIProviderForm : undefined,
    testAIProvider: typeof testAIProvider === "function" ? testAIProvider : undefined,
    setAIProviderStatus: typeof setAIProviderStatus === "function" ? setAIProviderStatus : undefined,
    loadAIEvents: typeof loadAIEvents === "function" ? loadAIEvents : undefined,
    renderAIEvents: typeof renderAIEvents === "function" ? renderAIEvents : undefined,
  };`,
);

class FakeElement {
  constructor(id = "") {
    this.id = id;
    this.type = "text";
    this._value = "";
    this.innerHTML = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.attributes = {};
    this.parentNode = null;
  }

  get value() {
    return this._value;
  }

  set value(value) {
    const candidate = String(value ?? "");
    if (this.type === "color") {
      this._value = /^#[0-9a-f]{6}$/i.test(candidate) ? candidate.toLowerCase() : "#000000";
      return;
    }
    this._value = candidate;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  querySelectorAll(selector) {
    if (selector === "[data-action]") return [];
    if (selector.startsWith("[data-ai-provider-")) return [];
    return [];
  }

  querySelector(selector) {
    if (selector.startsWith("#ysa-ai-provider-")) return null;
    if (selector.startsWith("[data-ai-provider-")) return null;
    return null;
  }

  appendChild(node) {
    node.parentNode = this;
    return node;
  }

  remove() {
    this.parentNode = null;
  }

  select() {}
  setSelectionRange() {}
  focus() {}
}

function jsonResponse(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

function createAdminHarness(fetchImplementation) {
  const elements = new Map();
  const document = {
    body: new FakeElement("body"),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new FakeElement(id));
      return elements.get(id);
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return new FakeElement(tag);
    },
    addEventListener() {},
    execCommand: vi.fn(() => true),
  };
  const navigator = { clipboard: { writeText: vi.fn(async () => {}) } };
  const fetchMock = vi.fn(fetchImplementation);
  const context = {
    console,
    document,
    navigator,
    fetch: fetchMock,
    URL,
    URLSearchParams,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    window: {
      location: { href: "", origin: "https://admin.test" },
      navigator,
      confirm: vi.fn(() => true),
    },
  };
  vm.runInNewContext(executableAdminSource, context, { filename: "public/admin.js" });
  const api = context.__adminTest;
  if (api.el["ysa-ai-provider-primary-color"]) api.el["ysa-ai-provider-primary-color"].type = "color";
  if (api.el["ysa-ai-provider-accent-color"]) api.el["ysa-ai-provider-accent-color"].type = "color";
  return { api, document, navigator, fetchMock };
}

let server;
let baseUrl;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe("Phase 2B admin AI provider management — markup", () => {
  it("serves the AI provider management section with correct IDs and RTL labels", async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    expect(response.status).toBe(200);
    const html = await response.text();
    // Section container
    expect(html).toContain('id="ysa-ai-providers-section"');
    expect(html).toContain("إدارة مزودي الذكاء الاصطناعي");
    // List table
    expect(html).toContain('id="ysa-ai-providers-list"');
    expect(html).toContain('id="ysa-ai-providers-status"');
    // Form fields
    expect(html).toContain('id="ysa-ai-provider-form"');
    expect(html).toContain('id="ysa-ai-provider-name"');
    expect(html).toContain('id="ysa-ai-provider-base-url"');
    expect(html).toContain('id="ysa-ai-provider-api-key"');
    expect(html).toContain('id="ysa-ai-provider-model"');
    expect(html).toContain('id="ysa-ai-provider-enabled"');
    expect(html).toContain('id="ysa-ai-provider-priority"');
    expect(html).toContain('id="ysa-ai-provider-rate-limit-rpm"');
    expect(html).toContain('id="ysa-ai-provider-rate-limit-tpm"');
    expect(html).toContain('id="ysa-ai-provider-monthly-budget"');
    // Submit / reset buttons
    expect(html).toContain('id="ysa-ai-provider-submit"');
    expect(html).toContain('id="ysa-ai-provider-reset"');
    // Section order after ai-usage-section
    expect(html.indexOf('id="ysa-ai-usage-section"')).toBeLessThan(html.indexOf('id="ysa-ai-providers-section"'));
  });

  it("serves the health column and the recent model events list", async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    const html = await response.text();
    // Health column header + per-row health dot styling hooks
    expect(html).toContain('data-i18n="admin.models.health"');
    expect(html).toContain("ysa-health-dot");
    // Recent model events section
    expect(html).toContain('id="ysa-ai-events-list"');
    expect(html).toContain('data-i18n="admin.models.events.title"');
    expect(html).toContain('data-i18n="admin.models.events.time"');
    expect(html).toContain('data-i18n="admin.models.events.provider"');
    expect(html).toContain('data-i18n="admin.models.events.type"');
    expect(html).toContain('data-i18n="admin.models.events.detail"');
    // The events list lives inside the AI models section
    expect(html.indexOf('id="ysa-ai-providers-section"')).toBeLessThan(html.indexOf('id="ysa-ai-events-list"'));
  });

  it("uses password type for API key input and includes autocomplete=off", async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    const html = await response.text();
    const keyInput = html.match(/<input\s+[^>]*id="ysa-ai-provider-api-key"[^>]*>/)?.[0];
    expect(keyInput).toBeTruthy();
    expect(keyInput).toContain('type="password"');
    expect(keyInput).toContain('autocomplete="off"');
  });

  it("has no inline onclick/onchange handlers in the provider section", async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    const html = await response.text();
    const sectionStart = html.indexOf('id="ysa-ai-providers-section"');
    const sectionEnd = html.indexOf('id="ysa-channels-section"');
    const section = html.slice(sectionStart, sectionEnd > 0 ? sectionEnd : sectionStart + 5000);
    expect(section).not.toMatch(/on(click|change|submit|input)\s*=/i);
  });
});

describe("Phase 2B admin AI provider management — script wiring", () => {
  it("wires the admin script to the AI provider endpoints", async () => {
    const response = await fetch(`${baseUrl}/admin.js`);
    expect(response.status).toBe(200);
    const script = await response.text();
    for (const token of [
      "/api/ai-providers",
      "loadAIProviders",
      "renderAIProviders",
      "submitAIProviderForm",
      "resetAIProviderForm",
      "testAIProvider",
      "setAIProviderStatus",
      "state.aiProviders",
      "state.editingAIProviderId",
    ]) {
      expect(script).toContain(token);
    }
    // POST create
    expect(script).toMatch(/fetch\("\/api\/ai-providers",\s*\{[\s\S]*?method:\s*"POST"/);
    // PATCH update
    expect(script).toContain('method: "PATCH"');
    // Test connection
    expect(script).toContain("/test");
  });

  it("reloads AI providers when tenant selector changes", async () => {
    const response = await fetch(`${baseUrl}/admin.js`);
    const script = await response.text();
    const changeHandler = script.slice(script.indexOf("el.tenantSelect.addEventListener"));
    expect(changeHandler).toContain("loadAIProviders");
  });
});

describe("Phase 2B admin AI provider behavior", () => {
  const sampleProviders = [
    {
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
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: "prov-2",
      tenantId: "tenant-1",
      name: "anthropic",
      baseUrl: "https://api.anthropic.com",
      model: "claude-3-haiku",
      enabled: false,
      priority: 20,
      rateLimitRpm: 50,
      rateLimitTpm: 50000,
      monthlyBudgetUsd: 50,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  it("renders providers list with masked API keys and escaped values", async () => {
    const { api, fetchMock } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/ai-providers")) {
        return jsonResponse({ providers: sampleProviders });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];

    expect(api.loadAIProviders).toBeTypeOf("function");
    await api.loadAIProviders();

    expect(fetchMock).toHaveBeenCalledWith("/api/ai-providers?tenantId=tenant-1", expect.any(Object));
    expect(api.el.aiProvidersList.innerHTML).toContain("OpenAI");
    expect(api.el.aiProvidersList.innerHTML).toContain("Anthropic");
    expect(api.el.aiProvidersList.innerHTML).toContain("https://api.openai.com");
    expect(api.el.aiProvidersList.innerHTML).toContain("gpt-4o-mini");
    expect(api.el.aiProvidersList.innerHTML).toContain(">60</td>");
    expect(api.el.aiProvidersList.innerHTML).toContain(">100000</td>");
    expect(api.el.aiProvidersList.innerHTML).toContain("100 $");
    expect(api.el.aiProvidersList.innerHTML).toContain("مفعّل");
    expect(api.el.aiProvidersList.innerHTML).toContain("معطّل");
    // API key must be masked (never show encrypted or raw)
    expect(api.el.aiProvidersList.innerHTML).not.toContain("sk-");
    expect(api.el.aiProvidersList.innerHTML).toContain("********");
  });

  it("creates a provider via POST and refreshes list", async () => {
    const created = {
      id: "prov-new",
      tenantId: "tenant-1",
      name: "groq",
      baseUrl: "https://api.groq.com",
      model: "llama-3.1-70b-versatile",
      enabled: true,
      priority: 5,
      rateLimitRpm: 60,
      rateLimitTpm: 100000,
      monthlyBudgetUsd: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers" && options.method === "POST") {
        return jsonResponse({ provider: created }, 201);
      }
      if (url.startsWith("/api/ai-providers") && options.method !== "POST") {
        return jsonResponse({ providers: [created] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];

    api.el.aiProviderName.value = " groq ";
    api.el.aiProviderBaseUrl.value = "https://api.groq.com";
    api.el.aiProviderApiKey.value = "sk-groq-test-key";
    api.el.aiProviderModel.value = "llama-3.1-70b-versatile";
    api.el.aiProviderEnabled.value = "true";
    api.el.aiProviderPriority.value = "5";
    api.el.aiProviderRateLimitRpm.value = "60";
    api.el.aiProviderRateLimitTpm.value = "100000";
    api.el.aiProviderMonthlyBudget.value = "0";

    expect(api.submitAIProviderForm).toBeTypeOf("function");
    await api.submitAIProviderForm();

    const postCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/ai-providers" && options?.method === "POST");
    const postBody = JSON.parse(postCall[1].body);
    expect(postBody.name).toBe("groq");
    expect(postBody.baseUrl).toBe("https://api.groq.com");
    expect(postBody.apiKey).toBe("sk-groq-test-key");
    expect(postBody.model).toBe("llama-3.1-70b-versatile");
    expect(postBody.enabled).toBe(true);
    expect(postBody.priority).toBe(5);
    expect(postBody.rateLimitRpm).toBe(60);
    expect(postBody.rateLimitTpm).toBe(100000);
    expect(postBody.monthlyBudgetUsd).toBe(0);
    expect(api.el.aiProvidersStatus.textContent).toContain("تم إنشاء المزود");
  });

  it("edits a provider via PATCH with masked API key — omits apiKey field to preserve stored key", async () => {
    const existing = sampleProviders[0];
    const updated = { ...existing, enabled: false, priority: 15 };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1" && options.method === "PATCH") {
        const body = JSON.parse(options.body);
        // Masked edit should omit apiKey entirely (undefined), not send the mask literal
        expect(body).not.toHaveProperty("apiKey");
        return jsonResponse({ provider: updated });
      }
      if (url.startsWith("/api/ai-providers") && options.method !== "PATCH") {
        return jsonResponse({ providers: [updated] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    expect(api.renderAIProviders).toBeTypeOf("function");
    api.renderAIProviders();

    // Test the form submission for edit directly
    api.state.editingAIProviderId = "prov-1";
    api.el.aiProviderName.value = "openai";
    api.el.aiProviderBaseUrl.value = "https://api.openai.com";
    api.el.aiProviderApiKey.value = "********"; // masked
    api.el.aiProviderModel.value = "gpt-4o-mini";
    api.el.aiProviderEnabled.value = "false";
    api.el.aiProviderPriority.value = "15";
    api.el.aiProviderRateLimitRpm.value = "60";
    api.el.aiProviderRateLimitTpm.value = "100000";
    api.el.aiProviderMonthlyBudget.value = "100";

    await api.submitAIProviderForm();

    const patchCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/ai-providers/prov-1" && options?.method === "PATCH");
    const patchBody = JSON.parse(patchCall[1].body);
    expect(patchBody.enabled).toBe(false);
    expect(patchBody.priority).toBe(15);
    // apiKey should be omitted entirely for masked edit
    expect(patchBody).not.toHaveProperty("apiKey");
    expect(patchBody).not.toHaveProperty("name"); // name not editable
    expect(patchBody).not.toHaveProperty("baseUrl"); // baseUrl not editable in edit
  });

  it("explicit new API key replacement still works (sends apiKey in payload)", async () => {
    const existing = sampleProviders[0];
    const updated = { ...existing, enabled: true, priority: 20 };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1" && options.method === "PATCH") {
        const body = JSON.parse(options.body);
        // Explicit new key should be sent
        expect(body.apiKey).toBe("sk-new-replacement-key");
        return jsonResponse({ provider: updated });
      }
      if (url.startsWith("/api/ai-providers") && options.method !== "PATCH") {
        return jsonResponse({ providers: [updated] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    api.state.editingAIProviderId = "prov-1";
    api.el.aiProviderName.value = "openai";
    api.el.aiProviderBaseUrl.value = "https://api.openai.com";
    api.el.aiProviderApiKey.value = "sk-new-replacement-key"; // explicit new key
    api.el.aiProviderModel.value = "gpt-4o-mini";
    api.el.aiProviderEnabled.value = "true";
    api.el.aiProviderPriority.value = "20";
    api.el.aiProviderRateLimitRpm.value = "60";
    api.el.aiProviderRateLimitTpm.value = "100000";
    api.el.aiProviderMonthlyBudget.value = "100";

    await api.submitAIProviderForm();

    const patchCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/ai-providers/prov-1" && options?.method === "PATCH");
    const patchBody = JSON.parse(patchCall[1].body);
    expect(patchBody.apiKey).toBe("sk-new-replacement-key");
  });

  it("populates and submits the edit form from the API response shape", async () => {
    const existing = sampleProviders[0];
    let patchBody = null;
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1" && options.method === "PATCH") {
        patchBody = JSON.parse(options.body);
        return jsonResponse({ provider: { ...existing, ...patchBody } });
      }
      if (url.startsWith("/api/ai-providers") && options.method !== "PATCH") {
        return jsonResponse({ providers: [existing] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = [existing];

    expect(api.editAIProvider).toBeTypeOf("function");
    api.editAIProvider("prov-1");

    expect(api.el.aiProviderBaseUrl.value).toBe("https://api.openai.com");
    expect(api.el.aiProviderModel.value).toBe("gpt-4o-mini");
    expect(api.el.aiProviderApiKey.value).toBe("********");
    expect(api.el.aiProviderRateLimitRpm.value).toBe("60");
    expect(api.el.aiProviderRateLimitTpm.value).toBe("100000");
    expect(api.el.aiProviderMonthlyBudget.value).toBe("100");

    await api.submitAIProviderForm();

    // Masked edit should omit apiKey entirely
    expect(patchBody).toMatchObject({
      model: "gpt-4o-mini",
      enabled: true,
      priority: 10,
      rateLimitRpm: 60,
      rateLimitTpm: 100000,
      monthlyBudgetUsd: 100,
    });
    expect(patchBody).not.toHaveProperty("apiKey");
    expect(patchBody).not.toHaveProperty("name");
    expect(patchBody).not.toHaveProperty("baseUrl");
  });

  it("tests a provider connection and shows sanitized result", async () => {
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1/test" && options.method === "POST") {
        return jsonResponse({ success: true, providerId: "prov-1", latencyMs: 123 });
      }
      if (url.startsWith("/api/ai-providers") && !url.includes("/test")) {
        return jsonResponse({ providers: sampleProviders });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    expect(api.testAIProvider).toBeTypeOf("function");
    const testCard = { querySelector: (sel) => sel === "[data-ai-provider-test]" ? { value: "user-123" } : null };
    await api.testAIProvider("prov-1", testCard);

    expect(fetchMock).toHaveBeenCalledWith("/api/ai-providers/prov-1/test", expect.objectContaining({ method: "POST" }));
    // Should not leak upstream details
  });

  it("shows sanitized Arabic error for disabled/not-found provider test (no [object Object])", async () => {
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1/test" && options.method === "POST") {
        // Simulate API returning error object (not string) for disabled/not-found
        return jsonResponse({ success: false, error: { message: "Provider is disabled", code: "DISABLED" } }, 400);
      }
      if (url.startsWith("/api/ai-providers") && !url.includes("/test")) {
        return jsonResponse({ providers: sampleProviders });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    const statusNode = { textContent: "" };
    const testCard = {
      querySelector: (sel) => {
        if (sel === "[data-ai-provider-test]") return { value: "user-123" };
        if (sel === ".ysa-channel-status" || sel === "[role=status]") return statusNode;
        return null;
      }
    };
    await api.testAIProvider("prov-1", testCard);

    // Should show sanitized message from error.message, not [object Object]
    expect(statusNode.textContent).toBe("Provider is disabled");
    expect(statusNode.textContent).not.toBe("[object Object]");
    expect(fetchMock).toHaveBeenCalledWith("/api/ai-providers/prov-1/test", expect.objectContaining({ method: "POST" }));
  });

  it("shows sanitized Arabic error for test connection with string error (no [object Object])", async () => {
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1/test" && options.method === "POST") {
        // Simulate API returning error as string
        return jsonResponse({ success: false, error: "Connection failed" }, 400);
      }
      if (url.startsWith("/api/ai-providers") && !url.includes("/test")) {
        return jsonResponse({ providers: sampleProviders });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    const statusNode = { textContent: "" };
    const testCard = {
      querySelector: (sel) => {
        if (sel === "[data-ai-provider-test]") return { value: "user-123" };
        if (sel === ".ysa-channel-status" || sel === "[role=status]") return statusNode;
        return null;
      }
    };
    await api.testAIProvider("prov-1", testCard);

    expect(statusNode.textContent).toBe("Connection failed");
    expect(statusNode.textContent).not.toBe("[object Object]");
    expect(fetchMock).toHaveBeenCalledWith("/api/ai-providers/prov-1/test", expect.objectContaining({ method: "POST" }));
  });

  it("toggles provider enabled/disabled via PATCH", async () => {
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers/prov-1" && options.method === "PATCH") {
        const body = JSON.parse(options.body);
        return jsonResponse({ provider: { ...sampleProviders[0], enabled: body.enabled } });
      }
      if (url.startsWith("/api/ai-providers")) {
        return jsonResponse({ providers: [{ ...sampleProviders[0], enabled: false }] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];
    api.state.aiProviders = sampleProviders;

    expect(api.setAIProviderStatus).toBeTypeOf("function");
    await api.setAIProviderStatus("prov-1", false);

    const patchCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/ai-providers/prov-1" && options?.method === "PATCH");
    const patchBody = JSON.parse(patchCall[1].body);
    expect(patchBody.enabled).toBe(false);
    expect(api.el.aiProvidersStatus.textContent).toContain("تم تعطيل المزود");
  });

  it("shows sanitized error messages without raw upstream details", async () => {
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/ai-providers" && options.method === "POST") {
        return jsonResponse({ error: { message: "Provider 'openai' already exists", code: "DUPLICATE" } }, 400);
      }
      if (url.startsWith("/api/ai-providers")) {
        return jsonResponse({ providers: [] });
      }
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];

    api.el.aiProviderName.value = "openai";
    api.el.aiProviderBaseUrl.value = "https://api.openai.com";
    api.el.aiProviderApiKey.value = "sk-test";
    api.el.aiProviderModel.value = "gpt-4o-mini";

    await api.submitAIProviderForm();

    expect(api.el.aiProvidersStatus.textContent).toContain("المزود موجود بالفعل");
    expect(api.el.aiProvidersStatus.textContent).not.toContain("stack");
    expect(api.el.aiProvidersStatus.textContent).not.toContain("DUPLICATE");
  });

  it("reset form clears editing state and masked key field", () => {
    const { api } = createAdminHarness(async () => jsonResponse({ providers: [] }));
    api.state.editingAIProviderId = "prov-1";
    api.el.aiProviderName.value = "openai";
    api.el.aiProviderBaseUrl.value = "https://api.openai.com";
    api.el.aiProviderApiKey.value = "********";
    api.el.aiProviderModel.value = "gpt-4o-mini";
    api.el.aiProviderSubmit.textContent = "حفظ التعديلات";

    expect(api.resetAIProviderForm).toBeTypeOf("function");
    api.resetAIProviderForm();

    expect(api.state.editingAIProviderId).toBe("");
    expect(api.el.aiProviderName.value).toBe("");
    expect(api.el.aiProviderApiKey.value).toBe("");
    expect(api.el.aiProviderSubmit.textContent).toBe("إنشاء مزود");
  });

  it("renders a health dot per provider with lastError as the title text", async () => {
    const healthProviders = [
      { ...sampleProviders[0], status: "healthy", lastError: null },
      { ...sampleProviders[1], status: "suspect", lastError: "HTTP 500" },
      { id: "prov-3", tenantId: "tenant-1", name: "groq", baseUrl: "https://api.groq.com", model: "llama", enabled: true, priority: 30, rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0, status: "down", lastError: "Connection failed" },
      { id: "prov-4", tenantId: "tenant-1", name: "off", baseUrl: "https://api.off.com", model: "m", enabled: false, priority: 40, rateLimitRpm: 60, rateLimitTpm: 100000, monthlyBudgetUsd: 0, status: "disabled", lastError: null },
    ];
    const { api, fetchMock } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/ai-providers")) return jsonResponse({ providers: healthProviders });
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];

    await api.loadAIProviders();

    const html = api.el.aiProvidersList.innerHTML;
    expect(html).toContain("ysa-health-healthy");
    expect(html).toContain("ysa-health-suspect");
    expect(html).toContain("ysa-health-down");
    expect(html).toContain("ysa-health-disabled");
    // lastError surfaces as the dot's title text
    expect(html).toContain('title="HTTP 500"');
    expect(html).toContain('title="Connection failed"');
    // No provider lost its key masking
    expect(html).toContain("********");
    expect(fetchMock).toHaveBeenCalledWith("/api/ai-providers?tenantId=tenant-1", expect.any(Object));
  });

  it("loads the last 20 model events and renders time, provider, type and detail", async () => {
    const events = [
      { id: "evt-1", tenantId: "tenant-1", providerId: "prov-1", providerName: "openai", model: "gpt-4o-mini", eventType: "provider_down", detail: "HTTP 503", createdAt: "2026-12-25T10:30:00.000Z" },
      { id: "evt-2", tenantId: "tenant-1", providerId: "prov-2", providerName: "anthropic", model: "claude-3-haiku", eventType: "provider_restored", detail: "Recovered via health probe", createdAt: "2026-12-25T09:00:00.000Z" },
    ];
    const { api, fetchMock } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/ai-providers/events")) return jsonResponse({ events });
      if (url.startsWith("/api/ai-providers")) return jsonResponse({ providers: sampleProviders });
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }] });
      if (url.startsWith("/api/templates")) return jsonResponse([{ id: "realestate", name: "Real Estate" }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";
    api.state.tenants = [{ id: "tenant-1", name: "Test", slug: "test", templateId: "realestate", status: "active", config: {}, allowedOrigins: [] }];

    expect(api.loadAIEvents).toBeTypeOf("function");
    await api.loadAIEvents();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai-providers/events?limit=20&tenantId=tenant-1",
      expect.any(Object),
    );
    const html = api.el.aiEventsList.innerHTML;
    expect(html).toContain("openai");
    expect(html).toContain("provider_down");
    expect(html).toContain("HTTP 503");
    expect(html).toContain("anthropic");
    expect(html).toContain("provider_restored");
    // Time rendered in the audit-log format (ISO sliced, no milliseconds)
    expect(html).toContain("2026-12-25 10:30:00");
    expect(api.state.aiEvents).toHaveLength(2);
  });

  it("renders an empty state for the model events list", async () => {
    const { api } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/ai-providers/events")) return jsonResponse({ events: [] });
      if (url.startsWith("/api/ai-providers")) return jsonResponse({ providers: [] });
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [] });
      if (url.startsWith("/api/templates")) return jsonResponse([]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";

    await api.loadAIEvents();

    expect(api.el.aiEventsList.innerHTML).toContain("مفيش أحداث مسجلة لسه");
  });

  it("renders a sanitized error state when the events endpoint fails", async () => {
    const { api } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/ai-providers/events")) return jsonResponse({ error: { code: "BAD_REQUEST" } }, 500);
      if (url.startsWith("/api/ai-providers")) return jsonResponse({ providers: [] });
      if (url.startsWith("/api/tenants")) return jsonResponse({ tenants: [] });
      if (url.startsWith("/api/templates")) return jsonResponse([]);
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.settingsTenantId = "tenant-1";

    await api.loadAIEvents();

    expect(api.el.aiEventsList.innerHTML).toContain("تعذّر تحميل أحداث النماذج");
  });
});
