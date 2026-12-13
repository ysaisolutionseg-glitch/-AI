import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- Minimal DOM used by the vanilla chat widget -------------------------

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this._listeners = {};
    this._text = "";
    this._html = "";
    this.style = {};
    this.disabled = false;
    this.value = "";
    this.scrollTop = 0;
    this.clientHeight = 0;
    this.scrollHeight = 0;
    this.id = "";
    this._classes = new Set();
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

function createFakeDom({ fetch: fetchImpl } = {}) {
  const document = {
    readyState: "complete",
    currentScript: null,
    activeElement: null,
    body: new FakeElement("body"),
    head: new FakeElement("head"),
    _listeners: {},
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = document;
      return el;
    },
    getElementById() {
      return null;
    },
    addEventListener(type, fn) {
      (document._listeners[type] || (document._listeners[type] = [])).push(fn);
    },
    querySelector(selector) {
      return findElement(document.body, selector);
    },
    querySelectorAll(selector) {
      return findAllElements(document.body, selector);
    },
  };
  let cookieJar = "";
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get() {
      return cookieJar;
    },
    set(value) {
      const pair = String(value).split(";")[0];
      const name = pair.split("=")[0];
      const parts = cookieJar ? cookieJar.split("; ") : [];
      const filtered = parts.filter((p) => !p.startsWith(`${name}=`));
      filtered.push(pair);
      cookieJar = filtered.join("; ");
    },
  });

  const window = {
    YS_AI_WIDGET: { apiUrl: "/api/chat" },
    setTimeout(fn) {
      fn();
      return 0;
    },
    clearTimeout() {},
    addEventListener() {},
  };

  const sandbox = {
    window,
    document,
    console,
    fetch: fetchImpl || (() => Promise.reject(new Error("no fetch"))),
    setTimeout(fn) {
      fn();
      return 0;
    },
    clearTimeout() {},
    btoa,
    atob,
    escape,
    unescape,
    encodeURIComponent,
    decodeURIComponent,
    URL,
  };
  return { sandbox, document, window };
}

function loadWidget(fetchImpl) {
  const dom = createFakeDom({ fetch: fetchImpl });
  const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
  vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
  return { ...dom, api: dom.sandbox.window.YS_AI_WIDGET_API };
}

function jsonResponse(payload, ok = true) {
  return { ok, json: async () => payload };
}

function messageTexts(api) {
  return api
    .getMessagesEl()
    .children.map((row) => (row.children[0] ? row.children[0].textContent : ""))
    .join(" | ");
}

// ---- Tests ---------------------------------------------------------------

describe("public/chat-widget mobile stacking and visible copy", () => {
  it("places the panel and launcher above journey labels and dots", () => {
    const css = fs.readFileSync(path.join(rootDir, "public/chat-widget.css"), "utf8");
    expect(css).toMatch(/\.ys-ai-panel\s*\{[^}]*z-index:\s*2147483000/s);
    expect(css).toMatch(/\.ys-ai-launcher\s*\{[^}]*z-index:\s*2147483000/s);
  });

  it("uses professional YS Aqar defaults instead of legacy branding or placeholder errors", () => {
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    expect(code).toContain('title: "مساعد YS Aqar"');
    expect(code).toContain('subtitle: "من أول سؤال لحد السيلز."');
    expect(code).toContain('var ERROR_TEXT = "حدث خطأ في الاتصال. جرّب تاني."');
    expect(code).not.toContain("تاني تاني تاني");
    expect(code).not.toContain("👋");
  });
});

