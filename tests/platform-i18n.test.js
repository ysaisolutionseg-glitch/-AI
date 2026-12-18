import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const sourcePath = path.join(process.cwd(), "public", "platform-i18n.js");

function control(attributes = {}) {
  const listeners = {};
  return {
    attributes: { ...attributes },
    textContent: "",
    dataset: {},
    listeners,
    focused: false,
    classList: {
      values: new Set(),
      toggle(name, force) {
        if (force) this.values.add(name);
        else this.values.delete(name);
      },
      contains(name) { return this.values.has(name); },
    },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name]; },
    addEventListener(type, callback) { listeners[type] = callback; },
    focus() { this.focused = true; },
    querySelectorAll() { return []; },
  };
}

function loadModule(storedLanguage, pageId) {
  const code = fs.readFileSync(sourcePath, "utf8");
  const text = ["hero.titleTop", "hero.titleAccent", "hero.body", "nav.home", "language.switch", "brand.tagline"].map((key) => {
    const element = control();
    element.dataset = { i18n: key };
    return element;
  });
  const menuToggle = control({ "aria-expanded": "false" });
  menuToggle.dataset = { i18nAttr: "aria-label:nav.menuLabel" };
  const languageToggle = control();
  const navLinks = control();
  const attributes = [menuToggle];
  const meta = { content: "" };
  const formError = control();
  formError.textContent = "";
  const documentListeners = {};
  const bodyClasses = [];
  const document = {
    readyState: "complete",
    documentElement: { lang: "ar", dir: "rtl", dataset: pageId ? { page: pageId } : {} },
    body: { classList: { remove(name) { bodyClasses.push(name); } } },
    title: "",
    addEventListener(type, callback) { documentListeners[type] = callback; },
    querySelector(selector) {
      if (selector === 'meta[name="description"]') return meta;
      if (selector === "#menu-toggle") return menuToggle;
      if (selector === "#language-toggle") return languageToggle;
      if (selector === "#nav-links") return navLinks;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-i18n]") return text;
      if (selector === "[data-i18n-attr]") return attributes;
      if (selector === "[data-ys-form-error]") return [formError];
      return [];
    },
  };
  const storage = new Map();
  if (storedLanguage !== undefined) storage.set("ys-dalil-language", storedLanguage);
  const window = {
    document,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    addEventListener() {},
  };
  const sandbox = {
    window,
    document,
    console,
    CustomEvent: class {
      constructor(type, options) { this.type = type; this.detail = options?.detail; }
    },
  };
  vm.runInNewContext(code, sandbox, { filename: "public/platform-i18n.js" });
  return {
    window,
    document,
    text,
    menuToggle,
    languageToggle,
    navLinks,
    documentListeners,
    meta,
    storage,
    formError,
    bodyClasses,
    translations: window.ysSiteTranslations,
  };
}

describe("YS Dalil localization and navigation", () => {
  it("defaults to Arabic RTL and updates the metadata", () => {
    const { document, meta } = loadModule();
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.title).toContain("YS Dalil");
    expect(document.title).toContain("منصة ذكية");
    expect(meta.content).toContain("YS Dalil");
  });

  it("clears the no-JS marker so scripts take over the mobile menu", () => {
    const { bodyClasses } = loadModule();
    expect(bodyClasses).toContain("no-js");
  });

  it("switches visible copy, attributes, direction, and metadata to English", () => {
    const { window, document, text, menuToggle, meta } = loadModule();
    window.ysDalilSetLanguage("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.title).toBe("YS Dalil — Intelligent Business Platform");
    expect(meta.content).toContain("intelligent platform");
    expect(text[0].textContent).toBe("Your business.");
    expect(text[1].textContent).toBe("Smarter by design.");
    expect(text[2].textContent).toContain("customer conversations");
    expect(text[3].textContent).toBe("Home");
    expect(text[4].textContent).toBe("عربي");
    expect(text[5].textContent).toBe("Intelligent Business Platform");
    expect(menuToggle.getAttribute("aria-label")).toBe("Open navigation menu");
  });

  it("persists a valid language and rejects invalid storage values", () => {
    const english = loadModule("en");
    expect(english.document.documentElement.lang).toBe("en");
    english.window.ysDalilSetLanguage("ar");
    expect(english.storage.get("ys-dalil-language")).toBe("ar");

    const invalid = loadModule("fr");
    expect(invalid.document.documentElement.lang).toBe("ar");
    expect(invalid.document.documentElement.dir).toBe("rtl");
    invalid.window.ysDalilSetLanguage("de");
    expect(invalid.document.documentElement.lang).toBe("ar");
  });

  it("opens and closes the mobile menu with aria state and Escape", () => {
    const { window, menuToggle, navLinks, documentListeners, formError } = loadModule();
    menuToggle.listeners.click();
    expect(menuToggle.getAttribute("aria-expanded")).toBe("true");
    expect(menuToggle.getAttribute("aria-label")).toBe("إغلاق قائمة التنقل");
    expect(navLinks.classList.contains("is-open")).toBe(true);

    formError.textContent = "خطأ قديم";
    window.ysDalilSetLanguage("en");
    expect(formError.textContent).toBe("");
    expect(menuToggle.getAttribute("aria-expanded")).toBe("true");
    expect(menuToggle.getAttribute("aria-label")).toBe("Close navigation menu");
    window.ysDalilSetLanguage("ar");
    expect(menuToggle.getAttribute("aria-label")).toBe("إغلاق قائمة التنقل");

    documentListeners.keydown({ key: "Escape" });
    expect(menuToggle.getAttribute("aria-expanded")).toBe("false");
    expect(navLinks.classList.contains("is-open")).toBe(false);
    expect(menuToggle.focused).toBe(true);
  });
});

