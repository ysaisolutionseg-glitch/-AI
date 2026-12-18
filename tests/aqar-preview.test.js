import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const rootDir = process.cwd();
const previewScriptPath = path.join(rootDir, "public", "aqar", "aqar-preview.js");
const dictionaryPath = path.join(rootDir, "public", "platform-i18n.js");

/** Load the shared bilingual dictionary without touching the DOM. */
function loadDictionary() {
  const code = fs.readFileSync(dictionaryPath, "utf8");
  const document = {
    readyState: "complete",
    documentElement: { lang: "ar", dir: "rtl", dataset: { page: "aqar" } },
    body: { classList: { remove() {} } },
    title: "",
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const window = {
    document,
    localStorage: { getItem() { return null; }, setItem() {} },
    addEventListener() {},
  };
  const sandbox = { window, document, console, CustomEvent: class {} };
  vm.runInNewContext(code, sandbox, { filename: "public/platform-i18n.js" });
  return window.ysSiteTranslations;
}

const translations = loadDictionary();

function createElement(attributes = {}) {
  return {
    attributes: { ...attributes },
    listeners: {},
    children: [],
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name)
        ? this.attributes[name]
        : null;
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    },
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    /** Fire the listeners of one event type, the way a browser would. */
    dispatch(type) {
      for (const fn of this.listeners[type] || []) fn();
    },
    /** Find a descendant by class or id, the way querySelector would. */
    querySelector(selector) {
      for (const child of this.children) {
        if (selector.charAt(0) === "." && child.attributes.class === selector.slice(1)) {
          return child;
        }
        if (selector.charAt(0) === "#" && child.attributes.id === selector.slice(1)) {
          return child;
        }
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    },
  };
}

/**
 * A DOM with just what the preview script touches: the preview card, its
 * toggle, the collapsible body and the language switch event.
 */
function createPreviewDom({ mobile = false, lang = "ar" } = {}) {
  const preview = createElement({ "data-preview": "" });
  const toggle = createElement({
    class: "preview-toggle",
    "aria-expanded": "true",
    "aria-controls": "preview-body",
    "aria-label": "اقفل المعاينة",
  });
  const body = createElement({ id: "preview-body" });
  preview.children = [toggle];

  const document = {
    readyState: "complete",
    documentElement: { lang, dir: lang === "en" ? "ltr" : "rtl" },
    listeners: {},
    querySelector(selector) {
      return selector === "[data-preview]" ? preview : null;
    },
    getElementById(id) {
      return id === "preview-body" ? body : null;
    },
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    dispatch(type) {
      for (const fn of this.listeners[type] || []) fn();
    },
  };

  const window = {
    document,
    ysSiteTranslations: translations,
    matchMedia(query) {
      return { matches: query.indexOf("640") !== -1 ? mobile : false, media: query };
    },
  };

  return { preview, toggle, body, document, window };
}

function runPreviewScript(dom) {
  const code = fs.readFileSync(previewScriptPath, "utf8");
  vm.runInNewContext(
    code,
    { window: dom.window, document: dom.document, console },
    { filename: "public/aqar/aqar-preview.js" },
  );
}

describe("public/aqar/aqar-preview.js", () => {
  it("opens the preview on a desktop screen", () => {
    const dom = createPreviewDom({ mobile: false });
    runPreviewScript(dom);
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("true");
    expect(dom.body.hasAttribute("hidden")).toBe(false);
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.ar["aqar.preview.collapse"]);
  });

  it("collapses the preview on a phone", () => {
    const dom = createPreviewDom({ mobile: true });
    runPreviewScript(dom);
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("false");
    expect(dom.body.hasAttribute("hidden")).toBe(true);
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.ar["aqar.preview.expand"]);
  });

  it("opens and closes the preview on click", () => {
    const dom = createPreviewDom({ mobile: false });
    runPreviewScript(dom);

    dom.toggle.dispatch("click");
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("false");
    expect(dom.body.hasAttribute("hidden")).toBe(true);
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.ar["aqar.preview.expand"]);

    dom.toggle.dispatch("click");
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("true");
    expect(dom.body.hasAttribute("hidden")).toBe(false);
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.ar["aqar.preview.collapse"]);
  });

  it("re-labels the toggle when the language changes, keeping its state", () => {
    const dom = createPreviewDom({ mobile: false });
    runPreviewScript(dom);

    dom.document.documentElement.lang = "en";
    dom.document.dispatch("ys:languagechange");
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.en["aqar.preview.collapse"]);
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("true");

    dom.toggle.dispatch("click");
    dom.document.dispatch("ys:languagechange");
    expect(dom.toggle.getAttribute("aria-label")).toBe(translations.en["aqar.preview.expand"]);
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("waits for the document when the script runs before the markup is parsed", () => {
    const dom = createPreviewDom({ mobile: false });
    dom.document.readyState = "loading";
    // The markup is not there yet, so the script must not throw.
    dom.document.querySelector = () => null;
    expect(() => runPreviewScript(dom)).not.toThrow();

    dom.document.readyState = "complete";
    dom.document.querySelector = (selector) =>
      selector === "[data-preview]" ? dom.preview : null;
    dom.document.dispatch("DOMContentLoaded");
    expect(dom.toggle.getAttribute("aria-expanded")).toBe("true");
  });
});
