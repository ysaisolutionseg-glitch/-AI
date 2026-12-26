import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import {
  createNotification,
  createTenant,
  createTenantUser,
  resetMockDb,
  saveConversation,
  saveLead,
} from "./helpers/mock-db.js";
import { createSessionToken, getPortalCookieName, hashPassword } from "../lib/portal-auth.js";
import { buildAnalyticsOverview } from "../lib/analytics-report.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";
const DOM_TENANT = "tenant-dom";
const DOM_TENANT_NAME = '<img src=x onerror="alert(1)">Dom Co';
const DOM_PASSWORD = "portal-pass-123";
const SECTIONS = [
  "overview",
  "leads",
  "analytics",
  "knowledge",
  "widget",
  "notifications",
  "settings",
];

let server;
let baseUrl;
let cookieA;
let cookieB;

function portalCookieFor(user) {
  return `${getPortalCookieName()}=${createSessionToken({ id: user.id, tenantId: user.tenantId })}`;
}

async function getApi(pathname, cookie) {
  const res = await fetch(`${baseUrl}${pathname}`, cookie ? { headers: { cookie } } : undefined);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

beforeAll(async () => {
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

beforeEach(async () => {
  resetMockDb();

  await createTenant({ id: TENANT_A, name: "Tenant A", slug: "tenant-a", templateId: "realestate" });
  await createTenant({ id: TENANT_B, name: "Tenant B", slug: "tenant-b", templateId: "realestate" });

  // Portal sessions are minted directly from the tenant users (the login
  // route itself is covered by tests/portal-login.test.js).
  const userA = await createTenantUser({
    tenantId: TENANT_A,
    email: "owner@a.com",
    passwordHash: "hash-a",
  });
  const userB = await createTenantUser({
    tenantId: TENANT_B,
    email: "owner@b.com",
    passwordHash: "hash-b",
  });
  cookieA = portalCookieFor(userA);
  cookieB = portalCookieFor(userB);

  await saveLead({
    tenantId: TENANT_A,
    name: "A Hot Lead",
    phone: "01000000001",
    classification: "Hot",
    status: "new",
    score: 80,
    source: "chat",
    location: "القاهرة",
  });
  await saveLead({
    tenantId: TENANT_A,
    name: "A Warm Lead",
    phone: "01000000002",
    classification: "Warm",
    status: "contacted",
    score: 40,
    source: "widget",
    location: "الجيزة",
  });
  await saveLead({
    tenantId: TENANT_A,
    name: "A Cold Lead",
    phone: "01000000003",
    classification: "Cold",
    status: "new",
    score: 20,
    source: "chat",
    location: "طنطا",
  });
  await saveLead({
    tenantId: TENANT_B,
    name: "B Hot Lead",
    phone: "01000000004",
    classification: "Hot",
    status: "new",
    score: 90,
    source: "chat",
    location: "الإسكندرية",
  });
});

// ---- Minimal DOM used by the portal SPA (mirrors tests/frontend-widget.test.js)

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this._listeners = {};
    this._text = "";
    this._html = "";
    this._classes = new Set();
    this.style = {
      _properties: {},
      setProperty(name, value) {
        this._properties[name] = String(value);
      },
      getPropertyValue(name) {
        return this._properties[name] || "";
      },
    };
    this.hidden = false;
    this.value = "";
    this.disabled = false;
    this.files = null;
    this.src = "";
    this.type = "";
    this.id = "";
    this.dataset = {};
    const self = this;
    this.classList = {
      add(c) {
        self._classes.add(c);
      },
      remove(c) {
        self._classes.delete(c);
      },
      contains(c) {
        return self._classes.has(c);
      },
      toggle(c, force) {
        const on = force === undefined ? !self._classes.has(c) : !!force;
        if (on) self._classes.add(c);
        else self._classes.delete(c);
        return on;
      },
    };
  }
  set className(v) {
    this._classes = new Set(String(v || "").split(/\s+/).filter(Boolean));
  }
  get className() {
    return Array.from(this._classes).join(" ");
  }
  set textContent(v) {
    this._text = String(v == null ? "" : v);
    this.children = [];
  }
  get textContent() {
    return this._text;
  }
  set innerHTML(v) {
    this._html = String(v == null ? "" : v);
  }
  get innerHTML() {
    return this._html;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
  }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  removeAttribute(k) {
    delete this.attributes[k];
  }
  hasAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    (this._listeners[type] || (this._listeners[type] = [])).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners[type] || [];
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  querySelector(selector) {
    return findElement(this, selector);
  }
  querySelectorAll(selector) {
    return findAllElements(this, selector);
  }
  closest() {
    return null;
  }
}

function matches(el, selector) {
  if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
  if (selector.startsWith("#")) return el.id === selector.slice(1);
  const attr = selector.match(/^\[([A-Za-z-]+)="([^"]*)"\]$/);
  if (attr) return el.getAttribute(attr[1]) === attr[2];
  return el.tagName.toLowerCase() === selector.toLowerCase();
}

function findElement(root, selector) {
  for (const child of root.children) {
    if (matches(child, selector)) return child;
    const found = findElement(child, selector);
    if (found) return found;
  }
  return null;
}

function findAllElements(root, selector) {
  const out = [];
  for (const child of root.children) {
    if (matches(child, selector)) out.push(child);
    out.push(...findAllElements(child, selector));
  }
  return out;
}

function createFakeDom({ fetchImpl }) {
  const byId = new Map();
  const allElements = new Set();
  const intervals = new Map();
  let nextInterval = 1;

  const documentElement = new FakeElement("html");
  const document = {
    readyState: "complete",
    documentElement,
    body: new FakeElement("body"),
    title: "",
    activeElement: null,
    _listeners: {},
    createElement(tag) {
      const element = new FakeElement(tag);
      element.ownerDocument = document;
      allElements.add(element);
      return element;
    },
    // Auto-registering getElementById: the portal SPA looks up its static
    // skeleton by id, and the test harness does not parse index.html. Elements
    // the script creates itself (and stamps an id onto) are found first.
    getElementById(id) {
      if (byId.has(id)) return byId.get(id);
      for (const element of allElements) {
        if (element.id === id) {
          byId.set(id, element);
          return element;
        }
      }
      const element = new FakeElement("div");
      element.id = id;
      element.ownerDocument = document;
      byId.set(id, element);
      allElements.add(element);
      return element;
    },
    addEventListener(type, fn) {
      (document._listeners[type] || (document._listeners[type] = [])).push(fn);
    },
    dispatchEvent(event) {
      const listeners = document._listeners[event && event.type] || [];
      for (const fn of listeners) fn(event);
      return true;
    },
    querySelector(selector) {
      for (const element of allElements) {
        if (matches(element, selector)) return element;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      for (const element of allElements) {
        if (matches(element, selector)) out.push(element);
      }
      return out;
    },
  };

  const storage = new Map();
  const clipboardWrite = vi.fn(async () => {});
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
    navigator: { clipboard: { writeText: clipboardWrite } },
    addEventListener() {},
    setInterval(fn, ms) {
      const id = nextInterval++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn) {
      fn();
      return 0;
    },
    clearTimeout() {},
  };

  const sandbox = {
    window,
    document,
    console,
    fetch: fetchImpl || (() => Promise.reject(new Error("no fetch"))),
    navigator: window.navigator,
    localStorage: window.localStorage,
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    File,
    Blob,
    FormData,
    URL,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
  };
  return { sandbox, document, window, byId, intervals, clipboardWrite };
}

/** Load platform-i18n.js then portal.js into one fake-DOM sandbox. */
function loadPortal({ fetchImpl }) {
  const dom = createFakeDom({ fetchImpl });
  const i18nCode = fs.readFileSync(path.join(rootDir, "public/platform-i18n.js"), "utf8");
  vm.runInNewContext(i18nCode, dom.sandbox, { filename: "public/platform-i18n.js" });
  const portalCode = fs.readFileSync(path.join(rootDir, "public/portal/portal.js"), "utf8");
  vm.runInNewContext(portalCode, dom.sandbox, { filename: "public/portal/portal.js" });
  return { ...dom, portal: dom.window.YS_PORTAL };
}

/** fetch that delegates to the real server with a portal cookie attached. */
function serverFetch(cookie) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push(url);
    return fetch(`${baseUrl}${url}`, {
      ...options,
      headers: { ...(options.headers || {}), cookie },
    });
  };
  return { fetchImpl, calls };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function collectText(node) {
  if (!node) return "";
  let text = node.textContent || "";
  for (const child of node.children || []) {
    text += ` ${collectText(child)}`;
  }
  return text;
}

