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
    this.style = {
      _properties: {},
      setProperty(name, value) {
        this._properties[name] = String(value);
      },
      getPropertyValue(name) {
        return this._properties[name] || "";
      },
    };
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

  it("contains no emoji codepoints in the widget source (regression)", () => {
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    // Match any Unicode emoji (Extended Pictographic property approximation)
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E6}-\u{1F1FF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{2900}-\u{29FF}\u{3000}-\u{303F}\u{203C}\u{2049}\u{25AA}\u{25AB}\u{25B6}\u{25C0}\u{25FB}-\u{25FE}\u{2600}-\u{2604}\u{260E}\u{2611}\u{2614}\u{2615}\u{2618}\u{261D}\u{2620}\u{2622}\u{2623}\u{2626}\u{262A}\u{262E}\u{262F}\u{2638}-\u{263A}\u{2640}\u{2642}\u{2648}-\u{2653}\u{2660}\u{2663}\u{2665}\u{2666}\u{2668}\u{267B}\u{267F}\u{2692}-\u{2697}\u{2699}\u{269B}\u{269C}\u{26A0}\u{26A1}\u{26AA}\u{26AB}\u{26B0}\u{26B1}\u{26BD}\u{26BE}\u{26C4}\u{26C5}\u{26C8}\u{26CE}\u{26CF}\u{26D1}\u{26D3}\u{26D4}\u{26E9}-\u{26EF}\u{26F0}-\u{26F5}\u{26F7}-\u{26FA}\u{26FD}\u{2702}\u{2705}\u{2708}-\u{270D}\u{270F}\u{2712}\u{2714}\u{2716}\u{271D}\u{2721}\u{2728}\u{2733}\u{2734}\u{2744}\u{2747}\u{274C}\u{274E}\u{2753}-\u{2755}\u{2757}\u{2763}\u{2764}\u{2795}-\u{2797}\u{27A1}\u{27B0}\u{27BF}\u{2B05}-\u{2B07}\u{2B1B}\u{2B1C}\u{2B50}\u{2B55}\u{3030}\u{303D}\u{3297}\u{3299}]/u;
    expect(code).not.toMatch(emojiRegex);
  });
});

