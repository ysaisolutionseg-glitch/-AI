// Test helper: evaluate the classic-script embed.js inside a vm sandbox and
// return the window.YSAWidget API it exposes.
//
// loadEmbed({ fetchImpl, scriptAttributes } = {})
// - fetchImpl is injected as the sandbox `fetch` (default: the stub below,
//   whose responses are not ok, so the widget's config fetch falls back).
// - scriptAttributes are installed on a fake boot <script> exposed as
//   document.currentScript, so init() creates a widget and stores it on
//   window.YSAWidget.instance. Defaults boot the "demo" client.
// - The returned API object also carries `sandbox`, giving tests access to
//   the fake document (and through it the mounted host element) and to
//   window.YSAWidget.instance so they can await the boot widget.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this._listeners = {};
    this._text = "";
    this._html = "";
    this._byId = null;
    this.id = "";
    this.hidden = false;
    this.value = "";
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.shadowRoot = null;
    const styleStore = {};
    this.style = {
      setProperty(key, value) {
        styleStore[key] = String(value);
      },
      getPropertyValue(key) {
        return Object.prototype.hasOwnProperty.call(styleStore, key) ? styleStore[key] : "";
      },
    };
    const classes = new Set();
    this.classList = {
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : !!force;
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
      contains(name) {
        return classes.has(name);
      },
    };
  }
  set className(value) {
    this._className = String(value);
  }
  get className() {
    return this._className || "";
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
    this._byId = null;
  }
  get innerHTML() {
    return this._html;
  }
  get childElementCount() {
    return this.children.length;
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
    return child;
  }
  addEventListener(type, fn) {
    (this._listeners[type] || (this._listeners[type] = [])).push(fn);
  }
  removeEventListener() {}
  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }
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
    this.shadowRoot = new FakeElement("shadow-root");
    this.shadowRoot.ownerDocument = this.ownerDocument;
    return this.shadowRoot;
  }
}

const DEFAULT_SCRIPT_ATTRIBUTES = {
  "data-bot-id": "demo",
  "data-bot-url": "https://host.example",
};

export function loadEmbed({ fetchImpl, scriptAttributes } = {}) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const code = fs.readFileSync(path.join(root, "public/widget/embed.js"), "utf8");
  const attributes = { ...DEFAULT_SCRIPT_ATTRIBUTES, ...(scriptAttributes || {}) };
  const bootScript = {
    src: `${attributes["data-bot-url"]}/widget/embed.js`,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null;
    },
  };
  const document = {
    currentScript: bootScript,
    readyState: "complete",
    addEventListener() {},
    getElementById() {
      return null;
    },
    createElement(tag) {
      const el = new FakeElement(tag);
      el.ownerDocument = document;
      return el;
    },
    body: new FakeElement("body"),
    head: new FakeElement("head"),
    querySelector() {
      return null;
    },
  };
  const sandbox = {
    window: {},
    document,
    location: { origin: "https://host.example" },
    console,
    setTimeout,
    clearTimeout,
    URL,
    fetch: fetchImpl || (() => Promise.resolve({ ok: false, text: async () => "", json: async () => ({}) })),
  };
  vm.runInNewContext(code, sandbox, { filename: "public/widget/embed.js" });
  const api = sandbox.window.YSAWidget;
  // Expose the sandbox (fake document, boot widget instance) to tests while
  // keeping the plain API destructuring (`const { getEmbedCode } = ...`)
  // that existing tests rely on.
  api.sandbox = sandbox;
  return api;
}