async function flush(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function statValue(dom, name) {
  const nodes = dom.document.querySelectorAll(`[data-portal-stat="${name}"]`);
  expect(nodes.length, `stat ${name} rendered`).toBeGreaterThan(0);
  return nodes[0];
}

/**
 * Seed a dedicated tenant for the DOM tests: valid branding config, two leads
 * (one with an HTML-shaped name for the escaping assertions), two unread
 * notifications, one catalogue upload and one manual Q&A entry.
 */
async function setupDomTenant() {
  await createTenant({
    id: DOM_TENANT,
    name: DOM_TENANT_NAME,
    slug: "tenant-dom",
    templateId: "realestate",
    config: {
      primaryColor: "#AABBCC",
      accentColor: "#123456",
      logo: "https://cdn.example.com/logo.png",
    },
  });
  const user = await createTenantUser({
    tenantId: DOM_TENANT,
    email: "dom@co.com",
    passwordHash: await hashPassword(DOM_PASSWORD),
  });
  const cookie = portalCookieFor(user);

  const hot = await saveLead({
    tenantId: DOM_TENANT,
    name: '<b onclick="x()">Ahmed</b>',
    phone: "01000000001",
    classification: "Hot",
    status: "new",
    score: 80,
    source: "chat",
    location: "القاهرة",
  });
  await saveLead({
    tenantId: DOM_TENANT,
    name: "Cold Customer",
    phone: "01000000002",
    classification: "Cold",
    status: "new",
    score: 20,
    source: "widget",
    location: "الجيزة",
  });
  await saveConversation(hot.id, DOM_TENANT, "user", "مرحبا");
  await saveConversation(hot.id, DOM_TENANT, "assistant", "أهلاً بيك");

  await createNotification({ tenantId: DOM_TENANT, type: "hot_lead", title: "عميل محتمل ساخن" });
  await createNotification({ tenantId: DOM_TENANT, type: "system", title: "تحديث نظام" });

  // One catalogue file + the protected manual Q&A file, through the real API.
  const uploadForm = new FormData();
  uploadForm.append(
    "file",
    new Blob([Buffer.from("name,availability\nشقة A,محجوز\n", "utf8")], { type: "text/csv" }),
    "dom-catalogue.csv",
  );
  const uploadRes = await fetch(`${baseUrl}/api/portal/knowledge/upload`, {
    method: "POST",
    headers: { cookie },
    body: uploadForm,
  });
  expect(uploadRes.status).toBe(201);
  const qaRes = await fetch(`${baseUrl}/api/portal/knowledge/qa`, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ question: "إيه مواعيد العمل؟", answer: "من 9 الصبح لـ 5 مساءً" }),
  });
  expect(qaRes.status).toBe(201);

  return { cookie, user };
}