describe("Per-page metadata and the Aqar dictionary", () => {
  it("selects the Aqar page metadata when data-page is aqar", () => {
    const { document, meta } = loadModule(undefined, "aqar");
    expect(document.title).toBe("YS Aqar — مساعد عقاري ذكي بالمصري");
    expect(meta.content).toContain("مساعد عقاري ذكي");
  });

  it("switches the Aqar page to English metadata and direction", () => {
    const { window, document } = loadModule(undefined, "aqar");
    window.ysDalilSetLanguage("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.title).toBe("YS Aqar — Egyptian-Arabic AI Assistant for Real Estate");
  });

  it("keeps the platform metadata when no page id is present", () => {
    const { document } = loadModule();
    expect(document.title).toContain("YS Dalil");
  });

  it("defines every aqar key in both languages", () => {
    const { translations } = loadModule();
    const arKeys = Object.keys(translations.ar).filter((key) => key.startsWith("aqar."));
    const enKeys = Object.keys(translations.en).filter((key) => key.startsWith("aqar."));
    expect(arKeys.length).toBeGreaterThan(50);
    expect(enKeys.sort()).toEqual(arKeys.sort());
  });

  it("defines every server-side intent reply in both languages", () => {
    const { translations } = loadModule();
    const keys = [
      "aqar.intent.greetingAck",
      "aqar.intent.correctionEdit",
      "aqar.intent.offTopic",
      "aqar.intent.handoffOffer",
      "aqar.intent.repeatParaphrase",
      "aqar.intent.skipOption",
      "aqar.intent.handoffEscalation",
    ];
    for (const key of keys) {
      expect(translations.ar[key], key).toBeTruthy();
      expect(translations.en[key], key).toBeTruthy();
    }
  });

  it("states only the import formats and detection the code supports", () => {
    const { translations } = loadModule();

    // The knowledge API accepts .xlsx, .csv and .pdf, but automatic Arabic and
    // English column detection is an Excel/CSV feature (lib/knowledge/parse.js).
    // PDF catalogues are imported as extracted text, so the copy must say so.
    for (const lang of ["ar", "en"]) {
      for (const key of ["aqar.platform.card1body", "aqar.faq.a5"]) {
        const value = translations[lang][key];
        expect(value, key).toMatch(/Excel/);
        expect(value, key).toMatch(/CSV/);
        expect(value, key).toMatch(/PDF/);
        expect(value, key).toMatch(/PDF[\s\S]{0,60}(نص|text)|(نص|text)[\s\S]{0,60}PDF/i);
      }
    }

    expect(translations.en["aqar.platform.card1"]).not.toMatch(/any format/i);
    expect(translations.ar["aqar.platform.card1"]).not.toMatch(/أي صيغة|كل الصيغ/);
  });

  it("translates every Aqar string instead of leaving Arabic behind in English", () => {
    const { translations } = loadModule();
    for (const key of Object.keys(translations.ar).filter((name) => name.startsWith("aqar."))) {
      const arabic = translations.ar[key];
      const english = translations.en[key];
      expect(typeof arabic, key).toBe("string");
      expect(typeof english, key).toBe("string");
      expect(arabic.length, key).toBeGreaterThan(0);
      expect(english.length, key).toBeGreaterThan(0);
      expect(english, key).not.toBe(arabic);
      expect(/[\u0600-\u06FF]/u.test(english), key).toBe(false);
    }
  });
});
