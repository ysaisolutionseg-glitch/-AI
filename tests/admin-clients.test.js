import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { app } from "../src/server.js";

const adminSource = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
const executableAdminSource = adminSource.replace(
  /const authed = await ensureAuthed\(\);[\s\S]*$/,
  `globalThis.__adminTest = {
    state,
    el,
    render,
    loadClients: typeof loadClients === "function" ? loadClients : undefined,
    renderClients: typeof renderClients === "function" ? renderClients : undefined,
    submitClientForm: typeof submitClientForm === "function" ? submitClientForm : undefined,
    resetClientForm: typeof resetClientForm === "function" ? resetClientForm : undefined,
    copyEmbedCode: typeof copyEmbedCode === "function" ? copyEmbedCode : undefined,
    applyClientScope: typeof applyClientScope === "function" ? applyClientScope : undefined,
    editClient: typeof editClient === "function" ? editClient : undefined,
    setClientStatus: typeof setClientStatus === "function" ? setClientStatus : undefined,
  };`,
);

class FakeElement {
  constructor(id = "") {
    this.id = id;
    this.value = "";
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

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  querySelectorAll() {
    return [];
  }

  querySelector() {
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
  return { api: context.__adminTest, document, navigator, fetchMock };
}

function branding(overrides = {}) {
  return {
    primaryColor: "#14b8a6",
    accentColor: "#f59e0b",
    greeting: "أهلاً بك",
    logo: "https://cdn.example.test/logo.png",
    phone: "01000000000",
    email: "hello@example.test",
    ...overrides,
  };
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

describe("admin clients panel markup and script contracts", () => {
  it("serves the complete clients panel, synced scope selects, and lead client column", async () => {
    const response = await fetch(`${baseUrl}/admin.html`);
    expect(response.status).toBe(200);
    const html = await response.text();
    const ids = [
      "ysa-clients-section",
      "ysa-clients-list",
      "ysa-clients-status",
      "ysa-client-form",
      "ysa-client-name",
      "ysa-client-slug",
      "ysa-client-template",
      "ysa-client-primary-color",
      "ysa-client-accent-color",
      "ysa-client-logo",
      "ysa-client-phone",
      "ysa-client-email",
      "ysa-client-greeting",
      "ysa-client-origins",
      "ysa-client-submit",
      "ysa-client-reset",
      "ysa-client-embed",
      "ysa-client-embed-copy",
      "ysa-analytics-scope",
      "ysa-leads-scope",
    ];
    for (const id of ids) expect(html).toContain(`id="${id}"`);
    expect(html).toContain("<th>العميل</th>");
    expect(html.indexOf('id="ysa-analytics-section"')).toBeLessThan(html.indexOf('id="ysa-clients-section"'));
    expect(html.indexOf('id="ysa-clients-section"')).toBeLessThan(html.indexOf('id="ysa-settings-section"'));
  });

  it("serves the client onboarding and scope wiring", async () => {
    const response = await fetch(`${baseUrl}/admin.js`);
    expect(response.status).toBe(200);
    const script = await response.text();
    for (const token of [
      "scopeTenantId",
      "editingClientId",
      "loadClients",
      "renderClients",
      "submitClientForm",
      "resetClientForm",
      "copyEmbedCode",
      "applyClientScope",
      'params.set("tenantId", state.scopeTenantId)',
      "navigator.clipboard",
      'document.execCommand("copy")',
    ]) {
      expect(script).toContain(token);
    }
    expect(script).toMatch(/fetch\("\/api\/tenants",\s*\{[\s\S]*?method:\s*"POST"/);
    expect(script).toContain('method: "PATCH"');
    expect(script).toContain('method: "PUT"');
    expect(script).toContain("/api/tenants/");
    expect(script).toContain("/origins");
  });
});

describe("admin client behavior", () => {
  it("renders active and suspended clients with escaped values and preserves the settings selection", async () => {
    const tenants = [
      {
        id: "tenant-active",
        name: 'Active <img src=x onerror="alert(1)">',
        slug: "active-client",
        templateId: "realestate",
        status: "active",
        config: branding({ phone: '<svg onload="alert(1)">', email: "active@example.test" }),
        allowedOrigins: [],
      },
      {
        id: "tenant-suspended",
        name: "Suspended & Co",
        slug: "suspended-client",
        templateId: "clinic",
        status: "suspended",
        config: branding(),
        allowedOrigins: [],
      },
    ];
    const { api, fetchMock } = createAdminHarness(async (url) => {
      expect(url).toBe("/api/tenants");
      return jsonResponse({ tenants });
    });
    api.state.settingsTenantId = "tenant-suspended";

    expect(api.loadClients).toBeTypeOf("function");
    await api.loadClients();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(api.el.clientsList.innerHTML).toContain("تفعيل");
    expect(api.el.clientsList.innerHTML).toContain("موقوف");
    expect(api.el.clientsList.innerHTML).toContain("Suspended &amp; Co");
    expect(api.el.clientsList.innerHTML).toContain("Active &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(api.el.clientsList.innerHTML).toContain("&lt;svg onload=&quot;alert(1)&quot;&gt;");
    expect(api.el.clientsList.innerHTML).not.toContain('<img src=x onerror="alert(1)">');
    expect(api.el.analyticsScope.innerHTML).toContain("كل العملاء");
    expect(api.el.leadsScope.innerHTML).toContain("suspended-client");
    expect(api.el.tenantSelect.value).toBe("tenant-suspended");
  });

  it("synchronizes both selects and scopes leads and analytics requests", async () => {
    const { api, fetchMock } = createAdminHarness(async (url) => {
      if (url.startsWith("/api/leads")) return jsonResponse({ leads: [] });
      if (url.startsWith("/api/analytics/overview")) {
        return jsonResponse({ totals: {}, byDay: [], funnel: [], bySource: {} });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    expect(api.applyClientScope).toBeTypeOf("function");
    await api.applyClientScope("tenant-a");

    expect(api.state.scopeTenantId).toBe("tenant-a");
    expect(api.el.analyticsScope.value).toBe("tenant-a");
    expect(api.el.leadsScope.value).toBe("tenant-a");
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).toContain("/api/leads?tenantId=tenant-a");
    expect(urls).toContain("/api/analytics/overview?days=30&tenantId=tenant-a");
  });

  it("creates a client without sending a blank slug and saves origins through the origins endpoint", async () => {
    const created = {
      id: "tenant-new",
      name: "Cairo Dental",
      slug: "cairo-dental",
      templateId: "clinic",
      status: "active",
      config: branding(),
      allowedOrigins: [],
    };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/tenants" && options.method === "POST") {
        return jsonResponse({
          tenant: created,
          embedCode: '<script src="https://admin.test/widget/embed.js" data-bot-id="cairo-dental"></script>',
        }, 201);
      }
      if (url === "/api/tenants/tenant-new/origins" && options.method === "PUT") {
        return jsonResponse({ tenant: { ...created, allowedOrigins: ["https://clinic.example.test"] }, allowedOrigins: ["https://clinic.example.test"] });
      }
      if (url === "/api/tenants") return jsonResponse({ tenants: [{ ...created, allowedOrigins: ["https://clinic.example.test"] }] });
      throw new Error(`Unexpected request: ${url}`);
    });
    Object.assign(api.state, { templates: [{ id: "clinic", name: "Clinic" }] });
    api.el.clientName.value = " Cairo Dental ";
    api.el.clientSlug.value = "   ";
    api.el.clientTemplate.value = "clinic";
    api.el.clientPrimaryColor.value = "#14b8a6";
    api.el.clientAccentColor.value = "#f59e0b";
    api.el.clientLogo.value = "https://cdn.example.test/logo.png";
    api.el.clientPhone.value = "01000000000";
    api.el.clientEmail.value = "hello@example.test";
    api.el.clientGreeting.value = "أهلاً بك";
    api.el.clientOrigins.value = "https://clinic.example.test\n";

    expect(api.submitClientForm).toBeTypeOf("function");
    await api.submitClientForm();

    const postCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/tenants" && options?.method === "POST");
    const postBody = JSON.parse(postCall[1].body);
    expect(postBody).not.toHaveProperty("slug");
    expect(postBody).not.toHaveProperty("allowedOrigins");
    expect(postBody).toEqual({
      name: "Cairo Dental",
      templateId: "clinic",
      config: branding(),
    });
    const putCall = fetchMock.mock.calls.find(([url, options]) => url.endsWith("/origins") && options?.method === "PUT");
    expect(JSON.parse(putCall[1].body)).toEqual({ origins: ["https://clinic.example.test"] });
    expect(api.state.editingClientId).toBe("tenant-new");
    expect(api.el.clientEmbed.textContent).toContain('data-bot-id="cairo-dental"');
    expect(api.el.clientsStatus.textContent).toBe("تم إنشاء العميل ✅");
  });

  it("edits name, status, and branding without sending slug or template changes", async () => {
    const existing = {
      id: "tenant-1",
      name: "Existing",
      slug: "existing",
      templateId: "realestate",
      status: "active",
      config: branding(),
      allowedOrigins: ["https://old.example.test"],
    };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/tenants/tenant-1" && options.method === "PATCH") {
        const patch = JSON.parse(options.body);
        return jsonResponse({ tenant: { ...existing, ...patch } });
      }
      if (url === "/api/tenants/tenant-1/origins" && options.method === "PUT") {
        const { origins } = JSON.parse(options.body);
        return jsonResponse({ tenant: { ...existing, allowedOrigins: origins }, allowedOrigins: origins });
      }
      if (url === "/api/tenants") return jsonResponse({ tenants: [existing] });
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.tenants = [existing];
    api.state.templates = [{ id: "realestate", name: "Real Estate" }];

    expect(api.editClient).toBeTypeOf("function");
    api.editClient("tenant-1");
    expect(api.el.clientSlug.disabled).toBe(true);
    expect(api.el.clientTemplate.disabled).toBe(true);
    api.el.clientName.value = "Renamed";
    api.el.clientOrigins.value = "https://new.example.test";

    await api.submitClientForm();

    const patchCall = fetchMock.mock.calls.find(([url, options]) => url === "/api/tenants/tenant-1" && options?.method === "PATCH");
    const patchBody = JSON.parse(patchCall[1].body);
    expect(patchBody).toEqual({ name: "Renamed", status: "active", config: branding() });
    expect(patchBody).not.toHaveProperty("slug");
    expect(patchBody).not.toHaveProperty("templateId");
    const putCall = fetchMock.mock.calls.find(([url, options]) => url.endsWith("/origins") && options?.method === "PUT");
    expect(JSON.parse(putCall[1].body)).toEqual({ origins: ["https://new.example.test"] });
  });

  it("activates a suspended client instead of hiding it", async () => {
    const suspended = {
      id: "tenant-1",
      name: "Suspended",
      slug: "suspended",
      templateId: "realestate",
      status: "suspended",
      config: branding(),
      allowedOrigins: [],
    };
    const { api, fetchMock } = createAdminHarness(async (url, options = {}) => {
      if (url === "/api/tenants/tenant-1" && options.method === "PATCH") {
        return jsonResponse({ tenant: { ...suspended, status: "active" } });
      }
      if (url === "/api/tenants") return jsonResponse({ tenants: [{ ...suspended, status: "active" }] });
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.tenants = [suspended];

    expect(api.setClientStatus).toBeTypeOf("function");
    await api.setClientStatus("tenant-1", "active");

    const patchCall = fetchMock.mock.calls.find(([, options]) => options?.method === "PATCH");
    expect(JSON.parse(patchCall[1].body)).toEqual({ status: "active" });
    expect(api.state.tenants[0].status).toBe("active");
    expect(api.el.clientsStatus.textContent).toBe("تم تفعيل العميل ✅");
  });

  it("shows tenant names in the leads table and an em dash for legacy leads", () => {
    const { api } = createAdminHarness(async () => jsonResponse({}));
    api.state.tenants = [{ id: "tenant-1", name: "Client <b>Name</b>", slug: "client" }];
    const fields = {
      Timestamp: "2026-12-07T10:00:00.000Z",
      Phone: "01000000000",
      PropertyType: "شقة",
      Location: "القاهرة",
      Budget: 100,
      Score: 80,
      Classification: "Hot",
      Status: "new",
    };
    api.state.leads = [
      { ...fields, rowNumber: "lead-1", tenantId: "tenant-1", Name: "Scoped" },
      { ...fields, rowNumber: "lead-2", Name: "Legacy" },
    ];

    api.render();

    expect(api.el.tbody.innerHTML).toContain("Client &lt;b&gt;Name&lt;/b&gt;");
    expect(api.el.tbody.innerHTML).not.toContain("Client <b>Name</b>");
    const legacyRow = api.el.tbody.innerHTML.split("<tr").find((row) => row.includes("Legacy"));
    expect(legacyRow).toContain("<td>—</td>");
  });

  it("copies the embed snippet with the execCommand fallback and announces success", async () => {
    const { api, document, navigator } = createAdminHarness(async () => jsonResponse({}));
    navigator.clipboard.writeText.mockRejectedValueOnce(new Error("denied"));
    api.el.clientEmbed.textContent = '<script src="https://admin.test/widget/embed.js"></script>';

    expect(api.copyEmbedCode).toBeTypeOf("function");
    await api.copyEmbedCode();

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(api.el.clientEmbed.textContent);
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(api.el.clientsStatus.textContent).toBe("تم النسخ ✅");
  });

  it("resets the editor to create mode without retaining tenant-specific values", () => {
    const { api } = createAdminHarness(async () => jsonResponse({}));
    api.state.editingClientId = "tenant-1";
    api.el.clientName.value = "Existing";
    api.el.clientSlug.disabled = true;
    api.el.clientTemplate.disabled = true;
    api.el.clientEmbed.textContent = "embed";

    expect(api.resetClientForm).toBeTypeOf("function");
    api.resetClientForm();

    expect(api.state.editingClientId).toBe("");
    expect(api.el.clientName.value).toBe("");
    expect(api.el.clientSlug.disabled).toBe(false);
    expect(api.el.clientTemplate.disabled).toBe(false);
    expect(api.el.clientEmbed.textContent).toBe("");
    expect(api.el.clientsStatus.textContent).toBe("");
  });
});