describe("public/chat-widget.js — state management", () => {
  it("adopts the state returned by the server on every turn", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({
          reply: "إزاي نعرفك؟",
          state: { step: "name", data: {}, extractedData: {} },
          quickReplies: null,
          isComplete: false,
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidget(fetchMock);
    expect(api.state().step).toBe("intro");
    await api.sendMessage("مرحبا");
    expect(api.state().step).toBe("name");
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.state.step).toBe("intro");
  });

  it("keeps sending the latest state on subsequent messages", async () => {
    let turn = 0;
    const fetchMock = vi.fn(async (url) => {
      if (url !== "/api/chat") throw new Error(`unexpected fetch ${url}`);
      turn += 1;
      return jsonResponse({
        reply: `reply-${turn}`,
        state: { step: turn === 1 ? "name" : "propertyType", data: { name: "Ahmed" }, extractedData: {} },
        isComplete: false,
      });
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("مرحبا");
    await api.sendMessage("Ahmed");
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.state.step).toBe("name");
    expect(second.state.data.name).toBe("Ahmed");
  });
});

describe("public/chat-widget.js — lead submission", () => {
  const completeState = {
    step: "done",
    data: {
      name: "Ahmed",
      propertyType: "شقة",
      purpose: "سكني",
      budget: { ready: true, amount: 3000000 },
      location: "التجمع الخامس",
      phone: "01008920677",
    },
    extractedData: {},
  };

  it("POSTs /api/lead with all collected fields once complete", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: completeState, isComplete: true });
      }
      if (url === "/api/lead") {
        return jsonResponse({ saved: true, lead: { name: "Ahmed" }, score: 90, classification: "Hot" }, true);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("صح");
    const leadCall = fetchMock.mock.calls.find((c) => c[0] === "/api/lead");
    expect(leadCall).toBeTruthy();
    const payload = JSON.parse(leadCall[1].body);
    expect(payload).toMatchObject({
      name: "Ahmed",
      propertyType: "شقة",
      purpose: "سكني",
      location: "التجمع الخامس",
      phone: "01008920677",
    });
    expect(payload.budget).toEqual({ ready: true, amount: 3000000 });
    expect(messageTexts(api)).toContain("تم حفظ بياناتك");
  });

  it("does not submit the same lead twice", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") return jsonResponse({ reply: "تمام", state: completeState, isComplete: true });
      if (url === "/api/lead") return jsonResponse({ saved: true }, true);
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("صح");
    await api.sendMessage("صح");
    const leadCalls = fetchMock.mock.calls.filter((c) => c[0] === "/api/lead");
    expect(leadCalls).toHaveLength(1);
  });

  it("does not submit a lead when required fields are missing", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: { step: "done", data: { name: "Ahmed" }, extractedData: {} }, isComplete: true });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("صح");
    expect(fetchMock.mock.calls.some((c) => c[0] === "/api/lead")).toBe(false);
  });
});

describe("public/widget/embed.js — IIFE + absolute URLs", () => {
  it("exposes YSAWidget without ESM exports (loads as a classic script)", () => {
    const { sandbox } = createFakeDom({ fetch: vi.fn() });
    const code = fs.readFileSync(path.join(rootDir, "public/widget/embed.js"), "utf8");
    expect(code).not.toMatch(/^\s*export\s/m);
    vm.runInNewContext(code, sandbox, { filename: "public/widget/embed.js" });
    expect(sandbox.window.YSAWidget).toBeTruthy();
    expect(typeof sandbox.window.YSAWidget.getEmbedCode).toBe("function");
    expect(typeof sandbox.window.YSAWidget.createWidget).toBe("function");
  });

  it("generates embed code with bot id, colors, and the absolute bot URL", () => {
    const { sandbox } = createFakeDom({ fetch: vi.fn() });
    const code = fs.readFileSync(path.join(rootDir, "public/widget/embed.js"), "utf8");
    vm.runInNewContext(code, sandbox, { filename: "public/widget/embed.js" });
    const { getEmbedCode } = sandbox.window.YSAWidget;
    const snippet = getEmbedCode("demo", {
      primaryColor: "#123456",
      accentColor: "#abcdef",
      botUrl: "https://ys-ai.vercel.app",
    });
    expect(snippet).toContain('data-bot-id="demo"');
    expect(snippet).toContain('data-primary-color="#123456"');
    expect(snippet).toContain('data-accent-color="#abcdef"');
    expect(snippet).toContain('data-bot-url="https://ys-ai.vercel.app"');
    expect(snippet).toContain("widget/embed.js");
  });

  it("resolves the API base URL from the data-bot-url attribute", () => {
    const { sandbox } = createFakeDom({ fetch: vi.fn() });
    const code = fs.readFileSync(path.join(rootDir, "public/widget/embed.js"), "utf8");
    vm.runInNewContext(code, sandbox, { filename: "public/widget/embed.js" });
    const { resolveBaseUrl } = sandbox.window.YSAWidget;
    const script = {
      getAttribute(name) {
        return name === "data-bot-url" ? "https://ys-ai.vercel.app/" : null;
      },
    };
    expect(resolveBaseUrl(script)).toBe("https://ys-ai.vercel.app");
  });
});
