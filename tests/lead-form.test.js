import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const sourcePath = path.join(process.cwd(), "public", "lead-form.js");

function loadModule(language = "ar") {
  const code = fs.readFileSync(sourcePath, "utf8");
  const listeners = {};
  const opened = [];
  const document = {
    readyState: "complete",
    documentElement: { lang: language, dir: language === "ar" ? "rtl" : "ltr" },
    addEventListener(type, callback) {
      listeners[type] = callback;
    },
  };
  const window = {
    document,
    open(url, target, features) {
      opened.push({ url, target, features });
      return { closed: false };
    },
  };
  const sandbox = {
    window,
    document,
    console,
    URL,
    encodeURIComponent,
    FormData: class {
      constructor(form) {
        this.values = form.values;
      }
      get(key) {
        return this.values[key];
      }
    },
    fetch: async () => {
      throw new Error("The form must not call a backend");
    },
  };
  vm.runInNewContext(code, sandbox, { filename: "public/lead-form.js" });
  return { api: sandbox.window.YSLeadForm, listeners, opened };
}

function formEvent(values) {
  const error = { textContent: "" };
  const form = {
    values,
    querySelector(selector) {
      return selector === "[data-ys-form-error]" ? error : null;
    },
  };
  return { target: form, preventDefault() {}, error };
}

describe("professional WhatsApp lead form", () => {
  it("builds the exact business URL with a trimmed, encoded Arabic message", () => {
    const { api } = loadModule();
    const url = api.buildWhatsAppUrl({ vertical: "  العقارات  ", name: "  أحمد  ", company: "  النيل  ", inquiries: "  50  " });
    expect(url.startsWith("https://wa.me/201000703581?text=")).toBe(true);
    const message = new URL(url).searchParams.get("text");
    expect(message).toBe([
      "أهلًا YS Dalil، أنا أحمد من شركة النيل.",
      "عايز أطلب Demo في مجال العقارات.",
      "عدد الاستفسارات الشهرية تقريبًا: 50.",
      "ممكن نحدد موعد مناسب؟",
    ].join("\n"));
  });

  it("does not duplicate a company prefix supplied by the subscriber", () => {
    const { api } = loadModule();
    const url = api.buildWhatsAppUrl({ vertical: "العقارات", name: "أحمد", company: "شركة النيل العقارية", inquiries: "50" });
    const message = new URL(url).searchParams.get("text");
    expect(message.split("\n")[0]).toBe("أهلًا YS Dalil، أنا أحمد من شركة النيل العقارية.");
  });

  it("uses a clear fallback when monthly inquiries are not supplied", () => {
    const { api } = loadModule();
    const url = api.buildWhatsAppUrl({ vertical: "العقارات", name: "أحمد", company: "النيل", inquiries: "" });
    expect(new URL(url).searchParams.get("text")).toContain("عدد الاستفسارات الشهرية تقريبًا: غير محدد.");
  });

  it("opens valid submissions safely without calling a backend", () => {
    const { listeners, opened } = loadModule();
    const event = formEvent({ vertical: "العقارات", name: "أحمد", company: "النيل", inquiries: "50" });
    listeners.submit(event);
    expect(opened).toHaveLength(1);
    expect(opened[0].target).toBe("_blank");
    expect(opened[0].features).toBe("noopener,noreferrer");
    expect(new URL(opened[0].url).searchParams.get("text")).toContain("عايز أطلب Demo في مجال العقارات.");
  });

  it("shows an accessible validation error and does not open WhatsApp with missing required data", () => {
    const { listeners, opened } = loadModule();
    const event = formEvent({ vertical: "العقارات", name: "", company: "النيل", inquiries: "50" });
    listeners.submit(event);
    expect(opened).toHaveLength(0);
    expect(event.error.textContent).toContain("الاسم");
  });

  it("builds an English WhatsApp message when the page is English", () => {
    const { api } = loadModule("en");
    const url = api.buildWhatsAppUrl({ vertical: "Real estate", name: " Ahmed ", company: " Nile ", inquiries: " 50 " });
    const message = new URL(url).searchParams.get("text");
    expect(message).toBe([
      "Hello YS Dalil, I'm Ahmed from Nile.",
      "I'd like to request a demo for the Real estate industry.",
      "Approximate monthly inquiries: 50.",
      "Can we schedule a suitable time?",
    ].join("\n"));
  });

  it("shows an English validation error without opening WhatsApp", () => {
    const { listeners, opened } = loadModule("en");
    const event = formEvent({ vertical: "Real estate", name: "", company: "Nile", inquiries: "50" });
    listeners.submit(event);
    expect(opened).toHaveLength(0);
    expect(event.error.textContent).toBe("Please enter your name and company so we can prepare your request.");
  });
});