// ---- (a) The served page: login first, no app data --------------------------

describe("GET /portal — portal page shell", () => {
  it("(a) serves the login-first page without any tenant data", async () => {
    const res = await fetch(`${baseUrl}/portal`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/html");
    const html = await res.text();
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('lang="ar"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('id="portal-login-form"');
    expect(html).toContain('id="portal-login-email"');
    expect(html).toContain('id="portal-login-password"');
    expect(html).toContain('id="portal-login-error"');
    // The app view exists but starts hidden; identity arrives only after auth.
    expect(html).toMatch(/id="portal-app-view"[^>]*\bhidden\b/);
    expect(html).toContain("/portal/portal.js");
    expect(html).toContain("/platform-i18n.js");
    // No tenant data is baked into the page — it is fetched after login.
    expect(html).not.toContain("Tenant A");
  });
});

// ---- (c) Branding endpoint validation ---------------------------------------

describe("GET /api/portal/branding — validated tenant identity", () => {
  it("(c) falls back to the platform palette for invalid colors and a javascript: logo", async () => {
    await createTenant({
      id: "tenant-bad",
      name: "Bad Branding Co",
      slug: "tenant-bad",
      config: {
        primaryColor: "javascript:alert(1)",
        accentColor: "red",
        logo: "javascript:alert(1)",
      },
    });
    const user = await createTenantUser({
      tenantId: "tenant-bad",
      email: "bad@co.com",
      passwordHash: "hash-bad",
    });
    const { status, body } = await getApi("/api/portal/branding", portalCookieFor(user));

    expect(status).toBe(200);
    expect(body).toEqual({
      companyName: "Bad Branding Co",
      logo: null,
      primaryColor: "#14b8a6",
      accentColor: "#f59e0b",
    });
  });

  it("(c) returns the platform defaults when the tenant configured nothing", async () => {
    const { status, body } = await getApi("/api/portal/branding", cookieA);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      companyName: "Tenant A",
      logo: null,
      primaryColor: "#14b8a6",
      accentColor: "#f59e0b",
    });
  });

  it("(c) returns valid hex colors and an https logo unchanged", async () => {
    await createTenant({
      id: "tenant-good",
      name: "Good Branding Co",
      slug: "tenant-good",
      config: {
        primaryColor: "#AABBCC",
        accentColor: "#123456",
        logo: "https://cdn.example.com/logo.png",
      },
    });
    const user = await createTenantUser({
      tenantId: "tenant-good",
      email: "good@co.com",
      passwordHash: "hash-good",
    });
    const { status, body } = await getApi("/api/portal/branding", portalCookieFor(user));

    expect(status).toBe(200);
    expect(body).toEqual({
      companyName: "Good Branding Co",
      logo: "https://cdn.example.com/logo.png",
      primaryColor: "#AABBCC",
      accentColor: "#123456",
    });
  });

  it("drops http:// and missing logos", async () => {
    await createTenant({
      id: "tenant-http",
      name: "Http Logo Co",
      slug: "tenant-http",
      config: { logo: "http://example.com/logo.png" },
    });
    const userHttp = await createTenantUser({
      tenantId: "tenant-http",
      email: "http@co.com",
      passwordHash: "hash-http",
    });
    const http = await getApi("/api/portal/branding", portalCookieFor(userHttp));
    expect(http.body.logo).toBe(null);

    // No logo key at all is also null (defaults merged in by the store).
    const missing = await getApi("/api/portal/branding", cookieB);
    expect(missing.body.logo).toBe(null);
  });

  it("falls back to the platform name for a blank tenant name", async () => {
    await createTenant({ id: "tenant-blank", name: "   ", slug: "tenant-blank" });
    const user = await createTenantUser({
      tenantId: "tenant-blank",
      email: "blank@co.com",
      passwordHash: "hash-blank",
    });
    const { body } = await getApi("/api/portal/branding", portalCookieFor(user));
    expect(body.companyName).toBe("YS Dalil");
  });

  it("(c) requires a portal session", async () => {
    const { status, body } = await getApi("/api/portal/branding");
    expect(status).toBe(401);
    expect(body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });

  it("never crosses tenants: each session sees only its own branding", async () => {
    await createTenant({
      id: "tenant-good",
      name: "Good Branding Co",
      slug: "tenant-good",
      config: { primaryColor: "#AABBCC", accentColor: "#123456" },
    });
    const user = await createTenantUser({
      tenantId: "tenant-good",
      email: "good@co.com",
      passwordHash: "hash-good",
    });
    const goodCookie = portalCookieFor(user);

    const fromA = await getApi("/api/portal/branding", cookieA);
    expect(fromA.body.companyName).toBe("Tenant A");
    expect(fromA.body.primaryColor).toBe("#14b8a6");

    const fromGood = await getApi("/api/portal/branding", goodCookie);
    expect(fromGood.body.companyName).toBe("Good Branding Co");
    expect(fromGood.body.primaryColor).toBe("#AABBCC");
  });
});

// ---- Tenant-scoped analytics -------------------------------------------------

describe("GET /api/portal/analytics — tenant-scoped overview", () => {
  it("answers 401 without a portal session", async () => {
    const { status, body } = await getApi("/api/portal/analytics");
    expect(status).toBe(401);
    expect(body.error.code).toBe("PORTAL_AUTH_REQUIRED");
  });

  it("scopes to the session tenant and ignores a tenantId query param", async () => {
    const { status, body } = await getApi(`/api/portal/analytics?tenantId=${TENANT_B}`, cookieA);

    expect(status).toBe(200);
    // Only tenant A's three leads count, never B's.
    expect(body.totals.leads).toBe(3);
    expect(body.totals.hot).toBe(1);

    const fromB = await getApi("/api/portal/analytics", cookieB);
    expect(fromB.body.totals.leads).toBe(1);
    expect(fromB.body.totals.hot).toBe(1);
  });

  it("clamps days and from/to exactly like the admin analytics range", async () => {
    const zero = await getApi("/api/portal/analytics?days=0", cookieA);
    expect(zero.body.range.days).toBe(30);
    expect(zero.body.byDay).toHaveLength(30);

    const garbage = await getApi("/api/portal/analytics?days=abc", cookieA);
    expect(garbage.body.range.days).toBe(30);

    const high = await getApi("/api/portal/analytics?days=999", cookieA);
    expect(high.body.range.days).toBe(365);
    expect(high.body.byDay).toHaveLength(365);

    const low = await getApi("/api/portal/analytics?days=-5", cookieA);
    expect(low.body.range.days).toBe(1);
    expect(low.body.byDay).toHaveLength(1);

    const explicit = await getApi("/api/portal/analytics?days=7&from=2026-12-01&to=2026-12-07", cookieA);
    expect(explicit.body.range).toEqual({ days: 7, from: "2026-12-01", to: "2026-12-07" });
  });

  it("returns the same shape as the admin analytics overview", async () => {
    const expected = buildAnalyticsOverview([], { days: 30 });
    const { status, body } = await getApi("/api/portal/analytics", cookieA);

    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(Object.keys(expected).sort());
    expect(Object.keys(body.range).sort()).toEqual(["days", "from", "to"]);
    expect(body.range.to).toBe(null);
    expect(body.totals).toMatchObject({ leads: 3, hot: 1, warm: 1, cold: 1 });
    expect(body.byClassification).toMatchObject({ Hot: 1, Warm: 1, Cold: 1 });
    expect(body.byDay).toHaveLength(30);
    expect(body.funnel.length).toBeGreaterThan(0);
  });
});

// ---- (a)(b)(f) portal.js DOM behaviour ---------------------------------------

describe("portal.js — DOM behaviour", () => {
  it("(a) unauthenticated: shows the login view and fetches no app data", async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url === "/api/portal/branding") {
        return jsonResponse(401, {
          error: { code: "PORTAL_AUTH_REQUIRED", message: "محتاج تسجيل دخول" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const dom = loadPortal({ fetchImpl });
    await dom.portal.boot;

    expect(dom.document.getElementById("portal-login-view").hidden).toBe(false);
    expect(dom.document.getElementById("portal-app-view").hidden).toBe(true);
    // The only request is the session probe — no section data was fetched.
    expect(calls).toEqual(["/api/portal/branding"]);
    expect(dom.document.getElementById("portal-overview-strip").children).toHaveLength(0);
    expect(dom.document.getElementById("portal-overview-strip").textContent).toBe("");
    expect(dom.document.getElementById("portal-leads-tbody").children).toHaveLength(0);
    expect(dom.document.getElementById("portal-notifications-list").children).toHaveLength(0);
    expect(dom.document.getElementById("portal-notif-badge").textContent).toBe("");
  });

  it("(a) shows the API's generic error on a failed login", async () => {
    const fetchImpl = async (url) => {
      if (url === "/api/portal/branding") {
        return jsonResponse(401, {
          error: { code: "PORTAL_AUTH_REQUIRED", message: "محتاج تسجيل دخول" },
        });
      }
      if (url === "/api/portal/login") {
        return jsonResponse(401, {
          error: { code: "INVALID_CREDENTIALS", message: "بيانات الدخول غير صحيحة" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const dom = loadPortal({ fetchImpl });
    await dom.portal.boot;

    dom.document.getElementById("portal-login-email").value = "owner@a.com";
    dom.document.getElementById("portal-login-password").value = "wrong-password";
    const form = dom.document.getElementById("portal-login-form");
    expect(form._listeners.submit).toBeTruthy();
    form._listeners.submit[0]({ preventDefault() {} });
    await flush();

    expect(dom.document.getElementById("portal-login-error").textContent).toBe("بيانات الدخول غير صحيحة");
    expect(dom.document.getElementById("portal-app-view").hidden).toBe(true);
  });

  it("(b) boots into the app view with tenant branding applied safely", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;

    expect(dom.document.getElementById("portal-app-view").hidden).toBe(false);
    expect(dom.document.getElementById("portal-login-view").hidden).toBe(true);

    // Colors go to CSS custom properties only — never raw HTML/CSS strings.
    const root = dom.document.documentElement;
    expect(root.style.getPropertyValue("--portal-primary")).toBe("#AABBCC");
    expect(root.style.getPropertyValue("--portal-accent")).toBe("#123456");

    // Company name via textContent (the tenant name is HTML-shaped on purpose).
    const brandName = dom.document.getElementById("portal-brand-name");
    expect(brandName.textContent).toBe(DOM_TENANT_NAME);
    expect(brandName.innerHTML).toBe("");
    expect(brandName.children.filter((child) => child.tagName === "IMG")).toHaveLength(0);

    // Logo only ever lands on an <img> src, https only.
    const logo = dom.document.getElementById("portal-brand-logo");
    expect(logo.src).toBe("https://cdn.example.com/logo.png");
    expect(logo.hidden).toBe(false);

    // Overview value strip renders from the real analytics + knowledge APIs.
    expect(dom.document.getElementById("portal-overview-strip").children.length).toBeGreaterThan(0);
    expect(statValue(dom, "today").textContent).toBe("2");
    expect(statValue(dom, "week").textContent).toBe("2");
    expect(statValue(dom, "hot").textContent).toBe("1");
    expect(statValue(dom, "warm").textContent).toBe("0");
    expect(statValue(dom, "cold").textContent).toBe("1");
    expect(statValue(dom, "knowledge-files").textContent).toBe("2");
    expect(statValue(dom, "knowledge-rows").textContent).toBe("2");
    expect(statValue(dom, "hot-rate").textContent).toBe("50%");
  });

  it("(b) renders leads as escaped textContent and opens the detail transcript", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("leads");

    const tbody = dom.document.getElementById("portal-leads-tbody");
    const rows = tbody.children.filter((child) => child.classList.contains("portal-lead-row"));
    expect(rows).toHaveLength(2);

    const nameCells = rows
      .map((row) => row.querySelector(".portal-lead-name-cell"))
      .filter(Boolean);
    expect(nameCells).toHaveLength(2);
    expect(nameCells.map((cell) => cell.textContent).sort()).toEqual([
      '<b onclick="x()">Ahmed</b>',
      "Cold Customer",
    ]);
    // API values are escaped: no innerHTML sink, no parsed element children.
    for (const cell of nameCells) {
      expect(cell.innerHTML).toBe("");
      expect(cell.children).toHaveLength(0);
    }
    expect(tbody.innerHTML).toBe("");

    // Score and classification badges carry the lead's real values.
    const hotRow = rows.find((row) => row.querySelector(".portal-badge-hot"));
    expect(hotRow).toBeTruthy();
    expect(hotRow.querySelector(".portal-badge-score").textContent).toBe("80");

    // Clicking a row opens the detail with the full transcript.
    hotRow._listeners.click[0]({});
    await flush();
    const detail = dom.document.getElementById("portal-lead-detail");
    expect(detail.hidden).toBe(false);
    const messages = dom.document.getElementById("portal-lead-detail-messages");
    expect(collectText(messages)).toContain("مرحبا");
    expect(collectText(messages)).toContain("أهلاً بيك");
    expect(messages.innerHTML).toBe("");
    expect(collectText(dom.document.getElementById("portal-lead-detail-attributes"))).toContain("01000000001");
  });

  it("(b) renders the analytics section from the tenant-scoped endpoint", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("analytics");

    expect(collectText(dom.document.getElementById("portal-analytics-daily"))).toContain("2");
    expect(collectText(dom.document.getElementById("portal-analytics-sources"))).toContain("chat");
    expect(collectText(dom.document.getElementById("portal-analytics-sources"))).toContain("widget");
    expect(collectText(dom.document.getElementById("portal-analytics-funnel"))).toBeTruthy();
    expect(collectText(dom.document.getElementById("portal-analytics-locations"))).toContain("القاهرة");
  });

  it("(f) lists knowledge files and hides delete for the manual Q&A file only", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("knowledge");

    // Reference ids from the API itself.
    const { body: knowledge } = await getApi("/api/portal/knowledge", cookie);
    const manual = knowledge.files.find(
      (file) => file.metadata && file.metadata.source === "manual",
    );
    const catalogue = knowledge.files.find((file) => file.name === "dom-catalogue.csv");
    expect(manual).toBeTruthy();
    expect(catalogue).toBeTruthy();

    const filesList = dom.document.getElementById("portal-knowledge-files");
    const items = filesList.children.filter((child) =>
      child.classList.contains("portal-file-item"),
    );
    expect(items).toHaveLength(2);

    const manualItem = items.find(
      (item) => item.getAttribute("data-file-id") === manual.id,
    );
    const catalogueItem = items.find(
      (item) => item.getAttribute("data-file-id") === catalogue.id,
    );
    expect(manualItem).toBeTruthy();
    expect(catalogueItem).toBeTruthy();

    // The manual file is shown but has NO delete control; it is labelled.
    expect(collectText(manualItem)).toContain("أسئلة وأجوبة يدوية");
    expect(manualItem.querySelector(".portal-file-delete")).toBe(null);
    expect(manualItem.querySelector(".portal-file-protected")).toBeTruthy();

    // A non-manual file does render a delete control.
    expect(catalogueItem.querySelector(".portal-file-delete")).toBeTruthy();
  });

  it("adds a manual Q&A entry through the form and re-fetches the list", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("knowledge");

    dom.document.getElementById("portal-knowledge-question").value = "إيه الميزانية المتاحة؟";
    dom.document.getElementById("portal-knowledge-answer").value = "من 2 لـ 5 مليون";
    const qaForm = dom.document.getElementById("portal-knowledge-qa-form");
    expect(qaForm._listeners.submit).toBeTruthy();
    qaForm._listeners.submit[0]({ preventDefault() {} });
    await flush();

    const { body } = await getApi("/api/portal/knowledge", cookie);
    const manual = body.files.find(
      (file) => file.metadata && file.metadata.source === "manual",
    );
    const manualRows = body.rows.filter((row) => row.fileId === manual.id);
    expect(
      manualRows.some((row) => row.data && row.data.question === "إيه الميزانية المتاحة؟"),
    ).toBe(true);
    expect(dom.document.getElementById("portal-knowledge-qa-status").textContent).toContain("اتحفظ");
  });

  it("runs the upload dry-run preview and confirm flow", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("knowledge");

    const fileInput = dom.document.getElementById("portal-knowledge-file");
    fileInput.files = [
      new File([Buffer.from("name,availability\nشقة B,متاح\n", "utf8")], "dom-upload.csv", {
        type: "text/csv",
      }),
    ];

    const dryBtn = dom.document.getElementById("portal-knowledge-dryrun");
    expect(dryBtn._listeners.click).toBeTruthy();
    dryBtn._listeners.click[0]({});
    await flush();
    const preview = dom.document.getElementById("portal-knowledge-preview");
    expect(collectText(preview)).toContain("مقبول");

    const confirmBtn = dom.document.getElementById("portal-knowledge-confirm");
    expect(confirmBtn._listeners.click).toBeTruthy();
    confirmBtn._listeners.click[0]({});
    await flush();
    expect(collectText(dom.document.getElementById("portal-knowledge-files"))).toContain("dom-upload.csv");
  });

  it("(b) shows the unread badge, notification list, mark-read and 30s polling; logout stops it", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;

    // Unread badge from unread-count.
    const badge = dom.document.getElementById("portal-notif-badge");
    expect(badge.textContent).toBe("2");
    expect(badge.hidden).toBe(false);

    await dom.portal.showSection("notifications");
    const list = dom.document.getElementById("portal-notifications-list");
    const items = list.children.filter((child) =>
      child.classList.contains("portal-notification"),
    );
    expect(items).toHaveLength(2);

    // Mark one read.
    const readBtn = items[0].querySelector(".portal-notification-read-btn");
    expect(readBtn).toBeTruthy();
    readBtn._listeners.click[0]({});
    await flush();
    expect(dom.document.getElementById("portal-notif-badge").textContent).toBe("1");

    // Polling: exactly one 30s interval, running silently.
    expect(dom.intervals.size).toBe(1);
    const [poll] = [...dom.intervals.values()];
    expect(poll.ms).toBe(30000);
    poll.fn();
    await flush();
    expect(dom.intervals.size).toBe(1);

    // Logout stops polling and returns to the login view, clearing sections.
    const logout = dom.document.getElementById("portal-logout");
    expect(logout._listeners.click).toBeTruthy();
    logout._listeners.click[0]({});
    await flush();
    expect(dom.intervals.size).toBe(0);
    expect(dom.document.getElementById("portal-app-view").hidden).toBe(true);
    expect(dom.document.getElementById("portal-login-view").hidden).toBe(false);
    expect(dom.document.getElementById("portal-leads-tbody").children).toHaveLength(0);
    expect(dom.document.getElementById("portal-notifications-list").children).toHaveLength(0);
  });

  it("renders the widget snippet, copies it, and saves origins", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("widget");

    const snippet = dom.document.getElementById("portal-widget-snippet");
    expect(snippet.textContent).toContain("data-bot-id");
    expect(snippet.textContent).toContain(DOM_TENANT);

    const copyBtn = dom.document.getElementById("portal-widget-copy");
    expect(copyBtn._listeners.click).toBeTruthy();
    copyBtn._listeners.click[0]({});
    await flush();
    expect(dom.clipboardWrite).toHaveBeenCalled();
    expect(String(dom.clipboardWrite.mock.calls[0][0])).toContain("data-bot-id");

    const originsInput = dom.document.getElementById("portal-widget-origins");
    expect(originsInput.value).toBe("");
    originsInput.value = "https://8.8.8.8";
    const saveBtn = dom.document.getElementById("portal-widget-save");
    expect(saveBtn._listeners.click).toBeTruthy();
    saveBtn._listeners.click[0]({});
    await flush();

    const { body: widget } = await getApi("/api/portal/widget", cookie);
    expect(widget.origins).toEqual(["https://8.8.8.8"]);
    expect(dom.document.getElementById("portal-widget-origins").value).toBe("https://8.8.8.8");
    expect(dom.document.getElementById("portal-widget-save-status").textContent).toContain("اتحفظ");
  });

  it("changes the password from the settings section", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;
    await dom.portal.showSection("settings");

    expect(dom.document.getElementById("portal-settings-company").textContent).toBe(DOM_TENANT_NAME);

    dom.document.getElementById("portal-settings-current").value = DOM_PASSWORD;
    dom.document.getElementById("portal-settings-new").value = "new-pass-456";
    const form = dom.document.getElementById("portal-settings-password-form");
    expect(form._listeners.submit).toBeTruthy();
    form._listeners.submit[0]({ preventDefault() {} });
    // The real change-password route runs two scrypt operations (verify the
    // current password + hash the new one — ~150ms idle, several times that
    // under full-suite worker load), so a fixed flush races the response.
    // Poll the status node until the flow settles instead; the assertion
    // below is unchanged and still fails when the flow never settles.
    const passwordStatus = dom.document.getElementById("portal-settings-password-status");
    for (let attempt = 0; attempt < 100 && !passwordStatus.textContent; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(passwordStatus.textContent).toContain("اتغيرت كلمة المرور");
  });

  it("re-renders dynamic labels when the language changes", async () => {
    const { cookie } = await setupDomTenant();
    const dom = loadPortal(serverFetch(cookie));
    await dom.portal.boot;

    const nav = dom.document.getElementById("portal-nav");
    expect(nav.children.length).toBe(SECTIONS.length);
    expect(collectText(nav)).toContain("نظرة عامة");

    // The shared i18n script owns the language switch and dispatches the event.
    const toggle = dom.document.getElementById("portal-language-toggle");
    expect(toggle._listeners.click).toBeTruthy();
    toggle._listeners.click[0]({});
    await flush();

    expect(dom.window.ysSiteTranslations.ar).toBeTruthy();
    expect(collectText(nav)).toContain("Overview");
    expect(collectText(nav)).not.toContain("نظرة عامة");
  });
});

