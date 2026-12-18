import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const pagePath = path.join(process.cwd(), "public", "aqar", "index.html");
const scriptPath = path.join(process.cwd(), "public", "platform-i18n.js");
const pageScriptPath = path.join(process.cwd(), "public", "aqar", "aqar-preview.js");

const pageHtml = fs.readFileSync(pagePath, "utf8");

/** The page's own script may own dictionary keys the markup cannot bind. */
function loadPageScriptKeys() {
  if (!fs.existsSync(pageScriptPath)) return new Set();
  const code = fs.readFileSync(pageScriptPath, "utf8");
  return new Set(
    [...code.matchAll(/["'](aqar\.[A-Za-z0-9_.-]+)["']/g)].map((match) => match[1]),
  );
}

/** Load the shared bilingual dictionary without touching the DOM. */
function loadDictionary() {
  const code = fs.readFileSync(scriptPath, "utf8");
  const document = {
    readyState: "complete",
    documentElement: { lang: "ar", dir: "rtl", dataset: { page: "aqar" } },
    body: { classList: { remove() {} } },
    title: "",
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const storage = new Map();
  const window = {
    document,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    addEventListener() {},
  };
  const sandbox = { window, document, console, CustomEvent: class {} };
  vm.runInNewContext(code, sandbox, { filename: "public/platform-i18n.js" });
  return window.ysSiteTranslations;
}

const translations = loadDictionary();

const textBindings = [...pageHtml.matchAll(/data-i18n="([^"]+)"/g)].map((match) => match[1]);
const attributeBindings = [...pageHtml.matchAll(/data-i18n-attr="([^"]+)"/g)].flatMap((match) =>
  match[1]
    .split(",")
    .map((binding) => binding.trim().split(":")[1])
    .filter(Boolean),
);
const boundKeys = new Set([...textBindings, ...attributeBindings]);

describe("YS Aqar bilingual contract", () => {
  it("binds every translated string on the page", () => {
    expect(textBindings.length).toBeGreaterThan(50);
    expect(attributeBindings.length).toBeGreaterThan(0);
  });

  it("resolves every page binding in both languages", () => {
    for (const key of boundKeys) {
      for (const language of ["ar", "en"]) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("uses every page-owned Aqar dictionary key on the page", () => {
    const dictionaryKeys = Object.keys(translations.ar).filter((key) => key.startsWith("aqar."));
    const scriptKeys = loadPageScriptKeys();
    expect(dictionaryKeys.length).toBeGreaterThan(50);
    for (const key of dictionaryKeys) {
      // Server-side bot replies share the bilingual dictionary but are not
      // content in this static product preview.
      if (key.startsWith("aqar.intent.")) continue;
      // A key owned by the page script is still used — it just cannot be bound
      // in the markup, because the shared i18n script owns that node's text.
      if (scriptKeys.has(key)) continue;
      expect(boundKeys.has(key), `${key} is never bound by the page`).toBe(true);
    }
  });

  it("shows the assistant qualifying before it answers, in both languages", () => {
    expect(translations.ar["aqar.preview.assistant"]).toMatch(/الغرض/);
    expect(translations.ar["aqar.preview.assistant"]).toMatch(/سكني/);
    expect(translations.en["aqar.preview.assistant"]).toMatch(/residential/i);
    expect(translations.ar["aqar.preview.assistant2"]).toMatch(/كتالوج/);
    expect(translations.en["aqar.preview.assistant2"]).toMatch(/catalogue/i);
  });

  it("never claims that units were found in the preview", () => {
    for (const language of ["ar", "en"]) {
      expect(translations[language]["aqar.preview.assistant2"]).not.toMatch(/لقيت|found matching/i);
    }
  });

  it("states a budget in the preview request in both languages", () => {
    expect(translations.ar["aqar.preview.client"]).toMatch(/ميزانية/);
    expect(translations.en["aqar.preview.client"]).toMatch(/budget/i);
  });

  it("keeps every static fallback identical to the Arabic dictionary", () => {
    // The markup ships the Arabic copy so the page still reads correctly before
    // the script runs. That fallback must never drift from the dictionary.
    const pattern = /<(\w+)([^>]*data-i18n="([^"]+)"[^>]*)>([\s\S]*?)<\/\1>/g;
    const elements = [...pageHtml.matchAll(pattern)];
    const bindings = [...pageHtml.matchAll(/data-i18n="([^"]+)"/g)].map((match) => match[1]);
    expect(bindings.length).toBeGreaterThan(50);
    // Every discovered binding must be covered, so a markup shape the extractor
    // cannot read fails the test instead of silently skipping the element.
    expect(elements.length).toBe(bindings.length);
    for (const element of elements) {
      const key = element[3];
      const fallback = element[4].replace(/<[^>]+>/g, "").trim();
      expect(fallback, `static fallback for ${key}`).toBe(translations.ar[key].trim());
    }
  });

  it("keeps the preview free of prices, counts, and customer names in both languages", () => {
    const previewKeys = [
      "aqar.preview.label",
      "aqar.preview.title",
      "aqar.preview.subtitle",
      "aqar.preview.client",
      "aqar.preview.assistant",
      "aqar.preview.client2",
      "aqar.preview.assistant2",
      "aqar.preview.source",
      "aqar.preview.lead",
      "aqar.preview.collapse",
      "aqar.preview.expand",
    ];
    const currency = /(\bEGP\b|\bUSD\b|\bEUR\b|[$£€]|\bجنيه\b|\bدولار\b|ج\.?\s*م\b)/i;
    const customerNames = /(أحمد|محمد|سارة|ياسمين|Ahmed|Mohamed|Sarah|Yasmine)/i;

    for (const language of ["ar", "en"]) {
      for (const key of previewKeys) {
        const value = translations[language][key];
        expect(typeof value, `${language}:${key}`).toBe("string");
        expect(value, `${language}:${key} has a digit`).not.toMatch(/[0-9٠-٩]/);
        expect(value, `${language}:${key} has an amount`).not.toMatch(currency);
        expect(value, `${language}:${key} has a customer name`).not.toMatch(customerNames);
      }
    }
  });
});