describe("public/chat-widget.js — product identity (opt-in)", () => {
  function loadWithScriptAttributes(attributes) {
    const dom = createFakeDom();
    const script = new FakeElement("script");
    for (const [key, value] of Object.entries(attributes)) script.setAttribute(key, value);
    dom.document.currentScript = script;
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
    return dom;
  }

  it("applies the product identity when the page supplies an accent and an avatar", () => {
    const dom = loadWithScriptAttributes({
      "data-avatar": "/assets/favicon-ys-aqar.svg",
      "data-accent": "#ffb020",
    });
    const root = dom.sandbox.window.YS_AI_WIDGET_API.root;
    expect(root.classList.contains("ys-ai-widget--product")).toBe(true);
    expect(root.style.getPropertyValue("--ys-w-accent")).toBe("#ffb020");
    const image = root.querySelector(".ys-ai-avatar").querySelector("img");
    expect(image).toBeTruthy();
    expect(image.getAttribute("src")).toBe("/assets/favicon-ys-aqar.svg");
  });

  it("still reads the script tag when the widget boots after DOMContentLoaded", () => {
    // In a real browser document.currentScript is null once the script has
    // finished executing, and the widget boots on DOMContentLoaded — so the
    // script element has to be captured while the file is still running.
    const dom = createFakeDom();
    dom.document.readyState = "loading";
    const script = new FakeElement("script");
    script.setAttribute("data-avatar", "/assets/favicon-ys-aqar.svg");
    script.setAttribute("data-accent", "#ffb020");
    dom.document.currentScript = script;
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
    dom.document.currentScript = null;
    dom.document.readyState = "complete";
    for (const listener of dom.document._listeners.DOMContentLoaded || []) listener();
    const root = dom.sandbox.window.YS_AI_WIDGET_API.root;
    expect(root.classList.contains("ys-ai-widget--product")).toBe(true);
    expect(root.style.getPropertyValue("--ys-w-accent")).toBe("#ffb020");
  });

  it("keeps the default widget untouched when no product is configured", () => {
    const dom = loadWithScriptAttributes({});
    const root = dom.sandbox.window.YS_AI_WIDGET_API.root;
    expect(root.classList.contains("ys-ai-widget--product")).toBe(false);
    const avatar = root.querySelector(".ys-ai-avatar");
    expect(avatar.querySelector("img")).toBeFalsy();
    expect(avatar.innerHTML).toContain("<svg");
  });

  it("styles the product mode without touching the default widget colours", () => {
    const css = fs.readFileSync(path.join(rootDir, "public/chat-widget.css"), "utf8");
    expect(css).toMatch(/\.ys-ai-widget\s*\{[^}]*--ys-w-accent:\s*#14b8a6/s);
    expect(css).toMatch(/\.ys-ai-widget--product\s+\.ys-ai-panel\s*\{/);
    expect(css).toMatch(/\.ys-ai-widget--product\s+\.ys-ai-launcher\s*\{[^}]*var\(--ys-w-accent\)/s);
    // the default launcher still uses today's teal
    expect(css).toMatch(/\.ys-ai-launcher\s*\{[^}]*background:\s*var\(--ys-w-teal\)/s);
  });

  it("activates product mode only when the script tag carries data-accent", () => {
    // The contract is about the attribute, not about the merged config: a
    // global window config must not switch a consumer into product mode.
    const dom = createFakeDom();
    dom.sandbox.window.YS_AI_WIDGET = { apiUrl: "/api/chat", accent: "#ffb020" };
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
    const root = dom.sandbox.window.YS_AI_WIDGET_API.root;
    expect(root.classList.contains("ys-ai-widget--product")).toBe(false);
  });

  it("keeps the unconfigured widget's surfaces exactly as they were", () => {
    const css = fs.readFileSync(path.join(rootDir, "public/chat-widget.css"), "utf8");
    expect(css).toMatch(/\.ys-ai-panel\s*\{[^}]*background:\s*#ffffff/s);
    expect(css).toMatch(/\.ys-ai-launcher\s*\{[^}]*background:\s*var\(--ys-w-teal\)/s);
    expect(css).toMatch(/\.ys-ai-bubble\s*\{[^}]*background:\s*var\(--ys-w-bot\)/s);
    expect(css).toMatch(/\.ys-ai-send\s*\{[^}]*background:\s*var\(--ys-w-amber\)/s);
  });

  it("keeps the product-mode bubble readable without color-mix()", () => {
    const css = fs.readFileSync(path.join(rootDir, "public/chat-widget.css"), "utf8");
    const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const selectors = match[1].split(",").map((part) => part.trim().replace(/\s+/g, " "));
      if (!selectors.includes(".ys-ai-widget--product .ys-ai-bubble")) continue;
      const backgrounds = match[2]
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.startsWith("background"));
      expect(
        backgrounds.some((part) => !part.includes("color-mix(")),
        "the product bubble needs a dark background to fall back to",
      ).toBe(true);
    }
  });

  it("passes the product identity from the YS Aqar page", () => {
    const html = fs.readFileSync(path.join(rootDir, "public/aqar/index.html"), "utf8");
    expect(html).toContain('data-avatar="/assets/favicon-ys-aqar.svg"');
    expect(html).toContain('data-accent="#ffb020"');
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

  function loadWidgetWithAttributes(fetchImpl, attributes) {
    const dom = createFakeDom({ fetch: fetchImpl });
    const script = new FakeElement("script");
    for (const [key, value] of Object.entries(attributes)) script.setAttribute(key, value);
    dom.document.currentScript = script;
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
    return { ...dom, api: dom.sandbox.window.YS_AI_WIDGET_API };
  }

  function idempotencyKeyOf(headers) {
    const key = headers && (headers["Idempotency-Key"] || headers.get?.("Idempotency-Key"));
    expect(typeof key).toBe("string");
    expect(key.length).toBeGreaterThan(8);
    return key;
  }

  it("routes the lead to /api/widget/lead with clientId and an Idempotency-Key when a client is configured", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: completeState, isComplete: true });
      }
      if (url === "/api/widget/lead") {
        return jsonResponse({ saved: true }, true);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidgetWithAttributes(fetchMock, { "data-bot-id": "demo" });
    await api.sendMessage("صح");

    const chatCall = fetchMock.mock.calls.find((c) => c[0] === "/api/chat");
    expect(chatCall).toBeTruthy();
    expect(JSON.parse(chatCall[1].body).clientId).toBe("demo");

    const leadCall = fetchMock.mock.calls.find((c) => c[0] === "/api/widget/lead");
    expect(leadCall).toBeTruthy();
    const payload = JSON.parse(leadCall[1].body);
    expect(payload.clientId).toBe("demo");
    expect(payload.name).toBe("Ahmed");
    expect(payload.phone).toBe("01008920677");
    expect(typeof payload.visitorId).toBe("string");
    expect(payload.visitorId.length).toBeGreaterThan(8);
    idempotencyKeyOf(leadCall[1].headers);
  });

  it("sends a stable visitorId with keyed chat requests", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: { step: "name", data: {}, extractedData: {} }, isComplete: false });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidgetWithAttributes(fetchMock, { "data-bot-id": "demo" });
    await api.sendMessage("مرحبا");
    await api.sendMessage("Ahmed");

    const first = JSON.parse(fetchMock.mock.calls[0][1].body);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(typeof first.visitorId).toBe("string");
    expect(first.visitorId.length).toBeGreaterThan(8);
    // The id is generated once and persisted for the page session.
    expect(second.visitorId).toBe(first.visitorId);
  });

  it("skips the duplicate widget lead POST when the server already saved a lead", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: completeState, isComplete: true, leadId: "lead-123" });
      }
      if (url === "/api/widget/lead") {
        return jsonResponse({ saved: true }, true);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidgetWithAttributes(fetchMock, { "data-bot-id": "demo" });
    await api.sendMessage("صح");

    expect(fetchMock.mock.calls.some((c) => c[0] === "/api/widget/lead")).toBe(false);
    expect(messageTexts(api)).toContain("تم حفظ بياناتك");
  });

  it("still submits its own lead when the completion response has no leadId", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: completeState, isComplete: true, leadId: null });
      }
      if (url === "/api/widget/lead") {
        return jsonResponse({ saved: true }, true);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidgetWithAttributes(fetchMock, { "data-bot-id": "demo" });
    await api.sendMessage("صح");

    const leadCall = fetchMock.mock.calls.find((c) => c[0] === "/api/widget/lead");
    expect(leadCall).toBeTruthy();
  });

  it("keeps /api/lead for pages without a client id and still sends an Idempotency-Key", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url === "/api/chat") {
        return jsonResponse({ reply: "تمام", state: completeState, isComplete: true });
      }
      if (url === "/api/lead") {
        return jsonResponse({ saved: true }, true);
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("صح");

    const chatCall = fetchMock.mock.calls.find((c) => c[0] === "/api/chat");
    expect(JSON.parse(chatCall[1].body).clientId).toBeUndefined();

    const leadCall = fetchMock.mock.calls.find((c) => c[0] === "/api/lead");
    expect(leadCall).toBeTruthy();
    const payload = JSON.parse(leadCall[1].body);
    expect(payload.clientId).toBeUndefined();
    idempotencyKeyOf(leadCall[1].headers);
  });

  it("generates a different Idempotency-Key per lead submission", async () => {
    const keys = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const fetchMock = vi.fn(async (url) => {
        if (url === "/api/chat") {
          return jsonResponse({ reply: "تمام", state: completeState, isComplete: true });
        }
        if (url === "/api/lead") {
          return jsonResponse({ saved: true }, true);
        }
        throw new Error(`unexpected fetch ${url}`);
      });
      const { api } = loadWidget(fetchMock);
      await api.sendMessage("صح");
      const leadCall = fetchMock.mock.calls.find((c) => c[0] === "/api/lead");
      keys.push(leadCall[1].headers["Idempotency-Key"]);
    }
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBeTruthy();
    // Keys are random per submission; equality would mean a shared constant.
    expect(keys[0]).not.toBe(keys[1]);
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

describe("public/chat-widget.js — paused sessions (human takeover)", () => {
  it("renders no bot bubble and no error when the server reports paused", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (url !== "/api/chat") throw new Error(`unexpected fetch ${url}`);
      return jsonResponse({
        paused: true,
        reply: "",
        quickReplies: null,
        state: { step: "name", data: {}, extractedData: {} },
        extracted: {},
        isComplete: false,
        leadId: null,
      });
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("مرحبا");

    // Only the user bubble exists — no empty bot bubble and no error text.
    expect(messageTexts(api)).toBe("مرحبا");
    expect(messageTexts(api)).not.toContain("حدث خطأ في الاتصال");
  });

  it("keeps the conversation usable after a paused turn", async () => {
    let turn = 0;
    const fetchMock = vi.fn(async (url) => {
      if (url !== "/api/chat") throw new Error(`unexpected fetch ${url}`);
      turn += 1;
      if (turn === 1) {
        return jsonResponse({
          paused: true,
          reply: "",
          quickReplies: null,
          state: { step: "name", data: {}, extractedData: {} },
          extracted: {},
          isComplete: false,
          leadId: null,
        });
      }
      return jsonResponse({
        reply: "إزاي نعرفك؟",
        quickReplies: null,
        state: { step: "propertyType", data: { name: "Ahmed" }, extractedData: { name: "Ahmed" } },
        isComplete: false,
      });
    });
    const { api } = loadWidget(fetchMock);
    await api.sendMessage("مرحبا");
    expect(api.state().step).toBe("name");

    // A later (unpaused) turn renders a bot bubble again.
    await api.sendMessage("Ahmed");
    expect(messageTexts(api)).toContain("إزاي نعرفك؟");
    expect(messageTexts(api)).toContain("مرحبا");
    expect(messageTexts(api)).toContain("Ahmed");
  });
});