// ---- Task 11: value snapshot strip + knowledge gaps panel ---------------------

describe("portal.js — value snapshot strip and knowledge gaps (Task 11)", () => {
  const VALUE_SNAPSHOT = {
    month: "2026-12",
    answeredInstantlyPct: 86,
    gapsOpened: 3,
    gapsClosed: 1,
    hotLeads: 2,
  };

  const GAPS_BODY = {
    gaps: [
      {
        id: "gap-open",
        tenantId: DOM_TENANT,
        question: "بتقبلو تقسيط كام سنة؟",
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
        id: "gap-closed",
        tenantId: DOM_TENANT,
        question: "إيه مواعيد العمل؟",
        answer: "من 9 لـ 5",
        status: "closed",
        channel: "web",
        leadId: null,
        conversationId: null,
        answeredBy: "dom@co.com",
        closedAt: "2026-12-21T10:00:00.000Z",
        createdAt: "2026-12-19T10:00:00.000Z",
      },
    ],
    summary: { opened: 2, closed: 1, open: 1, avgTimeToAnswerMs: 86400000 },
  };

  // A stub fetch that answers every endpoint the boot + overview + knowledge
  // flows touch, recording each call for the assertions below.
  function task11FetchImpl(calls) {
    return async (url, options = {}) => {
      calls.push({ url, options });
      if (url === "/api/portal/branding") {
        return jsonResponse(200, {
          companyName: DOM_TENANT_NAME,
          logo: null,
          primaryColor: "#AABBCC",
          accentColor: "#123456",
        });
      }
      if (url === "/api/portal/analytics") {
        return jsonResponse(200, {
          totals: { leads: 2, hot: 1, warm: 0, cold: 1, conversionRate: 50, hotRate: 50 },
          byDay: [],
          byClassification: { Hot: 1, Cold: 1 },
          bySource: {},
          funnel: [],
          topLocations: [],
        });
      }
      if (url === "/api/portal/knowledge") {
        return jsonResponse(200, { files: [], rows: [] });
      }
      if (url === "/api/portal/value-snapshot") {
        return jsonResponse(200, VALUE_SNAPSHOT);
      }
      if (url === "/api/portal/knowledge/gaps" && !options.method) {
        return jsonResponse(200, GAPS_BODY);
      }
      if (url === "/api/portal/knowledge/gaps/gap-open/close" && options.method === "POST") {
        return jsonResponse(200, {
          gap: { ...GAPS_BODY.gaps[0], status: "closed", answer: JSON.parse(options.body).answer },
        });
      }
      if (url === "/api/portal/notifications/unread-count") {
        return jsonResponse(200, { count: 0 });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
  }

  it("renders the four value-snapshot cards and the honest note from the new endpoint", async () => {
    const calls = [];
    const dom = loadPortal({ fetchImpl: task11FetchImpl(calls) });
    await dom.portal.boot;

    // The overview fetches the value snapshot alongside analytics + knowledge.
    expect(calls.some((call) => call.url === "/api/portal/value-snapshot")).toBe(true);

    expect(statValue(dom, "answered-instantly").textContent).toBe("86%");
    expect(statValue(dom, "gaps-opened").textContent).toBe("3");
    expect(statValue(dom, "gaps-closed").textContent).toBe("1");
    expect(statValue(dom, "hot-leads").textContent).toBe("2");

    // The honest note explains what the percentage is measured against —
    // verbatim, via textContent, never through a markup sink.
    const note = dom.document.getElementById("portal-value-note");
    expect(note.textContent).toBe("نسبة الإجابات الفورية من رسائل الذكاء الاصطناعي");
    expect(note.innerHTML).toBe("");
    expect(note.children).toHaveLength(0);
  });

  it("renders gaps as textContent only and closes one through the portal close API", async () => {
    const calls = [];
    const dom = loadPortal({ fetchImpl: task11FetchImpl(calls) });
    await dom.portal.boot;
    await dom.portal.showSection("knowledge");

    const gapsList = dom.document.getElementById("portal-knowledge-gaps");
    const items = gapsList.children.filter((child) => child.classList.contains("portal-gap-item"));
    expect(items).toHaveLength(2);
    expect(collectText(gapsList)).toContain("بتقبلو تقسيط كام سنة؟");
    expect(collectText(gapsList)).toContain("من 9 لـ 5");
    // No markup sink was used anywhere in the list.
    expect(gapsList.innerHTML).toBe("");

    // The open gap's answer button selects it for the close form.
    const openItem = items.find((item) => item.getAttribute("data-gap-id") === "gap-open");
    expect(openItem).toBeTruthy();
    const answerBtn = openItem.querySelector(".portal-gap-answer-btn");
    expect(answerBtn).toBeTruthy();
    answerBtn._listeners.click[0]({});
    expect(dom.document.getElementById("portal-knowledge-gap-target").textContent).toContain(
      "بتقبلو تقسيط كام سنة؟",
    );

    dom.document.getElementById("portal-knowledge-gap-answer").value = "لـ 10 سنين";
    const form = dom.document.getElementById("portal-knowledge-gap-form");
    expect(form._listeners.submit).toBeTruthy();
    form._listeners.submit[0]({ preventDefault() {} });
    await flush();

    const closeCall = calls.find(
      (call) => call.url === "/api/portal/knowledge/gaps/gap-open/close" && call.options?.method === "POST",
    );
    expect(closeCall).toBeTruthy();
    expect(JSON.parse(closeCall.options.body)).toEqual({ answer: "لـ 10 سنين" });
    // The gaps list was re-fetched after the close.
    const gapGets = calls.filter((call) => call.url === "/api/portal/knowledge/gaps" && !call.options?.method);
    expect(gapGets.length).toBeGreaterThanOrEqual(2);
    expect(dom.document.getElementById("portal-knowledge-gap-answer").value).toBe("");
  });

  it("refuses an empty answer without calling the close API", async () => {
    const calls = [];
    const dom = loadPortal({ fetchImpl: task11FetchImpl(calls) });
    await dom.portal.boot;
    await dom.portal.showSection("knowledge");

    const gapsList = dom.document.getElementById("portal-knowledge-gaps");
    const openItem = gapsList.children.find((child) => child.getAttribute("data-gap-id") === "gap-open");
    openItem.querySelector(".portal-gap-answer-btn")._listeners.click[0]({});
    dom.document.getElementById("portal-knowledge-gap-answer").value = "   ";
    const form = dom.document.getElementById("portal-knowledge-gap-form");
    form._listeners.submit[0]({ preventDefault() {} });
    await flush();

    expect(calls.some((call) => call.url.endsWith("/close"))).toBe(false);
    expect(dom.document.getElementById("portal-knowledge-gap-status").textContent).toBe(
      "الإجابة مطلوبة",
    );
  });
});

// ---- (d) Static source safety -------------------------------------------------

describe("portal.js — source safety", () => {
  const source = fs.readFileSync(path.join(rootDir, "public/portal/portal.js"), "utf8");

  it("(d) never inserts config or API values through HTML sinks", () => {
    expect(source).not.toMatch(/innerHTML/);
    expect(source).not.toMatch(/outerHTML/);
    expect(source).not.toMatch(/insertAdjacentHTML/);
    expect(source).not.toMatch(/document\.write/);
  });

  it("(d) applies branding colors only as CSS custom properties", () => {
    expect(source).toContain('.style.setProperty("--portal-primary"');
    expect(source).toContain('.style.setProperty("--portal-accent"');
  });

  it("(d) gates the tenant logo on an https:// prefix before touching img.src", () => {
    expect(source).toContain('startsWith("https://")');
  });
});

// ---- (e) i18n contract ----------------------------------------------------------

/** Load the shared bilingual dictionary without touching the DOM. */
function loadDictionary() {
  const code = fs.readFileSync(path.join(rootDir, "public/platform-i18n.js"), "utf8");
  const document = {
    readyState: "complete",
    documentElement: { lang: "ar", dir: "rtl", dataset: { page: "portal" } },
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

describe("portal i18n contract", () => {
  const translations = loadDictionary();
  const portalSource = fs.readFileSync(path.join(rootDir, "public/portal/portal.js"), "utf8");
  const portalHtml = fs.readFileSync(path.join(rootDir, "public/portal/index.html"), "utf8");

  function referencedKeys() {
    const keys = new Set();
    for (const match of portalSource.matchAll(/["'](portal\.[A-Za-z0-9_.-]+)["']/g)) {
      keys.add(match[1]);
    }
    for (const match of portalHtml.matchAll(/data-i18n="([^"]+)"/g)) {
      keys.add(match[1]);
    }
    for (const match of portalHtml.matchAll(/data-i18n-attr="([^"]+)"/g)) {
      for (const binding of match[1].split(",")) {
        const key = binding.trim().split(":")[1];
        if (key) keys.add(key.trim());
      }
    }
    return keys;
  }

  it("(e) resolves every referenced portal.* key in both languages", () => {
    const keys = referencedKeys();
    expect(keys.size).toBeGreaterThan(40);
    for (const key of keys) {
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("(e) carries no dead portal.* keys in the dictionary", () => {
    const keys = referencedKeys();
    for (const language of ["ar", "en"]) {
      for (const key of Object.keys(translations[language])) {
        if (!key.startsWith("portal.")) continue;
        expect(keys.has(key), `${language}:${key} is never referenced`).toBe(true);
      }
    }
  });

  it("(e) covers the Task 11 value-snapshot and gaps keys in both languages", () => {
    const requiredKeys = [
      "portal.overview.answeredInstantly",
      "portal.overview.gapsOpened",
      "portal.overview.gapsClosed",
      "portal.overview.hotLeads",
      "portal.overview.valueNote",
      "portal.knowledge.gapsTitle",
      "portal.knowledge.gapsEmpty",
      "portal.knowledge.answerGap",
      "portal.knowledge.gapAnswered",
      "portal.knowledge.gapAnswerLabel",
      "portal.knowledge.gapSubmit",
      "portal.knowledge.gapSelect",
      "portal.knowledge.gapRequired",
      "portal.knowledge.gapSaved",
      "portal.knowledge.gapError",
    ];
    for (const key of requiredKeys) {
      expect(portalSource + portalHtml, `${key} is referenced`).toMatch(
        new RegExp(key.replace(/\./g, "\\.")),
      );
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });
});
