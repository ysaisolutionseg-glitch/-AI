import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const embedSource = fs.readFileSync(path.join(rootDir, "public/widget/embed.js"), "utf8");

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.style = {
      setProperty(key, value) {
        this[key] = value;
      },
    };
    this.classList = { toggle() {} };
    this._listeners = {};
    this._text = "";
    this._html = "";
    this._className = "";
    this._byId = null;
    this.id = "";
    this.hidden = false;
    this.value = "";
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.childElementCount = 0;
    this.shadowRoot = null;
  }
  set className(value) {
    this._className = String(value);
  }
  get className() {
    return this._className;
  }
  set textContent(value) {
    this._text = String(value == null ? "" : value);
  }
  get textContent() {
    return this._text;
  }
  set innerHTML(value) {
    this._html = String(value == null ? "" : value);
    this.children = [];
    this.childElementCount = 0;
    this._byId = null;
  }
  get innerHTML() {
    return this._html;
  }
  setAttribute(key, value) {
    this.attributes[key] = String(value);
  }
  getAttribute(key) {
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    this.childElementCount = this.children.length;
    return child;
  }
  addEventListener(type, fn) {
    (this._listeners[type] || (this._listeners[type] = [])).push(fn);
  }
  removeEventListener() {}
  getElementById(id) {
    if (!this._byId) this._byId = {};
    if (!this._byId[id]) {
      const el = new FakeElement("div");
      el.id = id;
      el.ownerDocument = this.ownerDocument;
      this._byId[id] = el;
    }
    return this._byId[id];
  }
  attachShadow() {
    this.shadowRoot = new FakeElement("shadow");
    this.shadowRoot.ownerDocument = this.ownerDocument;
    return this.shadowRoot;
  }
  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }
}

function loadEmbed(fetchImpl) {
  const body = new FakeElement("body");
  const document = {
    readyState: "complete",
    currentScript: null,
    body,
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = document;
      return el;
    },
    getElementById() {
      return null;
    },
    addEventListener() {},
  };
  const window = {};
  const sandbox = {
    window,
    document,
    location: { origin: "https://host.example" },
    console,
    fetch: fetchImpl,
    setTimeout(fn) {
      fn();
      return 0;
    },
    clearTimeout() {},
    URL,
  };
  vm.runInNewContext(embedSource, sandbox, { filename: "public/widget/embed.js" });
  return { sandbox, body, api: window.YSAWidget };
}

describe("public/widget/embed.js — inline assets + widget lead capture", () => {
  it("points at the production domain and inlines CSS", () => {
    const { api } = loadEmbed(vi.fn());
    expect(api.DEFAULT_BASE_URL).toBe("https://ys-ai-solutions.vercel.app");
    expect(embedSource).toContain("var WIDGET_CSS");
    expect(embedSource).toContain(".w-panel");
    expect(embedSource).not.toContain("/widget/widget.css");
  });

  it("builds a widget lead payload with the client id", () => {
    const { api } = loadEmbed(vi.fn());
    expect(
      api.buildLeadPayload({ name: "Ahmed", phone: "01008920677", propertyType: "شقة" }, "demo"),
    ).toMatchObject({
      clientId: "demo",
      name: "Ahmed",
      phone: "01008920677",
      propertyType: "شقة",
    });
  });

  it("posts completed leads to /api/widget/lead and keeps the inline style", async () => {
    const calls = [];
    const fetchMock = vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/api/chat")) {
        return {
          ok: true,
          json: async () => ({
            reply: "تمام، بياناتك اتسجلت.",
            state: {
              step: "done",
              data: {
                name: "Ahmed",
                phone: "01008920677",
                propertyType: "شقة",
                purpose: "سكني",
                budget: { ready: true, amount: 3000000 },
                location: "القاهرة",
              },
              extractedData: {},
              greetingCount: 0,
            },
            isComplete: true,
          }),
        };
      }
      if (String(url).endsWith("/api/widget/lead")) {
        return { ok: true, json: async () => ({ saved: true }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const { body, api } = loadEmbed(fetchMock);
    const widget = api.createWidget({ botId: "demo", baseUrl: "https://bot.example" });
    await widget.send("مرحبا");

    const leadCall = calls.find((call) => call.url === "https://bot.example/api/widget/lead");
    expect(leadCall).toBeTruthy();
    const payload = JSON.parse(leadCall.init.body);
    expect(payload).toMatchObject({
      clientId: "demo",
      name: "Ahmed",
      phone: "01008920677",
      propertyType: "شقة",
    });
    // Ruling 3: the embed widget sends an Idempotency-Key with the same
    // generator semantics as chat-widget.js, plus the per-visitor id.
    expect(typeof leadCall.init.headers["Idempotency-Key"]).toBe("string");
    expect(leadCall.init.headers["Idempotency-Key"].length).toBeGreaterThan(8);
    expect(typeof payload.visitorId).toBe("string");
    expect(payload.visitorId.length).toBeGreaterThan(8);
    const chatCall = calls.find((call) => call.url === "https://bot.example/api/chat");
    expect(typeof JSON.parse(chatCall.init.body).visitorId).toBe("string");

    const host = body.children[0];
    expect(host.shadowRoot.children.some((child) => child.tagName === "STYLE")).toBe(true);
    const messages = host.shadowRoot.getElementById("w-messages");
    expect(messages.children.some((message) => String(message.textContent).includes("تم حفظ بياناتك"))).toBe(true);
  });

  it("skips the lead POST when the chat response already carries a leadId", async () => {
    const calls = [];
    const fetchMock = vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/api/chat")) {
        return {
          ok: true,
          json: async () => ({
            reply: "تمام، بياناتك اتسجلت.",
            state: {
              step: "done",
              data: { name: "Ahmed", phone: "01008920677", propertyType: "شقة" },
              extractedData: {},
              greetingCount: 0,
            },
            isComplete: true,
            leadId: "lead-9",
          }),
        };
      }
      if (String(url).endsWith("/api/widget/lead")) {
        return { ok: true, json: async () => ({ saved: true }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const { body, api } = loadEmbed(fetchMock);
    const widget = api.createWidget({ botId: "demo", baseUrl: "https://bot.example" });
    await widget.send("مرحبا");

    expect(calls.some((call) => call.url.endsWith("/api/widget/lead"))).toBe(false);
    const messages = body.children[0].shadowRoot.getElementById("w-messages");
    expect(messages.children.some((message) => String(message.textContent).includes("تم حفظ بياناتك"))).toBe(true);
  });
});