describe("public/chat-widget.js — state round-trip across page reloads", () => {
  it("restores extractedData and greetingCount from the cookie, not just step+data", async () => {
    const saved = {
      step: "purpose",
      data: { name: "يحي", propertyType: "شقة" },
      extractedData: { name: "يحي", propertyType: "شقة" },
      greetingCount: 2,
    };
    let captured = null;
    const dom = createFakeDom({
      fetch: async (url, opts) => {
        captured = JSON.parse(opts.body);
        return jsonResponse({ reply: "تمام", state: saved, isComplete: false });
      },
    });
    dom.document.cookie =
      "ys_ai_conversation=" +
      encodeURIComponent(Buffer.from(JSON.stringify(saved), "utf8").toString("base64"));
    const code = fs.readFileSync(path.join(rootDir, "public/chat-widget.js"), "utf8");
    vm.runInNewContext(code, dom.sandbox, { filename: "public/chat-widget.js" });
    await dom.sandbox.window.YS_AI_WIDGET_API.sendMessage("مرحبا");

    // The restored state sent to the server must carry the full captured
    // slots and the greeting counter — dropping them re-asks answered
    // questions and repeats the same greeting line every reload.
    expect(captured.state.step).toBe("purpose");
    expect(captured.state.extractedData).toEqual({ name: "يحي", propertyType: "شقة" });
    expect(captured.state.greetingCount).toBe(2);
  });
});
