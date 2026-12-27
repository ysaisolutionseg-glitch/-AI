import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { getLeads } from "../lib/db-service.js";

const sampleLeads = [
  { rowNumber: 3, Timestamp: "2026-11-29T10:00:00.000Z", Name: "Ahmed", Phone: "01008920677", PropertyType: "شقة", Purpose: "سكني", Budget: 3000000, Location: "التجمع الخامس", Score: 90, Classification: "Hot", Status: "New Lead" },
  { rowNumber: 2, Timestamp: "2026-11-28T10:00:00.000Z", Name: "Sara", Phone: "01011122233", PropertyType: "فيلا", Purpose: "استثماري", Budget: 5000000, Location: "الشيخ زايد", Score: 70, Classification: "Warm", Status: "Contacted" },
];

let server;
let baseUrl;

beforeAll(async () => {
  getLeads.mockResolvedValue({ leads: sampleLeads, count: sampleLeads.length });
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("Phase 4 admin dashboard data", () => {
  it("GET /api/leads returns leads with auth cookie", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(2);
    expect(body.count).toBe(2);
    expect(body).toHaveProperty("filteredCount");
  });

  it("GET /api/leads filters by classification", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?classification=Hot`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Classification).toBe("Hot");
  });

  it("GET /api/leads filters by status", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?status=Contacted`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Status).toBe("Contacted");
  });

  it("GET /api/leads filters by search", async () => {
    const token = createSessionToken();
    const res = await fetch(`${baseUrl}/api/leads?search=sara`, { headers: { cookie: `ys_ai_admin=${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].Name).toBe("Sara");
  });
});

// ---- Task 8: five-section admin IA -----------------------------------------

const ADMIN_SECTIONS = ["overview", "clients", "usage", "models", "system"];

describe("Task 8 admin five-section information architecture", () => {
  let html;
  let script;

  beforeAll(async () => {
    html = await (await fetch(`${baseUrl}/admin.html`)).text();
    script = await (await fetch(`${baseUrl}/admin.js`)).text();
  });

  it("has exactly five nav buttons with the five section keys", () => {
    expect(html).toContain('id="ysa-admin-nav"');
    const navButtons = [...html.matchAll(/data-admin-section="([a-z]+)"/g)].map((m) => m[1]);
    expect(navButtons).toEqual(ADMIN_SECTIONS);
    // Exactly five panels, same keys, in the same order.
    const panels = [...html.matchAll(/data-admin-panel="([a-z]+)"/g)].map((m) => m[1]);
    expect(panels).toEqual(ADMIN_SECTIONS);
  });

  it("keeps leads browsing in the Clients support mode, hidden by default, out of Overview", () => {
    const overviewStart = html.indexOf('data-admin-panel="overview"');
    const clientsStart = html.indexOf('data-admin-panel="clients"');
    const usageStart = html.indexOf('data-admin-panel="usage"');
    expect(overviewStart).toBeGreaterThanOrEqual(0);
    expect(clientsStart).toBeGreaterThan(overviewStart);
    expect(usageStart).toBeGreaterThan(clientsStart);

    // Overview keeps the stats + analytics sections but never the leads table.
    const overviewChunk = html.slice(overviewStart, clientsStart);
    expect(overviewChunk).toContain('id="ysa-stats-section"');
    expect(overviewChunk).toContain('id="ysa-analytics-section"');
    expect(overviewChunk).not.toContain('id="ysa-leads-body"');

    // The leads table and its filters live inside the hidden support container
    // within the Clients panel.
    const supportIndex = html.indexOf('id="ysa-support-leads"');
    expect(supportIndex).toBeGreaterThan(clientsStart);
    expect(supportIndex).toBeLessThan(usageStart);
    const supportTag = html.match(/<div[^>]*id="ysa-support-leads"[^>]*>/)?.[0];
    expect(supportTag).toBeTruthy();
    expect(supportTag).toContain("hidden");
    const leadsBodyIndex = html.indexOf('id="ysa-leads-body"');
    expect(leadsBodyIndex).toBeGreaterThan(supportIndex);
    expect(leadsBodyIndex).toBeLessThan(usageStart);
    // An explicit toggle button reveals it.
    const toggleIndex = html.indexOf('id="ysa-support-toggle"');
    expect(toggleIndex).toBeGreaterThan(clientsStart);
    expect(toggleIndex).toBeLessThan(usageStart);
    expect(html).toContain('data-i18n="admin.support.open"');
  });

  it("places the new usage, accounts, sessions, health and audit elements", () => {
    const ids = [
      // Usage & Cost
      "ysa-usage-monthly-section",
      "ysa-usage-month",
      "ysa-usage-refresh",
      "ysa-usage-status",
      "ysa-usage-body",
      // Overview cards
      "ysa-overview-section",
      "ysa-overview-status",
      "ysa-ov-active-tenants",
      "ysa-ov-leads-today",
      "ysa-ov-hot-today",
      "ysa-ov-providers",
      "ysa-ov-db",
      "ysa-ov-schema",
      // Accounts panel (Task 3 endpoints)
      "ysa-accounts-section",
      "ysa-accounts-tenant",
      "ysa-accounts-status",
      "ysa-accounts-list",
      "ysa-account-create-form",
      "ysa-account-email",
      "ysa-account-password",
      "ysa-account-create",
      "ysa-account-reset-box",
      "ysa-account-reset-target",
      "ysa-account-reset-password",
      "ysa-account-reset-submit",
      "ysa-account-reset-cancel",
      // Sessions pause/resume
      "ysa-sessions-section",
      "ysa-session-id",
      "ysa-session-pause",
      "ysa-session-resume",
      "ysa-sessions-status",
      // Support mode
      "ysa-support-toggle",
      "ysa-support-leads",
      // System health + audit
      "ysa-system-health-section",
      "ysa-health-db",
      "ysa-health-schema",
      "ysa-health-redis",
      "ysa-health-uptime",
      "ysa-health-version",
      "ysa-health-refresh",
      "ysa-health-status",
      "ysa-audit-section",
      "ysa-audit-list",
      "ysa-audit-refresh",
      "ysa-audit-status",
    ];
    for (const id of ids) expect(html, `missing id ${id}`).toContain(`id="${id}"`);
    const monthInput = html.match(/<input[^>]*id="ysa-usage-month"[^>]*>/)?.[0];
    expect(monthInput).toBeTruthy();
    expect(monthInput).toContain('type="month"');
  });

  it("keeps the existing sections in their required relative order", () => {
    expect(html.indexOf('id="ysa-analytics-section"')).toBeLessThan(html.indexOf('id="ysa-clients-section"'));
    expect(html.indexOf('id="ysa-clients-section"')).toBeLessThan(html.indexOf('id="ysa-settings-section"'));
    expect(html.indexOf('id="ysa-ai-usage-section"')).toBeLessThan(html.indexOf('id="ysa-ai-providers-section"'));
    // Clients panel order: clients, accounts, sessions, settings, channels, knowledge, support.
    expect(html.indexOf('id="ysa-clients-section"')).toBeLessThan(html.indexOf('id="ysa-accounts-section"'));
    expect(html.indexOf('id="ysa-accounts-section"')).toBeLessThan(html.indexOf('id="ysa-sessions-section"'));
    expect(html.indexOf('id="ysa-sessions-section"')).toBeLessThan(html.indexOf('id="ysa-settings-section"'));
    expect(html.indexOf('id="ysa-settings-section"')).toBeLessThan(html.indexOf('id="ysa-channels-section"'));
    expect(html.indexOf('id="ysa-channels-section"')).toBeLessThan(html.indexOf('id="ysa-knowledge-section"'));
    expect(html.indexOf('id="ysa-knowledge-section"')).toBeLessThan(html.indexOf('id="ysa-support-toggle"'));
  });

  it("collapses the AI provider create/edit form inside a details block without open", () => {
    const detailsTag = html.match(/<details[^>]*id="ysa-ai-provider-advanced"[^>]*>/)?.[0];
    expect(detailsTag).toBeTruthy();
    expect(detailsTag).not.toMatch(/\bopen\b/);
    const detailsStart = html.indexOf(detailsTag);
    const formIndex = html.indexOf('id="ysa-ai-provider-form"');
    const detailsEnd = html.indexOf("</details>", detailsStart);
    expect(formIndex).toBeGreaterThan(detailsStart);
    expect(formIndex).toBeLessThan(detailsEnd);
    expect(html).toContain('data-i18n="admin.models.advanced"');
  });

  it("ships no inline event handlers and loads platform-i18n before the module script", () => {
    expect(html).not.toMatch(/\son(click|change|input|submit|load|error)\s*=/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).toContain('<script src="/platform-i18n.js"></script>');
    expect(html.indexOf("/platform-i18n.js")).toBeLessThan(html.indexOf('src="/admin.js"'));
    expect(html).toContain('data-page="admin"');
    expect(html).toContain('lang="ar"');
    expect(html).toContain('dir="rtl"');
  });

  it("wires the admin script to the Task 3, usage, overview, health and audit endpoints", () => {
    expect(script).toContain("/api/admin/usage/monthly");
    expect(script).toContain("/api/admin/overview");
    expect(script).toContain("/api/admin/health");
    expect(script).toContain("/api/admin/audit");
    // Task 3 account endpoints (tenant path param + :userId routes).
    expect(script).toMatch(/\/api\/admin\/tenants\/\$\{encodeURIComponent\([^)]+\)\}\/accounts/);
    expect(script).toMatch(/\/api\/admin\/accounts\/\$\{encodeURIComponent\([^)]+\)\}\/reset-password/);
    expect(script).toMatch(/\/api\/admin\/accounts\/\$\{encodeURIComponent\([^)]+\)\}\/set-status/);
    // Session pause/resume with the admin actor.
    expect(script).toMatch(/\/sessions\/\$\{encodeURIComponent\(sessionId\)\}\/\$\{action\}/);
    expect(script).toContain('by: "admin"');
    // Nav + support-mode switching.
    expect(script).toContain("data-admin-panel");
    expect(script).toContain("data-admin-section");
    expect(script).toContain("showAdminSection");
    expect(script).toContain("toggleSupportMode");
    // Account data is escaped, never interpolated raw.
    expect(script).toContain("escapeHtml(account.email");
    expect(script).toContain("renderTenantAccounts");
    expect(script).toContain("loadTenantAccounts");
  });
});

// ---- Task 8: admin i18n contract -------------------------------------------

/** Load the shared bilingual dictionary with the admin page metadata. */
function loadAdminDictionary() {
  const code = readFileSync(new URL("../public/platform-i18n.js", import.meta.url), "utf8");
  const document = {
    readyState: "complete",
    documentElement: { lang: "ar", dir: "rtl", dataset: { page: "admin" } },
    body: { classList: { remove() {} } },
    title: "",
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  const storage = new Map();
  const window = {
    document,
    localStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      setItem(key, value) {
        storage.set(key, String(value));
      },
    },
    addEventListener() {},
  };
  const sandbox = { window, document, console, CustomEvent: class {} };
  vm.runInNewContext(code, sandbox, { filename: "public/platform-i18n.js" });
  return window.ysSiteTranslations;
}

describe("Task 8 admin i18n contract", () => {
  const translations = loadAdminDictionary();
  const adminHtml = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
  const adminJs = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");

  function referencedKeys() {
    const keys = new Set();
    for (const match of adminHtml.matchAll(/data-i18n="(admin\.[A-Za-z0-9_.-]+)"/g)) {
      keys.add(match[1]);
    }
    for (const match of adminJs.matchAll(/["'](admin\.[A-Za-z0-9_.-]+)["']/g)) {
      keys.add(match[1]);
    }
    return keys;
  }

  it("resolves every referenced admin.* key in both languages", () => {
    const keys = referencedKeys();
    expect(keys.size).toBeGreaterThan(10);
    for (const key of keys) {
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("registers the admin page metadata in both languages", () => {
    // The dictionary loads with data-page="admin"; the title keeps the sales
    // dashboard meaning in Arabic and carries an English counterpart.
    expect(typeof translations.ar).toBe("object");
    const html = adminHtml;
    expect(html).toContain("لوحة تحكم المبيعات");
  });

  it("covers the Task 5 add-models flow keys in both languages", () => {
    // Every user-facing string of the add-models flow (preset select →
    // discover → ticks + purpose selects → batch submit) has ar + en keys.
    const requiredKeys = [
      "admin.models.add.title",
      "admin.models.add.preset",
      "admin.models.add.name",
      "admin.models.add.apiKey",
      "admin.models.add.baseUrl",
      "admin.models.add.discover",
      "admin.models.add.discovering",
      "admin.models.add.submit",
      "admin.models.add.saving",
      "admin.models.add.added",
      "admin.models.add.partialFailed",
      "admin.models.add.discoveredEmpty",
      "admin.models.add.keyRequired",
      "admin.models.add.nameRequired",
      "admin.models.add.baseUrlRequired",
      "admin.models.add.selectRequired",
      "admin.models.add.noTenant",
      "admin.models.add.discoverError",
      "admin.models.add.error",
      "admin.models.add.purposeLabel",
      "admin.models.purpose.fast",
      "admin.models.purpose.strong",
    ];
    for (const key of requiredKeys) {
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });
});

// ---- Task 8: Accounts panel behavior (Task 3 endpoint contract) -------------

class AccountsFakeElement {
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
    this._value = String(value ?? "");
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

function accountsJsonResponse(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

function createAccountsHarness(fetchImplementation) {
  const adminSource = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
  const executableAdminSource = adminSource.replace(
    /const authed = await ensureAuthed\(\);[\s\S]*$/,
    `globalThis.__adminTest = {
      state,
      el,
      loadTenantAccounts: typeof loadTenantAccounts === "function" ? loadTenantAccounts : undefined,
      renderTenantAccounts: typeof renderTenantAccounts === "function" ? renderTenantAccounts : undefined,
      createTenantAccount: typeof createTenantAccount === "function" ? createTenantAccount : undefined,
      startAccountReset: typeof startAccountReset === "function" ? startAccountReset : undefined,
      submitAccountReset: typeof submitAccountReset === "function" ? submitAccountReset : undefined,
      cancelAccountReset: typeof cancelAccountReset === "function" ? cancelAccountReset : undefined,
      setAccountStatus: typeof setAccountStatus === "function" ? setAccountStatus : undefined,
      loadUsageMonthly: typeof loadUsageMonthly === "function" ? loadUsageMonthly : undefined,
      renderUsageMonthly: typeof renderUsageMonthly === "function" ? renderUsageMonthly : undefined,
      loadOverview: typeof loadOverview === "function" ? loadOverview : undefined,
      renderOverview: typeof renderOverview === "function" ? renderOverview : undefined,
      showAdminSection: typeof showAdminSection === "function" ? showAdminSection : undefined,
      loadTenantGaps: typeof loadTenantGaps === "function" ? loadTenantGaps : undefined,
      renderTenantGaps: typeof renderTenantGaps === "function" ? renderTenantGaps : undefined,
      startGapClose: typeof startGapClose === "function" ? startGapClose : undefined,
      closeKnowledgeGapAnswer:
        typeof closeKnowledgeGapAnswer === "function" ? closeKnowledgeGapAnswer : undefined,
    };`,
  );
  const elements = new Map();
  const document = {
    body: new AccountsFakeElement("body"),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new AccountsFakeElement(id));
      return elements.get(id);
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return new AccountsFakeElement(tag);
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

describe("Task 8 accounts panel behavior", () => {
  const task3Accounts = [
    {
      id: "u-1",
      email: '<img src=x onerror="alert(1)">@evil.test',
      status: "active",
      createdAt: "2026-12-01T00:00:00.000Z",
      lastLoginAt: "2026-12-20T10:00:00.000Z",
    },
    {
      id: "u-2",
      email: "second@x.test",
      status: "disabled",
      createdAt: "2026-12-02T00:00:00.000Z",
      lastLoginAt: null,
    },
  ];

  function accountsFetch(overrides = {}) {
    return async (url, options = {}) => {
      if (overrides[url]) return overrides[url];
      if (url === "/api/admin/tenants/tenant-x/accounts" && !options.method) {
        return accountsJsonResponse({ accounts: task3Accounts });
      }
      if (url === "/api/admin/tenants/tenant-x/accounts" && options.method === "POST") {
        return accountsJsonResponse(
          { account: { id: "u-3", email: "new@x.test", status: "active", createdAt: null, lastLoginAt: null } },
          201,
        );
      }
      if (url === "/api/admin/accounts/u-2/reset-password" && options.method === "POST") {
        return accountsJsonResponse({ ok: true, account: { ...task3Accounts[1] } });
      }
      if (url === "/api/admin/accounts/u-2/set-status" && options.method === "POST") {
        return accountsJsonResponse({ ok: true, account: { ...task3Accounts[1], status: "active" } });
      }
      throw new Error(`Unexpected request: ${url}`);
    };
  }

  it("renders Task 3 accounts with escaped emails and status labels", async () => {
    const { api, fetchMock } = createAccountsHarness(accountsFetch());
    expect(api.loadTenantAccounts).toBeTypeOf("function");
    await api.loadTenantAccounts("tenant-x");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/tenants/tenant-x/accounts",
      expect.objectContaining({ credentials: "include" }),
    );
    const listHtml = api.el.accountsList.innerHTML;
    // API-sourced email is escaped, never interpolated raw.
    expect(listHtml).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;@evil.test");
    expect(listHtml).not.toContain('<img src=x');
    expect(listHtml).toContain("second@x.test");
    expect(listHtml).toContain("نشط");
    expect(listHtml).toContain("موقوف");
    expect(listHtml).toContain('data-account-reset="u-1"');
    // Disabled account offers re-enable.
    expect(listHtml).toContain('data-account-status="u-2"');
    expect(listHtml).toContain('data-next-status="active"');
  });

  it("creates an account via POST and reloads the list", async () => {
    const { api, fetchMock } = createAccountsHarness(accountsFetch());
    await api.loadTenantAccounts("tenant-x");
    api.state.accountsTenantId = "tenant-x";
    api.el.accountEmail.value = "new@x.test";
    api.el.accountPassword.value = "strong-pass-123";

    expect(api.createTenantAccount).toBeTypeOf("function");
    const ok = await api.createTenantAccount();
    expect(ok).toBe(true);

    const postCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/admin/tenants/tenant-x/accounts" && options?.method === "POST",
    );
    expect(postCall).toBeTruthy();
    expect(JSON.parse(postCall[1].body)).toEqual({ email: "new@x.test", password: "strong-pass-123" });
    // List reloaded after the mutation.
    const getCalls = fetchMock.mock.calls.filter(
      ([url, options]) => url === "/api/admin/tenants/tenant-x/accounts" && !options?.method,
    );
    expect(getCalls.length).toBeGreaterThanOrEqual(2);
    // Form cleared.
    expect(api.el.accountEmail.value).toBe("");
    expect(api.el.accountPassword.value).toBe("");
  });

  it("shows the Arabic EMAIL_TAKEN error without reloading", async () => {
    const { api, fetchMock } = createAccountsHarness(
      accountsFetch({
        "/api/admin/tenants/tenant-x/accounts": accountsJsonResponse(
          { error: { code: "EMAIL_TAKEN", message: "البريد الإلكتروني مستخدم بالفعل" } },
          409,
        ),
      }),
    );
    api.state.accountsTenantId = "tenant-x";
    api.el.accountEmail.value = "dup@x.test";
    api.el.accountPassword.value = "strong-pass-123";
    const ok = await api.createTenantAccount();
    expect(ok).toBe(false);
    expect(api.el.accountsStatus.textContent).toContain("البريد الإلكتروني مستخدم بالفعل");
  });

  it("resets a password and toggles account status through the :userId routes", async () => {
    const { api, fetchMock } = createAccountsHarness(accountsFetch());
    await api.loadTenantAccounts("tenant-x");

    expect(api.startAccountReset).toBeTypeOf("function");
    api.startAccountReset("u-2");
    expect(api.el.accountResetBox.hidden).toBe(false);
    expect(api.el.accountResetTarget.textContent).toBe("second@x.test");
    api.el.accountResetPassword.value = "new-pass-123";
    const resetOk = await api.submitAccountReset();
    expect(resetOk).toBe(true);
    const resetCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/admin/accounts/u-2/reset-password" && options?.method === "POST",
    );
    expect(resetCall).toBeTruthy();
    expect(JSON.parse(resetCall[1].body)).toEqual({ password: "new-pass-123" });
    // Reset box closed after success.
    expect(api.el.accountResetBox.hidden).toBe(true);

    expect(api.setAccountStatus).toBeTypeOf("function");
    const statusOk = await api.setAccountStatus("u-2", "active");
    expect(statusOk).toBe(true);
    const statusCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/admin/accounts/u-2/set-status" && options?.method === "POST",
    );
    expect(statusCall).toBeTruthy();
    expect(JSON.parse(statusCall[1].body)).toEqual({ status: "active" });
  });

  it("renders the monthly usage table with escaped tenant names and daily caps", async () => {
    const { api } = createAccountsHarness(async (url) => {
      if (url.startsWith("/api/admin/usage/monthly")) {
        return accountsJsonResponse({
          month: "2026-12",
          tenants: [
            {
              tenantId: "tenant-a",
              tenantName: '<script>alert("x")</script> Co',
              tokens: 160,
              messages: 4,
              cost: 0.8,
              byProvider: { openai: 130, groq: 30 },
              dailyCap: { tokensLimit: 100000, messagesLimit: 500 },
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.usageMonthly = null;
    expect(api.loadUsageMonthly).toBeTypeOf("function");
    await api.loadUsageMonthly();
    const body = api.el.usageBody.innerHTML;
    expect(body).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Co");
    expect(body).not.toContain("<script>");
    expect(body).toContain("160");
    expect(body).toContain("100000 / 500");
    expect(body).toContain("openai: 130");
  });

  it("renders overview cards from the overview endpoint", async () => {
    const { api } = createAccountsHarness(async (url) => {
      if (url === "/api/admin/overview") {
        return accountsJsonResponse({
          activeTenants: 4,
          leadsToday: 12,
          hotLeadsToday: 3,
          providers: { total: 3, enabled: 2 },
          dbConnected: true,
          schemaVersion: 7,
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    expect(api.loadOverview).toBeTypeOf("function");
    await api.loadOverview();
    expect(api.el.ovActiveTenants.textContent).toBe("4");
    expect(api.el.ovLeadsToday.textContent).toBe("12");
    expect(api.el.ovHotToday.textContent).toBe("3");
    expect(api.el.ovProviders.textContent).toBe("2 / 3");
    expect(api.el.ovSchema.textContent).toBe("7");
  });
});

// ---- Task 11: knowledge gaps panel + rate-limited events column --------------

describe("Task 11 admin gaps panel behavior", () => {
  const gapsFixture = {
    gaps: [
      {
        id: "gap-1",
        tenantId: "tenant-x",
        question: "بتقبلو تقسيط؟",
        answer: null,
        status: "open",
        channel: "web",
        leadId: null,
        conversationId: null,
        answeredBy: null,
        closedAt: null,
        createdAt: "2026-12-20T10:00:00.000Z",
      },
      {
        id: "gap-2",
        tenantId: "tenant-x",
        question: "إيه مواعيد العمل؟",
        answer: "من 9 لـ 5",
        status: "closed",
        channel: "web",
        leadId: null,
        conversationId: null,
        answeredBy: "admin",
        closedAt: "2026-12-21T10:00:00.000Z",
        createdAt: "2026-12-19T10:00:00.000Z",
      },
    ],
    // opened 2 / closed 1 / open 1, avg 24h over the closed one.
    summary: { opened: 2, closed: 1, open: 1, avgTimeToAnswerMs: 86400000 },
  };

  function gapsFetch(overrides = {}) {
    return async (url, options = {}) => {
      if (overrides[url]) return overrides[url];
      if (url === "/api/admin/knowledge-gaps?tenantId=tenant-x" && !options.method) {
        return accountsJsonResponse(gapsFixture);
      }
      if (url === "/api/admin/knowledge-gaps/gap-1/close" && options.method === "POST") {
        return accountsJsonResponse({
          gap: { ...gapsFixture.gaps[0], status: "closed", answer: JSON.parse(options.body).answer },
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    };
  }

  it("renders open/closed counts, average time-to-answer and the gap list", async () => {
    const { api, fetchMock } = createAccountsHarness(gapsFetch());
    expect(api.loadTenantGaps).toBeTypeOf("function");
    await api.loadTenantGaps("tenant-x");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/knowledge-gaps?tenantId=tenant-x",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(api.el.gapsOpen.textContent).toBe("1");
    expect(api.el.gapsClosed.textContent).toBe("1");
    // avgTimeToAnswerMs 86400000 renders as 24 hours, never a raw millisecond
    // dump and never a fabricated number.
    expect(api.el.gapsAvg.textContent).toContain("24");
    const listHtml = api.el.gapsList.innerHTML;
    expect(listHtml).toContain("بتقبلو تقسيط؟");
    expect(listHtml).toContain("من 9 لـ 5");
    // Only the open gap offers the inline answer action.
    expect(listHtml).toContain('data-gap-answer="gap-1"');
    expect(listHtml).not.toContain('data-gap-answer="gap-2"');
  });

  it("closes a gap through the admin close API and reloads the list", async () => {
    const { api, fetchMock } = createAccountsHarness(gapsFetch());
    await api.loadTenantGaps("tenant-x");
    expect(api.startGapClose).toBeTypeOf("function");
    api.startGapClose("gap-1");
    api.el.gapsAnswer.value = "أيوه، لـ 10 سنين";
    expect(api.closeKnowledgeGapAnswer).toBeTypeOf("function");
    const ok = await api.closeKnowledgeGapAnswer();
    expect(ok).toBe(true);

    const postCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/admin/knowledge-gaps/gap-1/close" && options?.method === "POST",
    );
    expect(postCall).toBeTruthy();
    expect(JSON.parse(postCall[1].body)).toEqual({ answer: "أيوه، لـ 10 سنين" });
    // The tenant's gaps were re-fetched after the close.
    const getCalls = fetchMock.mock.calls.filter(
      ([url, options]) => url === "/api/admin/knowledge-gaps?tenantId=tenant-x" && !options?.method,
    );
    expect(getCalls.length).toBeGreaterThanOrEqual(2);
    // The answer form was cleared after success.
    expect(api.el.gapsAnswer.value).toBe("");
  });

  it("refuses to close without a selected gap or with an empty answer", async () => {
    const { api, fetchMock } = createAccountsHarness(gapsFetch());
    await api.loadTenantGaps("tenant-x");

    api.state.gapsAnswerGapId = "";
    expect(await api.closeKnowledgeGapAnswer()).toBe(false);
    api.startGapClose("gap-1");
    api.el.gapsAnswer.value = "   ";
    expect(await api.closeKnowledgeGapAnswer()).toBe(false);
    expect(
      fetchMock.mock.calls.some(([, options]) => options?.method === "POST"),
    ).toBe(false);
  });

  it("renders the rate-limited events column from the monthly usage payload", async () => {
    const { api } = createAccountsHarness(async (url) => {
      if (url.startsWith("/api/admin/usage/monthly")) {
        return accountsJsonResponse({
          month: "2026-12",
          tenants: [
            {
              tenantId: "tenant-a",
              tenantName: "Tenant A",
              tokens: 165,
              messages: 4,
              cost: 0.85,
              byProvider: { openai: 130 },
              rateLimitedEvents: 12,
              dailyCap: { tokensLimit: 100000, messagesLimit: 500 },
            },
            {
              tenantId: "tenant-b",
              tenantName: "Tenant B",
              tokens: 25,
              messages: 1,
              cost: 0.125,
              byProvider: {},
              // No rateLimitedEvents key at all — renders as 0 honestly.
              dailyCap: { tokensLimit: 100000, messagesLimit: 500 },
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    api.state.usageMonthly = null;
    await api.loadUsageMonthly();
    const body = api.el.usageBody.innerHTML;
    const rows = body.split("<tr>").slice(1);
    expect(rows).toHaveLength(2);
    const lastCellOf = (rowHtml) => {
      const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
      return cells[cells.length - 1];
    };
    expect(lastCellOf(rows[0])).toBe("12");
    expect(lastCellOf(rows[1])).toBe("0");
  });
});

describe("Task 11 admin markup and i18n contract", () => {
  const adminHtml = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
  const adminJs = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");

  it("ships the gaps panel markup and the rate-limited events column header", () => {
    const ids = [
      "ysa-gaps-section",
      "ysa-gaps-status",
      "ysa-gaps-tenant",
      "ysa-gaps-open",
      "ysa-gaps-closed",
      "ysa-gaps-avg",
      "ysa-gaps-list",
      "ysa-gaps-close-form",
      "ysa-gaps-close-target",
      "ysa-gaps-answer",
      "ysa-gaps-close-submit",
    ];
    for (const id of ids) expect(adminHtml, `missing id ${id}`).toContain(`id="${id}"`);
    expect(adminHtml).toContain('data-i18n="admin.gaps.title"');
    expect(adminHtml).toContain('data-i18n="admin.usage.rateLimited"');
    // The gaps panel lives in the Clients panel between knowledge and support
    // mode, keeping the section order contract intact.
    expect(adminHtml.indexOf('id="ysa-knowledge-section"')).toBeLessThan(
      adminHtml.indexOf('id="ysa-gaps-section"'),
    );
    expect(adminHtml.indexOf('id="ysa-gaps-section"')).toBeLessThan(
      adminHtml.indexOf('id="ysa-support-toggle"'),
    );
  });

  it("wires the gaps panel to the admin knowledge-gap endpoints", () => {
    expect(adminJs).toContain("/api/admin/knowledge-gaps?tenantId=");
    expect(adminJs).toMatch(/\/api\/admin\/knowledge-gaps\/\$\{encodeURIComponent\([^)]+\)\}\/close/);
  });

  it("covers every new admin.* key in both languages", () => {
    const translations = loadAdminDictionary();
    const requiredKeys = [
      "admin.gaps.title",
      "admin.gaps.tenant",
      "admin.gaps.open",
      "admin.gaps.closed",
      "admin.gaps.avgTime",
      "admin.gaps.question",
      "admin.gaps.answer",
      "admin.gaps.status",
      "admin.gaps.actions",
      "admin.gaps.statusOpen",
      "admin.gaps.statusClosed",
      "admin.gaps.answerAction",
      "admin.gaps.empty",
      "admin.gaps.loading",
      "admin.gaps.error",
      "admin.gaps.closeTitle",
      "admin.gaps.answerLabel",
      "admin.gaps.closeSubmit",
      "admin.gaps.closeDone",
      "admin.gaps.closeError",
      "admin.gaps.needGap",
      "admin.gaps.answerRequired",
      "admin.gaps.notFound",
      "admin.gaps.avgHours",
      "admin.gaps.avgMinutes",
      "admin.gaps.avgSeconds",
      "admin.usage.rateLimited",
    ];
    for (const key of requiredKeys) {
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });
});
